/// <reference types="vite/client" />

import { translateChecklistItem } from "@/components/admin/page-editor/lib/checklist"
import { blockProfile } from "@/test-utils/block-profile"
import type { FunctionArgs } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { createSampleBlock } from "./lib/blocks/sample"
import { boolean, group, installedBlockDefs, list, relation, richText, select, text, type Block, type Primitive } from "./lib/blocks"
import { walkDef } from "./lib/blocks/walk"
import { contentTypeDefs, isActiveContentType } from "./lib/contentTypes"
import { collectPublicationPageLinks } from "./lib/documentReferences"
import { blockFieldGaps } from "./lib/blocks/requiredFields"
import { buildPrePublishChecklistWithReferences, type PrePublishChecklistItem } from "./lib/publishing/checklist"
import {
  digestLocalePublicationCandidate,
  serializeLocalePublicationCandidate,
} from "./lib/publishing/localeCandidate"
import { buildPMDocForContract } from "./lib/richtext/build"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "publish-gate-owner", tokenIdentifier: "publish-gate-owner" }
const apps: ReturnType<typeof convexTest>[] = []

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  try {
    for (const t of apps) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    apps.length = 0
    vi.useRealTimers()
  }
})

function app() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  apps.push(t)
  return { t, owner: t.withIdentity(OWNER) }
}

type Site = ReturnType<typeof app>
const placeholderHeroImage = {
  url: "/block-placeholders/placeholder.png", width: 1200, height: 800, alt: "",
}

/** The one completeness rule (blockFieldGaps) on a synthetic definition. */
function requiredGaps(
  block: { primary: unknown; items?: unknown },
  definition: { primary?: Primitive; items?: Primitive }
) {
  const def = { primary: definition.primary ?? group({}), ...(definition.items ? { items: definition.items } : {}) }
  return blockFieldGaps(def, { id: "gap-block", type: "gap-block", ...block } as unknown as Parameters<typeof blockFieldGaps>[1])
    .map(({ path, kind }) => ({ path, kind }))
}

async function startTransition(
  f: Site, mode: "replace_content" | "correct_label", sourceLocale = "en"
) {
  const { settings, authority } = await f.t.run(async (ctx) => ({
    settings: await ctx.db.query("siteSettings").unique(),
    authority: await ctx.db.query("siteLanguageAuthority").unique(),
  }))
  const transitionId = await f.owner.mutation(api.cms.language.startLanguageTransition, {
    mode,
    sourceLocale,
    targetLocale: sourceLocale === "en" ? "fr" : "en",
    expectedSettingsUpdatedAt: settings!.updatedAt,
    expectedAuthorityVersion: authority?.version ?? 0,
  })
  await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  return transitionId
}

async function transitionFixture(sourceLocale = "en", block: Block = hero()) {
  const f = app()
  await f.owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Publish gate", timezone: "UTC", defaultLocale: sourceLocale,
  })
  const pageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "landing-page", status: "draft", slug: "gate", title: "Publish gate",
    content: { [sourceLocale]: { title: "Publish gate", blocks: [block] } },
  })
  const source = await publish(f, pageId, { locale: sourceLocale })
  return { ...f, block, pageId, source }
}

// The Hero eyebrow is optional (owner 2026-11-28), so the empty required
// Description is the invalid draft. The definition's own default is the empty value.
const emptyHeroDescription = (installedBlockDefs["hero-with-image"].primary.config.fields as Record<string, Primitive>)
  .description.default as string

/** Simulate a previously published snapshot, which could contain an empty
 * required field before B281. Keep its occurrence and reference bindings. */
async function leaveOldHeroDescriptionEmpty(f: Awaited<ReturnType<typeof transitionFixture>>) {
  await f.t.run(async (ctx) => {
    const candidate = (await ctx.db.get("pageLocalePublicationCandidates", f.source.candidateId))!
    const payload = JSON.parse(candidate.payloadJson)
    payload.localized.content.blocks[0].primary.description = emptyHeroDescription
    const serialized = serializeLocalePublicationCandidate(payload)
    const digest = await digestLocalePublicationCandidate(serialized.payloadJson)
    await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, { ...serialized, digest })
    await ctx.db.patch("pagePublishedSnapshots", f.source.snapshotId, { candidateDigest: digest })
  })
}

async function prepareDraft(
  f: Awaited<ReturnType<typeof transitionFixture>>,
  transitionId: Id<"siteLanguageTransitions">,
  locale: string,
) {
  const row = () => f.t.run((ctx) => ctx.db.query("siteLanguageTransitionPages")
    .withIndex("by_transitionId_and_pageId", (q) => q.eq("transitionId", transitionId).eq("pageId", f.pageId))
    .unique())
  await f.owner.mutation(api.cms.language.setPageDisposition, {
    transitionId, pageId: f.pageId, disposition: "target",
    expectedPageGeneration: (await row())!.generation,
  })
  const copied = await f.owner.mutation(api.cms.language.copySourceToTargetDraft, {
    transitionId, pageId: f.pageId, expectedSourceDraftGeneration: 1,
    expectedLifecycleGeneration: 1,
  })
  const save = (draftBlock: Block, expectedDraftGeneration: number, heading?: string) =>
    f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: f.pageId, locale, slug: "gate",
      expectedDraftGeneration, expectedLifecycleGeneration: 1,
      draft: {
        pageType: "landing-page", localized: { title: "Publication", ...(heading === undefined ? {} : { heading }) },
        blocks: [draftBlock],
      },
    })
  const prepare = async (generation: number) => {
    await f.owner.mutation(api.cms.language.confirmTargetContent, {
      transitionId, pageId: f.pageId,
      expectedTargetDraftGeneration: generation,
      expectedSharedDraftGeneration: 1,
      expectedPageGeneration: (await row())!.generation,
    })
    const expectedPageGeneration = (await row())!.generation
    return () => f.owner.mutation(api.cms.language.prepareTargetPage, {
      transitionId, pageId: f.pageId, expectedPageGeneration,
    })
  }
  return { row, save, prepare, draftGeneration: copied.draftGeneration }
}

// Reuse the filled descriptor fixture, changing only the field under test.
function hero() {
  return createSampleBlock("hero-with-image")
}

// The authority/settings setup follows publicationSnapshots/publicationPolicy.
async function fixture(en: Block, options: { fr?: Block; description?: string; beforeHero?: Block } = {}) {
  const f = app()
  await f.owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homePageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "landing-page", status: "draft", slug: "home", title: "Home",
    content: { en: { title: "Home", blocks: [] } },
  })
  await f.t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Publish gate", siteUrl: "", defaultLocale: "en",
    enabledLocales: options.fr ? ["en", "fr"] : ["en"], homePageId, updatedAt: Date.now(),
  }))
  const pageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "landing-page", status: "draft", slug: "gate", title: "Publish gate",
    content: {
      en: {
        title: "Publish gate",
        metaDescription: options.description ?? "A complete English page.",
        blocks: options.beforeHero ? [options.beforeHero, en] : [en],
      },
      ...(options.fr ? { fr: { title: "Publication", metaDescription: "Une page française.", blocks: [options.fr] } } : {}),
    },
  })
  return { ...f, pageId }
}

function publish(
  f: Site,
  pageId: Id<"pages">,
  options: Partial<Omit<FunctionArgs<typeof api.cms.publication.publishLocale>, "pageId">> = {}
) {
  return f.owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en", expectedDraftGeneration: 1,
    expectedSharedDraftGeneration: 1, expectedPublicGeneration: 0,
    expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    ...options,
  })
}

function saveHero(
  f: Site, pageId: Id<"pages">, block: Block, expectedGeneration: number,
  locale = "en", heading?: string
) {
  return f.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId,
    expectedLifecycleGeneration: 1,
    localized: {
      locale,
      slug: "gate",
      expectedGeneration,
      draft: {
        pageType: "landing-page",
        localized: { title: "Publish gate", metaDescription: "A complete English page.", ...(heading === undefined ? {} : { heading }) },
        blocks: [block],
      },
    },
  })
}

async function expectSelectedSnapshot(
  f: Site,
  pageId: Id<"pages">,
  locale: string,
  snapshotId: Id<"pagePublishedSnapshots">
) {
  const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale))
    .unique())
  expect(state).toMatchObject({
    currentSnapshotId: snapshotId, publicGeneration: 1, hasCurrentSnapshot: true,
  })
}

// Bounded, complete publication rows, extending publicationPolicy's dump with
// freshness/authority and Page mirrors. Includes every locale pointer, both
// generation clocks, releases, candidates, snapshots, references and intents.
const PUBLICATION_TABLES = [
  "pages", "pagePublicationCutover", "pagePublicationPageStates",
  "pageSharedDrafts", "pageLocaleDrafts", "pageLocalePublicationStates",
  "pageLocalePublicationCandidates", "pageLocalePublicationReleases",
  "pagePublishedSnapshots", "pagePublicationDocumentReferences",
  "pagePublicationMediaReferences", "pagePublicationBlockReferences",
  "pageHistoricalLocaleRoutes", "pagePublicationRevalidationIntents",
  "pageRevisions", "pageSearch", "siteSettings", "siteLanguageAuthority",
  "siteLanguageFreshness", "siteLanguageTransitions",
  "siteLanguageTransitionPages", "siteLanguageTransitionRoutes",
] as const

function dumpPublicationState(t: Site["t"]) {
  return t.run(async (ctx) => {
    const dump: Record<string, unknown[]> = {}
    for (const table of PUBLICATION_TABLES) dump[table] = await ctx.db.query(table).collect()
    return dump
  })
}

async function refusesWithoutWrites(
  t: Site["t"],
  attempt: () => Promise<unknown>,
  locale: string,
  blockers: Pick<PrePublishChecklistItem, "code" | "params" | "field">[]
) {
  const before = await dumpPublicationState(t)
  const error = await attempt().catch((reason: unknown) => reason)
  expect.soft(error).toBeInstanceOf(ConvexError)
  expect.soft(error instanceof ConvexError ? error.data : undefined).toEqual({
    code: "PAGE_PUBLISH_BLOCKED", locale, blockers,
  })
  expect(await dumpPublicationState(t)).toEqual(before)
}

async function refusesCodeWithoutWrites(
  f: Site,
  attempt: () => Promise<unknown>,
  code: "SLUG_REQUIRED" | "PUBLICATION_REFERENCE_TARGET_MISSING" | "PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE"
) {
  const before = await dumpPublicationState(f.t)
  const error = await attempt().catch((reason: unknown) => reason)
  expect.soft(error instanceof ConvexError ? error.data : undefined).toEqual(code)
  expect(await dumpPublicationState(f.t)).toEqual(before)
}

async function selectedHome(f: Site, locale: string) {
  const config = await f.t.query(api.cms.settings.getSiteConfig, {})
  const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", config.homePageId!).eq("locale", locale)).unique())
  expect(state).toMatchObject({ hasCurrentSnapshot: true, publicGeneration: 1 })
  expect(state!.currentSnapshotId).toBeDefined()
  const snapshot = await f.t.run((ctx) => ctx.db.get("pagePublishedSnapshots", state!.currentSnapshotId!))
  expect(snapshot).toMatchObject({ pageId: config.homePageId, locale })
  const resolved = await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
    path: "/", locale, languageVersion: config.languageVersion,
  })
  expect(resolved).toBe(config.homePageId)
}

function richTextLink(
  pageId: string,
  container: { type: string; attrs?: { level: number } } = { type: "paragraph" }
) {
  return JSON.stringify({
    type: "doc",
    content: [{ ...container, content: [{
      type: "text", text: "Read more",
      marks: [{ type: "link", attrs: { pageId, href: "/target" } }],
    }] }],
  })
}

function richTextImages(...sources: string[]) {
  return JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Photos from the studio" }] },
      ...sources.map((src) => ({ type: "image", attrs: { src, alt: "Studio" } })),
    ],
  })
}

async function storeRichTextPhotos(f: Site) {
  return f.t.run(async (ctx) => {
    const photos = []
    for (const name of ["studio", "workshop"]) {
      const storageId = await ctx.storage.store(new Blob([name], { type: "image/png" }))
      const url = `https://example.test/${name}.png`
      const mediaId = await ctx.db.insert("media", {
        filename: `${name}.png`, storageId, url, size: name.length,
        mimeType: "image/png", uploadedAt: Date.now(),
      })
      photos.push({ mediaId, url })
    }
    return photos
  })
}

function replaceBlockField(block: Block, path: string, value: unknown): Block {
  const changed = structuredClone(block)
  const segments = path.split(/[.\[\]]+/).filter(Boolean)
  let target = changed as unknown as Record<string, unknown>
  for (const segment of segments.slice(0, -1)) {
    target = target[segment] as Record<string, unknown>
  }
  target[segments.at(-1)!] = value
  return changed
}

const emptyLists: Array<{ type: "hero-with-image" | "faq-simple"; path: string }> = []
const requiredFieldCases = (["hero-with-image", "faq-simple"] as const).flatMap((type) => {
  const definition = installedBlockDefs[type]
  // Expected blockers follow the definition (one rule, blockFieldGaps): a
  // link that declares `pairsWith` and its label are judged as one pair at
  // the link's address; an empty list row reports each required leaf.
  const cases: Array<{ type: typeof type; path: string; empty: unknown; kind: string; example: string; at: string[]; pair: boolean }> = []
  const groups = new Map<string, Primitive>()
  const discover = (root: Primitive, prefix: string) => walkDef(root, ({ def, path }) => {
    if (def.kind === "group") groups.set(path, def)
    if (path === "primary" || def.validator.isOptional === "optional") return
    const indexedPath = path.replace("[]", "[1]")
    const parent = groups.get(path.slice(0, path.lastIndexOf(".")))
    const siblings = parent ? parent.config.fields as Record<string, Primitive> : {}
    const pairedLink = Object.entries(siblings).find(([, field]) =>
      field.kind === "link" && field.config.pairsWith === indexedPath.split(".").at(-1))?.[0]
    const pairLink = pairedLink ? indexedPath.replace(/[^.]+$/, pairedLink) : undefined
    const pair = Boolean(pairLink) || (def.kind === "link" && typeof def.config.pairsWith === "string")
    const leaves = def.kind === "group"
      ? Object.entries(def.config.fields as Record<string, Primitive>)
        .filter(([, field]) => field.validator.isOptional !== "optional").map(([key]) => `${indexedPath}.${key}`)
      : [pairLink ?? indexedPath]
    const add = (empty: unknown, example = def.kind) =>
      cases.push({ type, path: indexedPath, empty, kind: def.kind, example, at: leaves, pair })
    switch (def.kind) {
      case "text": add(""); break
      case "richText": add(def.default); break
      case "image": add(placeholderHeroImage); break
      case "list":
        // A list's required rows are its `min` (seat ruling 2026-11-28, Option 1):
        // without one, an empty list is complete and publishes.
        if (typeof def.config.min === "number" && def.config.min > 0) add([])
        else emptyLists.push({ type, path: indexedPath })
        break
      case "link":
        add({ type: "none" }, "none link")
        add({ type: "external", url: "" }, "empty external URL")
        add({ type: "external", url: "  " }, "whitespace external URL")
        add({ type: "anchor", anchor: "  " }, "blank anchor")
        break
      case "group":
        if (type === "faq-simple") {
          const fields = def.config.fields as Record<string, Primitive>
          add(Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.default])))
        }
        break
    }
  }, { path: prefix })
  if (definition) {
    discover(definition.primary, "primary")
    discover(definition.items, "items")
  }
  return cases
})

describe("B281 server Publish gate", () => {
  test("the installed primitive inventory is covered by gap cases and valid boolean/select controls", () => {
    const kinds = new Set<string>()
    for (const descriptor of Object.values(installedBlockDefs)) {
      for (const root of [descriptor.primary, "items" in descriptor ? descriptor.items : undefined]) {
        if (root) walkDef(root, ({ def }) => { kinds.add(def.kind) })
      }
    }
    expect([...kinds].sort()).toEqual([
      "boolean", "group", "image", "link", "list", "richText", "select", "text",
    ])
    const primary = group({
      enabled: boolean({ default: true }),
      style: select({ options: ["plain", "accent"], default: "plain" }),
      optionalGroup: group({ label: text() }).optional(),
    })
    expect(requiredGaps({ primary: { enabled: false, style: "accent" } }, { primary })).toEqual([])
  })

  test("required containers report absent and short lists without hiding required row fields", () => {
    const items = list(group({ label: text(), detail: text() }), { min: 2 })
    expect(requiredGaps({ primary: {} }, { items })).toEqual([
      { path: "items", kind: "list" },
    ])
    expect(requiredGaps({
      primary: {}, items: [{ label: "First", detail: "" }],
    }, { items })).toEqual([
      { path: "items", kind: "list" },
      { path: "items.0.detail", kind: "text" },
    ])
  })

  test.each(requiredFieldCases)(
    "$type $path ($example) blocks both draft writers in EN and FR while Save stays open",
    blockProfile(["hero-with-image", "faq-simple"]),
    async ({ type, path, empty, kind, at, pair }) => {
      const filled = createSampleBlock(type)
      const invalid = replaceBlockField(filled, path, empty)
      const variant = kind === "image" ? "image" as const : pair ? "link_pair" as const : undefined
      const blockers = at.map((leaf) => ({
        code: "missing_required_block_field" as const,
        params: {
          blockType: type, ...(variant ? { variant } : {}), blockId: filled.id,
          fieldName: leaf.replace(/^(primary|items)(?:\.|(?=\[))/, ""),
        },
      }))

      for (const locale of ["en", "fr"]) {
        const refusal = blockers.map((item, index) => ({ ...item, field: `content.${locale}.blocks.${type}.${at[index]}` }))
        const f = await fixture(filled, { fr: filled })
        const saved = await saveHero(f, f.pageId, invalid, 1, locale)
        const readiness = await f.owner.query(api.cms.pages.getPrePublishChecklist, {
          pageId: f.pageId, locale,
        })
        expect.soft(readiness.blockers.map(({ code, params }) => ({ code, params }))).toEqual(blockers)
        const translate = vi.fn((key: string) => key)
        expect(translateChecklistItem(readiness.blockers[0]!, translate)).toBe(
          kind === "image" ? "missingImageInField" : pair ? "missingBlockLinkPair" : "missingBlockField"
        )
        expect(translate).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining(pair
          ? { scope: `${locale.toUpperCase()} `, blockType: type }
          : { locale: locale.toUpperCase(), blockType: type }))
        await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
          locale, expectedDraftGeneration: saved.draftGeneration,
        }), locale, refusal)
        const repaired = await saveHero(f, f.pageId, filled, saved.draftGeneration!, locale)
        const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: repaired.draftGeneration })
        await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)

        const sourceLocale = locale === "en" ? "fr" : "en"
        const prepared = await transitionFixture(sourceLocale, filled)
        const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
        const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
        const savedTarget = await save(invalid, draftGeneration)
        await refusesWithoutWrites(prepared.t, await prepare(savedTarget.generation), locale, refusal)
        const repairedTarget = await save(filled, savedTarget.generation)
        const selection = await (await prepare(repairedTarget.generation))()
        await expectSelectedSnapshot(prepared, prepared.pageId, locale, selection.snapshotId!)
      }
    }
  )

  // Seat ruling 2026-11-28 (Option 1): required rows come from the definition's
  // `min`, read only through blockFieldGaps. The owner's Hero rule makes both
  // buttons optional; faq-simple declares no `min` either (its rows' question
  // and answer still block, above). Neither empty list stops Publish.
  test.each(emptyLists)("an empty $type $path list without a minimum publishes in EN and FR", blockProfile(["hero-with-image", "faq-simple"]), async ({ type, path }) => {
    const filled = createSampleBlock(type)
    const empty = replaceBlockField(filled, path, [])
    for (const locale of ["en", "fr"]) {
      const f = await fixture(filled, { fr: filled })
      const saved = await saveHero(f, f.pageId, empty, 1, locale)
      const readiness = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
      expect(readiness.blockers).toEqual([])
      const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration })
      await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)
    }
  })

  test("refuses an EN placeholder Hero image with PAGE_PUBLISH_BLOCKED and no publication writes", blockProfile(["hero-with-image"]), async () => {
    const block = hero()
    const f = await fixture(block)
    block.primary.image = placeholderHeroImage
    const saved = await saveHero(f, f.pageId, block, 1)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    const params = { variant: "image", blockType: "hero-with-image", blockId: block.id, fieldName: "image" } as const
    expect(checklist.blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field", params, locales: ["en"],
    })])
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    }), "en", [{ code: "missing_required_block_field", params, field: "content.en.blocks.hero-with-image.primary.image" }])

    block.primary.image = await f.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["hero"], { type: "image/png" }))
      const url = "https://example.test/hero.png"
      await ctx.db.insert("media", {
        filename: "hero.png", storageId, url, size: 4, mimeType: "image/png",
        uploadedAt: Date.now(),
      })
      return { storageId, url, alt: "Mountain path", width: 1200, height: 800 }
    })
    const repaired = await saveHero(f, f.pageId, block, saved.draftGeneration!)
    const result = await publish(f, f.pageId, { expectedDraftGeneration: repaired.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("refuses an EN empty required Hero Description with PAGE_PUBLISH_BLOCKED and no publication writes", blockProfile(["hero-with-image"]), async () => {
    const block = hero()
    const f = await fixture(block)
    block.primary.description = emptyHeroDescription
    const saved = await saveHero(f, f.pageId, block, 1)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field", params: { fieldName: "description", blockType: "hero-with-image", blockId: block.id }, locales: ["en"],
    })])
    const params = { fieldName: "description", blockType: "hero-with-image", blockId: block.id }
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    }), "en", [{ code: "missing_required_block_field", params, field: "content.en.blocks.hero-with-image.primary.description" }])

    block.primary.description = hero().primary.description
    const repaired = await saveHero(f, f.pageId, block, saved.draftGeneration!)
    const result = await publish(f, f.pageId, { expectedDraftGeneration: repaired.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("a never-published page with block and rich-text self-links publishes; two unpublished pages linking to each other still block", blockProfile(["hero-with-image", "rich-text-body"]), async () => {
    const f = await fixture(hero())
    async function saveLinks(pageId: Id<"pages">, targetId: Id<"pages">, slug: string, blockSelfLink = false) {
      const block = hero()
      block.items[0]!.link = { type: "internal", pageId: blockSelfLink ? pageId : targetId }
      const body = replaceBlockField(createSampleBlock("rich-text-body"), "primary.body", richTextLink(targetId))
      return f.owner.mutation(api.cms.publication.saveEditorDraft, {
        pageId, expectedLifecycleGeneration: 1,
        localized: { locale: "en", slug, expectedGeneration: 1, draft: {
          pageType: "landing-page", localized: { title: "Linked page", metaDescription: "A page with links." },
          blocks: [block, body],
        } },
      })
    }
    const self = await saveLinks(f.pageId, f.pageId, "gate")
    const published = await publish(f, f.pageId, { expectedDraftGeneration: self.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", published.snapshotId)
    const selfReferences = await f.t.run((ctx) => ctx.db.query("pagePublicationDocumentReferences")
      .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
        q.eq("pageId", f.pageId).eq("locale", "en").eq("sourceKind", "current_public"))
      .collect())
    expect(selfReferences).toHaveLength(2)
    expect(selfReferences.every((ref) => ref.targetId === f.pageId)).toBe(true)

    const create = (slug: string) => f.owner.mutation(api.cms.pages.create, {
      pageType: "landing-page", status: "draft", slug, title: slug,
      content: { en: { title: slug, blocks: [hero()] } },
    })
    const first = await create("first")
    const second = await create("second")
    for (const [pageId, targetId, slug] of [[first, second, "first"], [second, first, "second"]] as const) {
      // Keep a self-link beside the different unpublished target on the first page.
      const saved = await saveLinks(pageId, targetId, slug, pageId === first)
      await refusesWithoutWrites(f.t, () => publish(f, pageId, { expectedDraftGeneration: saved.draftGeneration }), "en", [{
        // The target's current Working Draft title, as the Content list shows it:
        // "second" is not saved yet; "first" was saved as "Linked page".
        code: "archived_relation_target",
        params: { targetTitle: pageId === first ? "second" : "Linked page", localeSpecific: true },
      }])
    }
  })

  test("an EN block link without descriptor relations refuses unpublished and missing targets without writes", blockProfile(["hero-with-image"]), async () => {
    // The Landing page descriptor has no shared or localized relation fields.
    const block = hero()
    const f = await fixture(block)
    const targetId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "unpublished-target", title: "Unpublished target",
      content: { en: { title: "Unpublished target", blocks: [] } },
    })
    block.items[0]!.link = { type: "internal", pageId: targetId }
    const saved = await saveHero(f, f.pageId, block, 1)
    const attempt = () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    })

    await refusesWithoutWrites(f.t, attempt, "en", [{
      code: "archived_relation_target",
      params: { targetTitle: "Unpublished target", localeSpecific: true },
    }])

    // Model a stale block link whose target disappeared after Save.
    await f.t.run((ctx) => ctx.db.delete("pages", targetId))
    await refusesWithoutWrites(f.t, attempt, "en", [{ code: "broken_internal_link" }])
  })

  test.each([
    { locale: "en", unpublished: "Unpublished target" },
    { locale: "fr", unpublished: "Cible non publiée" },
  ] as const)("a $locale refusal names the linked page by its Content list title", blockProfile(["hero-with-image"]), async ({ locale, unpublished }) => {
    const f = await fixture(hero(), { fr: hero() })
    // Never published, with its own title in each language.
    const unpublishedId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "landing-page", status: "draft", slug: "unpublished-target", title: "Unpublished target",
      content: {
        en: { title: "Unpublished target", blocks: [] },
        fr: { title: "Cible non publiée", blocks: [] },
      },
    })
    // Published in English only, then moved to Trash: FR has no title of its
    // own, so the reason uses the default language's title.
    const trashedId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "landing-page", status: "draft", slug: "old-page", title: "Old page",
      content: { en: { title: "Old page", blocks: [] } },
    })
    await publish(f, trashedId)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: trashedId, expectedLifecycleGeneration: 1,
    })
    let generation = 1
    for (const [targetId, targetTitle] of [[unpublishedId, unpublished], [trashedId, "Old page"]] as const) {
      const block = hero()
      block.items[0]!.link = { type: "internal", pageId: targetId }
      const saved = await saveHero(f, f.pageId, block, generation, locale)
      generation = saved.draftGeneration!
      const blocker = {
        code: "archived_relation_target" as const,
        params: { targetTitle, localeSpecific: true },
      }
      const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
      expect.soft(checklist.blockers).toEqual([expect.objectContaining({ ...blocker, locales: [locale] })])
      expect.soft(checklist.blockers[0]?.message).toContain(`"${targetTitle}"`)
      await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
        locale, expectedDraftGeneration: generation,
      }), locale, [blocker])
    }
  })

  test.runIf(isActiveContentType("author"))("an empty required shared Author name blocks both locales", async () => {
    const f = await fixture(hero(), { fr: hero() })
    const pageId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "author", status: "draft", name: "Writer", title: "Writer",
      slug: "writer",
      content: {
        en: { title: "Writer", blocks: [] },
        fr: { title: "Écrivain", blocks: [] },
      },
    })
    const saved = await f.owner.mutation(api.cms.publication.saveSharedDraft, {
      pageId,
      expectedLifecycleGeneration: 1,
      expectedSharedDraftGeneration: 1,
      sharedFieldsJson: JSON.stringify({ name: "" }),
    })
    for (const locale of ["en", "fr"]) {
      await refusesWithoutWrites(f.t, () => publish(f, pageId, {
        locale, expectedSharedDraftGeneration: saved.generation,
      }), locale, [{
        code: "missing_required_field", params: { contentType: "author", fieldName: "name" }, field: "name",
      }])
    }
  })

  test("alt text and opener order are warnings and do not stop Publish", blockProfile(["hero-with-image", "rich-text-body"]), async () => {
    const block = hero()
    block.primary.image.alt = ""
    const f = await fixture(block, { beforeHero: createSampleBlock("rich-text-body") })
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, {
      pageId: f.pageId, locale: "en",
    })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "missing_image_alt_text", severity: "warning" }),
      expect.objectContaining({ code: "opener_not_first", severity: "warning" }),
    ]))
    const result = await publish(f, f.pageId)
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test.each([
    {
      field: "an empty required Hero Description",
      primary: { description: emptyHeroDescription },
      params: { blockType: "hero-with-image", fieldName: "description" },
    },
    {
      field: "a placeholder Hero image",
      primary: { image: placeholderHeroImage },
      params: { blockType: "hero-with-image", variant: "image" } as const,
    },
  ])("a prepared FR draft with $field returns PAGE_PUBLISH_BLOCKED without writes", blockProfile(["hero-with-image"]), async ({ primary, params }) => {
    const f = await transitionFixture()
    const transitionId = await startTransition(f, "replace_content")
    const { row, save, prepare, draftGeneration } = await prepareDraft(f, transitionId, "fr")
    const source = hero()
    const block = { ...source, primary: { ...source.primary, ...primary } }
    const invalid = await save(block, draftGeneration)
    const attempt = await prepare(invalid.generation)
    const beforeTransitionRow = await row()
    await refusesWithoutWrites(f.t, attempt, "fr", [{
      code: "missing_required_block_field",
      field: `content.fr.blocks.hero-with-image.primary.${"variant" in params ? "image" : "description"}`,
      params: { ...params, blockId: block.id, ...("variant" in params ? { fieldName: "image" } : {}) },
    }])
    expect(await row()).toEqual(beforeTransitionRow)

    const repaired = await save(f.block, invalid.generation)
    const result = await (await prepare(repaired.generation))()
    await expectSelectedSnapshot(f, f.pageId, "fr", result.snapshotId!)
  })

  test("a declared block relation is checked inside a populated group", () => {
    const primary = group({ label: text(), related: relation({ pageTypes: ["page"] }) })
    expect(requiredGaps({ primary: { label: "See also" } }, { primary })).toEqual([
      { path: "primary.related", kind: "relation" },
    ])
  })

  test("prepared block links keep Save open, refuse excluded targets and close deferred targets before activation", blockProfile(["hero-with-image"]), async () => {
    const f = await transitionFixture()
    const createTarget = (slug: string) => f.owner.mutation(api.cms.pages.create, {
      pageType: "landing-page", status: "draft", slug, title: slug,
      content: { en: { title: slug, blocks: [] } },
    })
    const destination = await createTarget("destination")
    await publish(f, destination)
    const missing = await createTarget("missing")
    await f.t.run((ctx) => ctx.db.delete("pages", missing))
    const transitionId = await startTransition(f, "replace_content")
    const home = (await f.t.query(api.cms.settings.getSiteConfig, {})).homePageId!
    const preparedHome = await prepareDraft({ ...f, pageId: home }, transitionId, "fr")
    await (await preparedHome.prepare(preparedHome.draftGeneration))()
    const targetRow = () => f.t.run((ctx) => ctx.db.query("siteLanguageTransitionPages")
      .withIndex("by_transitionId_and_pageId", (q) => q.eq("transitionId", transitionId).eq("pageId", destination))
      .unique())
    const withdrawDestination = async () =>
      f.owner.mutation(api.cms.language.setPageDisposition, {
        transitionId, pageId: destination, disposition: "withdraw",
        expectedPageGeneration: (await targetRow())!.generation,
      })
    await withdrawDestination()

    const { row, save, prepare, draftGeneration } = await prepareDraft(f, transitionId, "fr")
    const linkTo = (pageId: Id<"pages">) => replaceBlockField(
      f.block, "items[0].link", { type: "internal", pageId }
    )
    const missingDraft = await save(linkTo(missing), draftGeneration)
    await refusesCodeWithoutWrites(f, await prepare(missingDraft.generation), "PUBLICATION_REFERENCE_TARGET_MISSING")
    const excluded = await save(linkTo(destination), missingDraft.generation)
    await refusesCodeWithoutWrites(f, await prepare(excluded.generation), "PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE")

    const preparedDestination = await prepareDraft({ ...f, pageId: destination }, transitionId, "fr")
    const result = await (await prepare(excluded.generation))()
    await expectSelectedSnapshot(f, f.pageId, "fr", result.snapshotId!)
    const refs = await f.t.run((ctx) => ctx.db.query("pagePublicationDocumentReferences")
      .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
        q.eq("pageId", f.pageId).eq("locale", "fr").eq("sourceKind", "current_public"))
      .collect())
    expect(refs).toEqual([expect.objectContaining({
      targetId: destination, targetLocale: "fr", referenceKind: "block-body",
    })])

    await (await preparedDestination.prepare(preparedDestination.draftGeneration))()
    const transition = () => f.t.run((ctx) => ctx.db.get("siteLanguageTransitions", transitionId))
    const validate = async () => {
      const before = (await transition())!
      await f.owner.mutation(api.cms.language.confirmTransitionPreview, {
        transitionId, expectedPreparedSetVersion: before.preparedSetVersion,
      })
      await f.owner.mutation(api.cms.language.validateLanguageTransition, {
        transitionId, expectedGeneration: (await transition())!.generation,
      })
      await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    }
    await validate()
    const ready = (await transition())!
    expect(ready.phase).toBe("ready")
    await withdrawDestination()
    await validate()
    expect(await row()).toMatchObject({
      status: "blocked", blockerCode: "TARGET_REFERENCE_UNAVAILABLE",
    })
    const blocked = (await transition())!
    expect(blocked.phase).toBe("preparing")
    const beforeActivation = await dumpPublicationState(f.t)
    const { authority, settings } = await f.t.run(async (ctx) => ({
      authority: await ctx.db.query("siteLanguageAuthority").unique(),
      settings: await ctx.db.query("siteSettings").unique(),
    }))
    await expect(f.owner.mutation(api.cms.language.activateLanguageTransition, {
      transitionId, expectedGeneration: blocked.generation,
      expectedAuthorityVersion: authority!.version,
      expectedSettingsUpdatedAt: settings!.updatedAt,
      expectedReadinessVersion: ready.manifest!.readinessVersion,
    })).rejects.toThrow("LANGUAGE_TRANSITION_PHASE_INVALID")
    expect(await dumpPublicationState(f.t)).toEqual(beforeActivation)
  })

  test.each([
    { type: "rich-text-body" as const, field: "primary.body" },
    { type: "faq-simple" as const, field: "items[1].answer" },
  ])("$type $field rich-text links refuse unavailable targets on both draft writers", blockProfile(["faq-simple", "rich-text-body"]), async ({ type, field }) => {
    const block = createSampleBlock(type)
    const target = async (f: Site, status: "unpublished" | "archived" | "missing" | "published") => {
      const pageId = await f.owner.mutation(api.cms.pages.create, {
        pageType: "landing-page", status: "draft", slug: status, title: status,
        content: { en: { title: status, blocks: [] } },
      })
      if (status === "archived" || status === "published") await publish(f, pageId)
      if (status === "archived") await f.owner.mutation(api.cms.publication.archivePage, {
        pageId, expectedLifecycleGeneration: 1,
      })
      if (status === "missing") await f.t.run((ctx) => ctx.db.delete("pages", pageId))
      return pageId
    }
    const withLink = (pageId: Id<"pages">) => replaceBlockField(block, field, richTextLink(pageId))
    for (const status of ["unpublished", "archived", "missing"] as const) {
      const f = await fixture(block)
      const invalid = await saveHero(f, f.pageId, withLink(await target(f, status)), 1)
      const code = status === "missing" ? "broken_internal_link" : "archived_relation_target"
      const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
      expect.soft(checklist.blockers.map((item) => item.code)).toEqual([code])
      const blockers = checklist.blockers.map(({ code, params }) => params ? { code, params } : { code })
      await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
        expectedDraftGeneration: invalid.draftGeneration,
      }), "en", blockers)
      const repaired = await saveHero(f, f.pageId, withLink(await target(f, "published")), invalid.draftGeneration!)
      const snapshot = await publish(f, f.pageId, { expectedDraftGeneration: repaired.draftGeneration })
      await expectSelectedSnapshot(f, f.pageId, "en", snapshot.snapshotId)

      const prepared = await transitionFixture("en", block)
      const invalidTarget = await target(prepared, status)
      const validTarget = await target(prepared, "published")
      const transitionId = await startTransition(prepared, "replace_content")
      const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, "fr")
      const invalidFrench = await save(withLink(invalidTarget), draftGeneration)
      await refusesCodeWithoutWrites(prepared, await prepare(invalidFrench.generation),
        status === "missing" ? "PUBLICATION_REFERENCE_TARGET_MISSING" : "PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE")
      const completed = await prepareDraft({ ...prepared, pageId: validTarget }, transitionId, "fr")
      await (await completed.prepare(completed.draftGeneration))()
      const repairedFrench = await save(withLink(validTarget), invalidFrench.generation)
      const selected = await (await prepare(repairedFrench.generation))()
      await expectSelectedSnapshot(prepared, prepared.pageId, "fr", selected.snapshotId!)
    }
  })

  test.each([
    { locale: "en", shape: "one placeholder photo", multiple: false },
    { locale: "fr", shape: "one placeholder photo", multiple: false },
    { locale: "en", shape: "one placeholder among several photos", multiple: true },
    { locale: "fr", shape: "one placeholder among several photos", multiple: true },
  ])("rich-text image Publish gate refuses $shape in $locale on both draft writers", blockProfile(["rich-text-body"]), async ({ locale, multiple }) => {
    const block = createSampleBlock("rich-text-body")
    const invalid = (sources: string[]) => replaceBlockField(
      block, "primary.body",
      richTextImages(...(multiple
        ? [sources[0]!, placeholderHeroImage.url, sources[1]!]
        : [placeholderHeroImage.url]))
    )
    const repaired = (sources: string[]) => replaceBlockField(
      block, "primary.body", richTextImages(...sources)
    )
    const params = {
      variant: "image" as const, blockType: block.type, blockId: block.id, fieldName: "body",
    }
    const refusal = [{ code: "missing_required_block_field" as const, params, field: `content.${locale}.blocks.rich-text-body.primary.body` }]

    const f = await fixture(block, { fr: block })
    const photos = await storeRichTextPhotos(f)
    const saved = await saveHero(f, f.pageId, invalid(photos.map((photo) => photo.url)), 1, locale)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
    expect.soft(checklist.blockers).toEqual([
      expect.objectContaining({ ...refusal[0], field: `content.${locale}.blocks.rich-text-body.primary.body` }),
    ])
    if (checklist.blockers[0]) {
      const translate = vi.fn((key: string) => key)
      expect(translateChecklistItem(checklist.blockers[0], translate)).toBe("missingImageInField")
      expect(translate).toHaveBeenLastCalledWith("missingImageInField", expect.objectContaining({
        context: "rich-text-body", field: "Body",
      }))
    }
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      locale, expectedDraftGeneration: saved.draftGeneration,
    }), locale, refusal)
    const valid = await saveHero(f, f.pageId, repaired(photos.map((photo) => photo.url)), saved.draftGeneration!, locale)
    const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: valid.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)

    const sourceLocale = locale === "en" ? "fr" : "en"
    const prepared = await transitionFixture(sourceLocale, block)
    const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
    const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
    const stagedPhotos = await storeRichTextPhotos(prepared)
    const staged = await save(invalid(stagedPhotos.map((photo) => photo.url)), draftGeneration)
    await refusesWithoutWrites(prepared.t, await prepare(staged.generation), locale, refusal)
    const renewed = await save(repaired(stagedPhotos.map((photo) => photo.url)), staged.generation)
    const selected = await (await prepare(renewed.generation))()
    await expectSelectedSnapshot(prepared, prepared.pageId, locale, selected.snapshotId!)

    for (const [site, records] of [[f, photos], [prepared, stagedPhotos]] as const) {
      const refs = await site.t.run((ctx) => ctx.db.query("pagePublicationMediaReferences")
        .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
          q.eq("pageId", site.pageId).eq("locale", locale).eq("sourceKind", "current_public"))
        .collect())
      expect(refs.map((ref) => ref.mediaId).sort()).toEqual(records.map((record) => record.mediaId).sort())
    }
  })

  test("rich-text image Publish gate walks list items and shared and localized descriptor fields", blockProfile(["faq-simple", "rich-text-body"]), async () => {
    const f = await fixture(createSampleBlock("rich-text-body"))
    const page = (await f.t.run((ctx) => ctx.db.get("pages", f.pageId)))!
    const photo = richTextImages(placeholderHeroImage.url)
    const faq = createSampleBlock("faq-simple")
    const list = replaceBlockField(faq, "items[1].answer", photo)
    // The installed FAQ answer and Heading contracts do not admit image nodes.
    // Exercise the checklist on those declared fields without expanding Save.
    const sharedFields = contentTypeDefs["landing-page"].sharedFields as Record<string, Primitive>
    sharedFields.sampleGallery = richText({ profile: "full" })
    try {
      for (const locale of ["en", "fr"]) {
        const candidate = {
          ...page,
          sampleGallery: photo,
          content: { [locale]: { title: "Gallery", heading: photo, blocks: [list] } },
        }
        for (const intent of ["readiness", "prepare"] as const) {
          const state = await f.t.run((ctx) => buildPrePublishChecklistWithReferences(
            ctx, candidate as typeof page, { defaultLocale: locale, enabledLocales: [locale] }, intent,
          ))
          expect(state.blockers.filter((item) => item.params?.variant === "image")).toEqual([
            expect.objectContaining({
              code: "missing_required_field", field: "sampleGallery",
              params: { variant: "image", contentType: "landing-page", fieldName: "sampleGallery" },
            }),
            expect.objectContaining({
              code: "missing_required_field", field: `content.${locale}.heading`,
              params: { variant: "image", contentType: "landing-page", fieldName: "heading" },
            }),
            expect.objectContaining({
              code: "missing_required_block_field", field: `content.${locale}.blocks.faq-simple.items[1].answer`,
              params: { variant: "image", blockType: faq.type, blockId: faq.id, fieldName: "[1].answer" },
            }),
          ])
        }
      }
    } finally {
      delete sharedFields.sampleGallery
    }
  })

  test("the link walker visits a declared content-type rich-text field and Heading still rejects link marks on Save", blockProfile(["hero-with-image"]), async () => {
    const f = await fixture(hero())
    const page = (await f.t.run((ctx) => ctx.db.get("pages", f.pageId)))!
    const heading = richTextLink(f.pageId, { type: "heading", attrs: { level: 2 } })
    expect(collectPublicationPageLinks({ ...page, content: {
      ...page.content, en: { title: "Linked heading", heading, blocks: [] },
    } } as typeof page)).toEqual([expect.objectContaining({
      targetId: f.pageId, path: "content.en.heading", source: "localized-field",
    })])
    const before = await dumpPublicationState(f.t)
    await expect(f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: f.pageId, locale: "en", slug: "gate",
      expectedDraftGeneration: 1, expectedLifecycleGeneration: 1,
      draft: { pageType: "landing-page", localized: { title: "Linked heading", heading }, blocks: [hero()] },
    })).rejects.toThrow("Invalid Heading: mark is not allowed by the contract")
    expect(await dumpPublicationState(f.t)).toEqual(before)
  })

  test("JSON-looking plain text does not become a publish reference", blockProfile(["hero-with-image"]), async () => {
    const block = hero()
    block.primary.eyebrow = richTextLink("bookkeeping-only")
    const f = await fixture(block)
    const result = await publish(f, f.pageId)
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test.each(["heading", "address"] as const)(
    "an empty %s refuses both draft writers in EN and FR without writes",
    blockProfile(["hero-with-image"]),
    async (field) => {
      const block = hero()
      const heading = field === "heading"
        ? JSON.stringify(buildPMDocForContract("", { contract: "title" }))
        : undefined
      const omitAddress = (f: Site, pageId: Id<"pages">, locale: string) =>
        f.t.run(async (ctx) => {
          // Save already refuses a blank slug. Simulate a persisted invalid draft.
          const row = await ctx.db.query("pageLocaleDrafts")
            .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale))
            .unique()
          await ctx.db.patch("pageLocaleDrafts", row!._id, { slug: "" })
        })
      const assertRefused = (f: Site, attempt: () => Promise<unknown>, locale: string) =>
        field === "heading"
          ? refusesWithoutWrites(f.t, attempt, locale, [{ code: "missing_heading", field: "content.heading" }])
          : refusesCodeWithoutWrites(f, attempt, "SLUG_REQUIRED")

      for (const locale of ["en", "fr"]) {
        const f = await fixture(block, { fr: block })
        const saved = await saveHero(f, f.pageId, block, 1, locale, heading)
        if (field === "address") await omitAddress(f, f.pageId, locale)
        await assertRefused(f, () => publish(f, f.pageId, {
          locale, expectedDraftGeneration: saved.draftGeneration,
        }), locale)
        const repaired = await saveHero(f, f.pageId, block, saved.draftGeneration!, locale)
        const published = await publish(f, f.pageId, {
          locale, expectedDraftGeneration: repaired.draftGeneration,
        })
        await expectSelectedSnapshot(f, f.pageId, locale, published.snapshotId)

        const sourceLocale = locale === "en" ? "fr" : "en"
        const prepared = await transitionFixture(sourceLocale)
        const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
        const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
        const invalidTarget = await save(block, draftGeneration, heading)
        if (field === "address") await omitAddress(prepared, prepared.pageId, locale)
        await assertRefused(prepared, await prepare(invalidTarget.generation), locale)
        const repairedTarget = await save(block, invalidTarget.generation)
        const selected = await (await prepare(repairedTarget.generation))()
        await expectSelectedSnapshot(prepared, prepared.pageId, locale, selected.snapshotId!)
      }
    }
  )

  test("ordinary republish checks the frozen draft base when there is no working draft", blockProfile(["hero-with-image"]), async () => {
    const f = await transitionFixture()
    await leaveOldHeroDescriptionEmpty(f)
    const draft = await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en"))
      .unique())
    expect(draft).toBeNull()
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedPublicGeneration: 1, expectedReleaseGeneration: 1,
    }), "en", [{
      code: "missing_required_block_field",
      field: "content.en.blocks.hero-with-image.primary.description",
      params: { blockType: "hero-with-image", blockId: f.block.id, fieldName: "description" },
    }])
  })

  test("the frozen correction arm still selects a snapshot published before the gate", blockProfile(["hero-with-image"]), async () => {
    const f = await transitionFixture()
    await leaveOldHeroDescriptionEmpty(f)
    const { blockers } = await f.owner.query(api.cms.pages.getPrePublishChecklist, {
      pageId: f.pageId, locale: "en",
    })
    expect(blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field", params: { blockType: "hero-with-image", blockId: f.block.id, fieldName: "description" },
    })])
    await startTransition(f, "correct_label")
    const target = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "fr"))
      .unique())
    expect(target).toMatchObject({ hasCurrentSnapshot: true, publicGeneration: 1 })
    const snapshot = await f.t.run(async (ctx) => {
      const selected = (await ctx.db.get("pagePublishedSnapshots", target!.currentSnapshotId!))!
      return ctx.db.get("pageLocalePublicationCandidates", selected.candidateId)
    })
    expect(JSON.parse(snapshot!.payloadJson).localized.content.blocks[0].primary.description).toBe(emptyHeroDescription)
  })

  test("an FR-only required-field blocker does not refuse an EN publish or change FR state", blockProfile(["hero-with-image"]), async () => {
    const fr = hero()
    fr.primary.description = emptyHeroDescription
    const f = await fixture(hero(), { fr })
    const french = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "fr" })
    expect(french.blockers).toEqual([expect.objectContaining({ code: "missing_required_block_field", locales: ["fr"] })])
    const english = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(english.blockers).toEqual([])
    const frBefore = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "fr")).unique())
    await expect(publish(f, f.pageId)).resolves.toMatchObject({ locale: "en", publicGeneration: 1 })
    expect(await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "fr")).unique())).toEqual(frBefore)
  })

  test("an SEO warning alone never refuses an EN publish", blockProfile(["hero-with-image"]), async () => {
    const f = await fixture(hero(), { description: "" })
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings).toEqual([expect.objectContaining({ code: "missing_seo_description" })])
    await expect(publish(f, f.pageId)).resolves.toMatchObject({ locale: "en", publicGeneration: 1 })
  })

  test("a fully filled EN page publishes and selects its new snapshot", blockProfile(["hero-with-image"]), async () => {
    const f = await fixture(hero())
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings).toEqual([])
    const published = await publish(f, f.pageId)
    expect(published).toMatchObject({ locale: "en", publicGeneration: 1 })
    const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())
    expect(state).toMatchObject({ currentSnapshotId: published.snapshotId, publicGeneration: 1, hasCurrentSnapshot: true })
  })

  test("/setup bootstrapInstallation publishes the empty EN Home through publishBootstrapHome", async () => {
    const f = app()
    await expect(f.owner.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Publish gate", timezone: "UTC", defaultLocale: "en",
    })).resolves.toMatchObject({ phase: "snapshot_active" })
    await selectedHome(f, "en")
  })

  test("add-language publishes the empty FR Home through startEmptyHomeInLanguage", async () => {
    const f = app()
    await f.owner.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Publish gate", timezone: "UTC", defaultLocale: "en",
    })
    const changes = [{ moduleId: "multilingual", enabled: true }]
    const preview = await f.owner.query(api.cms.modules.preview, { changes })
    await f.owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
    const { commandTokens: tokens } = await f.owner.query(api.cms.multilingual.getMultilingualState, {})
    await expect(f.owner.mutation(api.cms.multilingual.addSiteLanguage, {
      locale: "fr", expectedSettingsUpdatedAt: tokens.settingsUpdatedAt!,
      expectedAuthorityVersion: tokens.authorityVersion,
      expectedModuleConfigurationVersion: tokens.moduleConfigurationVersion,
    })).resolves.toMatchObject({ ok: true })
    await selectedHome(f, "fr")
    await selectedHome(f, "en")
  })
})
