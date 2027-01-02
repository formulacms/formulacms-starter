import {
  FIXTURE_CARDS_TYPE, FIXTURE_FORM_TYPE, FIXTURE_HERO_TYPE, FIXTURE_OFFER_TYPE, FIXTURE_PROSE_TYPE, asFixtureCards, asFixtureOffer,
  fixtureAsBlock, fixtureCardsType, fixtureOfferDef, fixtureProseType,
} from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks, ALL_FIXTURE_BLOCK_DEFS } = await import("@/test-utils/fixture-blocks")
  const { NEW_BUTTONS_DEF, NEW_STEPS_DEF, OLD_STEPS_DEF, PROFILES_DEF } = await import("@/test-utils/icon-card-fixture")
  return withFixtureBlocks(await importOriginal(), {
    definitions: { ...ALL_FIXTURE_BLOCK_DEFS, [OLD_STEPS_DEF.type]: OLD_STEPS_DEF, [NEW_STEPS_DEF.type]: NEW_STEPS_DEF, [NEW_BUTTONS_DEF.type]: NEW_BUTTONS_DEF, [PROFILES_DEF.type]: PROFILES_DEF },
    hero: true,
  })
})
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/fixture-blocks")).withFixtureNames(await importOriginal()))
/// <reference types="vite/client" />

import { blockChecklistItems, translateChecklistItem } from "@/components/admin/page-editor/lib/checklist"
import { resolveChecklistTarget } from "@/components/admin/page-editor/lib/checklist-target-label"
import { hasChecklistBlockField } from "@/components/admin/page-editor/lib/readiness"
import { buttonsBlock, NEW_BUTTONS_DEF, NEW_BUTTONS_TYPE, NEW_STEPS_TYPE, OLD_STEPS_TYPE, PROFILES_DEF, PROFILES_TYPE, profilesBlock, stepsBlock } from "@/test-utils/icon-card-fixture"
import fr from "@/messages/admin/fr.json"
import { createTranslator } from "next-intl"
import type { FunctionArgs } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { formulacmsBlockTypes } from "../test-utils/block-profile"
import { createSampleBlock } from "./lib/blocks/sample"
import { boolean, group, icon, image, installedBlockDefs, list, relation, richText, select, text, readInstalledBlockDefinition, type Block, type InstalledBlockType, type Primitive } from "./lib/blocks"
import { walkDef } from "./lib/blocks/walk"
import { contentTypeDefs } from "./lib/contentTypes"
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
type TestBlock = Parameters<typeof fixtureAsBlock>[0]
const placeholderImage = {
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

async function transitionFixture(sourceLocale = "en", block: TestBlock = offer()) {
  const f = app()
  await f.owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Publish gate", timezone: "UTC", defaultLocale: sourceLocale,
  })
  const pageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "gate", title: "Publish gate",
    content: { [sourceLocale]: { title: "Publish gate", blocks: [fixtureAsBlock(block)] } },
  })
  const source = await publish(f, pageId, { locale: sourceLocale })
  return { ...f, block, pageId, source }
}

// The definition's own default is the empty value of the required text.
const emptyText = fixtureOfferDef.primary.config.fields.text.default as string

/** Simulate a previously published snapshot, which could contain an empty
 * required field before Publish refused it. Keep its occurrence and reference bindings. */
async function leaveOldTextEmpty(f: Awaited<ReturnType<typeof transitionFixture>>) {
  await f.t.run(async (ctx) => {
    const candidate = (await ctx.db.get("pageLocalePublicationCandidates", f.source.candidateId))!
    const payload = JSON.parse(candidate.payloadJson)
    payload.localized.content.blocks[0].primary.text = emptyText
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
  const save = (draftBlock: TestBlock, expectedDraftGeneration: number, title = "Publication") =>
    f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: f.pageId, locale, slug: "gate",
      expectedDraftGeneration, expectedLifecycleGeneration: 1,
      draft: {
        pageType: "page", localized: { title },
        blocks: [fixtureAsBlock(draftBlock)],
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
// A filled page uses the owner's own links and image: the sample's example-domain
// links raise the sample_link warning, tested on its own below.
function filledBlock(type: string): Block {
  const sample = JSON.parse(JSON.stringify(createSampleBlock(type as InstalledBlockType)).replace(
    /:\/\/([a-z0-9-]+\.)*example\.(com|net|org)/g, "://owner.test"
  )) as TestBlock & { primary: { image?: unknown } }
  if (sample.primary.image) sample.primary.image = { url: "https://owner.test/studio.jpg", width: 1200, height: 800, alt: "Studio" }
  return fixtureAsBlock(sample)
}

/** A section with a text, a label with its link, an image and buttons. */
const offer = () => asFixtureOffer(filledBlock(FIXTURE_OFFER_TYPE))

const steps = (type: string, ...icons: string[]) => stepsBlock(type, icons) as unknown as Block

function publicationState(f: Site & { pageId: Id<"pages"> }, locale: string) {
  return f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", locale)).unique())
}

/** The icon values of the steps block that a visitor's page receives. */
async function publicIcons(f: Site & { pageId: Id<"pages"> }, locale: string) {
  const { languageVersion } = await f.t.query(api.cms.settings.getSiteConfig, {})
  const page = await f.t.query(api.cms.pages.getPublicPageById, { id: f.pageId, locale, languageVersion })
  const { blocks } = page!.content[locale] as unknown as {
    blocks: { primary: { steps: { icon: unknown }[] } }[]
  }
  return blocks[0]!.primary.steps.map((row) => row.icon)
}

// The authority/settings setup follows publicationSnapshots/publicationPolicy.
async function fixture(en: TestBlock, options: { fr?: TestBlock; description?: string; blockBefore?: Block } = {}) {
  const f = app()
  await f.owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homePageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "home", title: "Home",
    content: {
      en: { title: "Home", blocks: [] },
      ...(options.fr ? { fr: { title: "Accueil", blocks: [] } } : {}),
    },
  })
  await f.t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Publish gate", siteUrl: "", defaultLocale: "en",
    enabledLocales: options.fr ? ["en", "fr"] : ["en"], homePageId, updatedAt: Date.now(),
  }))
  const pageId = await f.owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "gate", title: "Publish gate",
    content: {
      en: {
        title: "Publish gate",
        metaDescription: options.description ?? "A complete English page.",
        blocks: options.blockBefore ? [options.blockBefore, fixtureAsBlock(en)] : [fixtureAsBlock(en)],
      },
      ...(options.fr ? { fr: { title: "Publication", metaDescription: "Une page française.", blocks: [fixtureAsBlock(options.fr)] } } : {}),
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

function saveBlock(
  f: Site, pageId: Id<"pages">, block: TestBlock, expectedGeneration: number,
  locale = "en", title = "Publish gate"
) {
  return f.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId,
    expectedLifecycleGeneration: 1,
    localized: {
      locale,
      slug: "gate",
      expectedGeneration,
      draft: {
        pageType: "page",
        localized: { title, metaDescription: "A complete English page." },
        blocks: [fixtureAsBlock(block)],
      },
    },
  })
}

async function expectSelectedSnapshot(
  f: Site,
  pageId: Id<"pages">,
  locale: string,
  snapshotId: Id<"pagePublishedSnapshots">,
  publicGeneration = 1
) {
  const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale))
    .unique())
  expect(state).toMatchObject({
    currentSnapshotId: snapshotId, publicGeneration, hasCurrentSnapshot: true,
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
  code: "PUBLICATION_REFERENCE_TARGET_MISSING" | "PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE"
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

function replaceBlockField(block: TestBlock, path: string, value: unknown): Block {
  const changed = fixtureAsBlock(structuredClone(block))
  const segments = path.split(/[.\[\]]+/).filter(Boolean)
  let target = changed as unknown as Record<string, unknown>
  for (const segment of segments.slice(0, -1)) {
    target = target[segment] as Record<string, unknown>
  }
  target[segments.at(-1)!] = value
  return changed
}

const emptyLists: Array<{ type: string; path: string }> = []
const requiredFieldCases = [FIXTURE_OFFER_TYPE, FIXTURE_HERO_TYPE, FIXTURE_CARDS_TYPE].flatMap((type) => {
  const definition = readInstalledBlockDefinition(type)
  // Expected blockers follow the definition (one rule, blockFieldGaps): a
  // link that declares `pairsWith` and its label are judged as one pair at
  // the link's address; an empty list row reports each required leaf.
  const cases: Array<{ type: string; path: string; empty: unknown; kind: string; example: string; at: string[]; pair: boolean }> = []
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
        .filter(([, field]) => field.validator.isOptional !== "optional" && !(field.kind === "richText" && field.config.contract === "title")).map(([key]) => `${indexedPath}.${key}`)
      : [pairLink ?? indexedPath]
    const add = (empty: unknown, example = def.kind) =>
      cases.push({ type, path: indexedPath, empty, kind: def.kind, example, at: leaves, pair })
    switch (def.kind) {
      case "text": add(""); break
      // An empty title publishes (owner 2026-12-23, own test below).
      case "richText": if (def.config.contract !== "title") add(def.default); break
      // A required image holding the grey box publishes with a warning (own tests below).
      case "image": break
      case "list":
        // A list's required rows are its `min` (decided 2026-11-28):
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
        if (type === FIXTURE_CARDS_TYPE) {
          const fields = def.config.fields as Record<string, Primitive>
          add(Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.default])))
        }
        break
    }
  }, { path: prefix })
  if (definition) {
    discover(definition.primary, "primary")
    if (definition.items) discover(definition.items, "items")
  }
  return cases
})

describe("server Publish gate", () => {
  test("the installed primitive inventory is covered by gap cases and valid boolean/select controls", () => {
    const kinds = new Set<string>()
    for (const [type, descriptor] of Object.entries(installedBlockDefs)) {
      // A block of the site owner can have any kind of field.
      if (!type.includes("fixture") && !(formulacmsBlockTypes as readonly string[]).includes(type)) continue
      for (const root of [descriptor.primary, "items" in descriptor ? descriptor.items : undefined]) {
        if (root) walkDef(root, ({ def }) => { kinds.add(def.kind) })
      }
    }
    expect([...kinds].sort()).toEqual([
      "boolean", "group", "icon", "image", "link", "list", "richText", "select", "text",
    ])
    const primary = group({
      enabled: boolean({ default: true }),
      style: select({ options: ["plain", "accent"], default: "plain" }),
      // 2026-12-06: legacy optional storage still has required content.
      optionalGroup: group({ label: text() }).optional(),
      buttonIcon: icon(),
      iconPlacement: select({ options: ["left", "right"], default: "left" }),
    })
    expect(requiredGaps({ primary: { enabled: false, style: "accent", optionalGroup: { label: "Content" }, buttonIcon: "Mail", iconPlacement: "right" } }, { primary })).toEqual([])
    expect(requiredGaps({ primary: { enabled: false, style: "accent", optionalGroup: { label: "Content" }, buttonIcon: "" } }, { primary })).toEqual([
      { path: "primary.buttonIcon", kind: "icon" },
    ])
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
    async ({ type, path, empty, kind, at, pair }) => {
      const filled = filledBlock(type)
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
        const saved = await saveBlock(f, f.pageId, invalid, 1, locale)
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
        const repaired = await saveBlock(f, f.pageId, filled, saved.draftGeneration!, locale)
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

  // Owner 2026-12-23: the page already says "Contact us" above the form.
  test.each((["en", "fr"] as const).flatMap((locale) => [FIXTURE_HERO_TYPE, FIXTURE_FORM_TYPE, FIXTURE_PROSE_TYPE, FIXTURE_CARDS_TYPE].map((type) => ({ locale, type }))))(
    "a $type with an empty title publishes in $locale, and the editor's checklist agrees", async ({ locale, type }) => {
      const filled = filledBlock(type)
      const title = type === FIXTURE_CARDS_TYPE ? "items[0].title" : "primary.heading"
      const untitled = replaceBlockField(filled, title, JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 } }] }))
      const f = await fixture(filled, { fr: filled })
      let generation = 1
      if (type === FIXTURE_CARDS_TYPE) {
        // An empty body beside the empty title still stops, and alone.
        const saved = await saveBlock(f, f.pageId, replaceBlockField(untitled, "items[0].body", emptyText), generation, locale)
        generation = saved.draftGeneration!
        await refusesWithoutWrites(f.t, () => publish(f, f.pageId, { locale, expectedDraftGeneration: generation }), locale, [{
          code: "missing_required_block_field", params: { blockType: type, blockId: filled.id, fieldName: "[0].body" },
          field: `content.${locale}.blocks.${type}.items[0].body`,
        }])
      }
      const saved = await saveBlock(f, f.pageId, untitled, generation, locale)
      const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
      expect(checklist.blockers).toEqual([])
      expect([...checklist.blockers, ...checklist.warnings].filter((item) => item.field?.includes(".blocks."))).toEqual([])
      expect(blockChecklistItems(untitled, locale)).toEqual([])
      const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration })
      await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)
    }
  )

  // Owner 2026-12-06: lists need at least one item, even without a declared min.
  test.each(emptyLists)("2026-12-06: empty $type $path lists save but refuse Publish in EN and FR", async ({ type, path }) => {
    const filled = filledBlock(type)
    const empty = replaceBlockField(filled, path, [])
    for (const locale of ["en", "fr"]) {
      const f = await fixture(filled, { fr: filled })
      const saved = await saveBlock(f, f.pageId, empty, 1, locale)
      const params = { blockType: type, blockId: empty.id, fieldName: path }
      await refusesWithoutWrites(f.t, () => publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration }), locale,
        [{ code: "missing_required_block_field", params, field: `content.${locale}.blocks.${type}.${path}` }])
      const repaired = await saveBlock(f, f.pageId, filled, saved.draftGeneration!, locale)
      const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: repaired.draftGeneration })
      await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)
    }
  })

  test.each(["en", "fr"])("a grey placeholder image warns and publishes in %s on both draft writers", async (locale) => {
    const block = offer()
    block.primary.image = placeholderImage
    const params = { variant: "image", blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "image" } as const
    const field = `content.${locale}.blocks.fixture-offer.primary.image`

    const f = await fixture(block, { fr: block })
    const saved = await saveBlock(f, f.pageId, block, 1, locale)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings.filter((item) => item.code === "placeholder_image")).toEqual([
      expect.objectContaining({ severity: "warning", params, field, locales: [locale] }),
    ])
    const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)

    // The prepared draft arm (language transition) publishes it too.
    const sourceLocale = locale === "en" ? "fr" : "en"
    const prepared = await transitionFixture(sourceLocale)
    const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
    const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
    const staged = await save(block, draftGeneration)
    const selected = await (await prepare(staged.generation))()
    await expectSelectedSnapshot(prepared, prepared.pageId, locale, selected.snapshotId!)
  })

  test("2026-12-06: a missing image saves but Publish waits for repair", async () => {
    const block = offer()
    block.primary.image = {} as typeof block.primary.image
    const f = await fixture(block)
    const saved = await saveBlock(f, f.pageId, block, 1)
    const params = { variant: "image", blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "image" } as const
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration }), "en",
      [{ code: "missing_required_block_field", params, field: "content.en.blocks.fixture-offer.primary.image" }])
  })

  test.each(["en", "fr"])("incomplete %s draft keeps the previous snapshot, then repairs and publishes", async locale => {
    const block = offer()
    const f = await fixture(block, { fr: block })
    const initial = await publish(f, f.pageId, { locale })
    const releaseGeneration = (await f.t.run(ctx => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", q => q.eq("pageId", f.pageId).eq("locale", locale)).unique()))!.releaseGeneration
    const invalid = replaceBlockField(block, "primary.text", emptyText)
    const saved = await saveBlock(f, f.pageId, invalid, 1, locale)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      locale, expectedDraftGeneration: saved.draftGeneration, expectedPublicGeneration: initial.publicGeneration,
      expectedReleaseGeneration: releaseGeneration,
    }), locale, [{ code: "missing_required_block_field", params: {
      blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "text",
    }, field: `content.${locale}.blocks.fixture-offer.primary.text` }])
    await expectSelectedSnapshot(f, f.pageId, locale, initial.snapshotId)
    const repaired = await saveBlock(f, f.pageId, block, saved.draftGeneration!, locale)
    const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: repaired.draftGeneration,
      expectedPublicGeneration: initial.publicGeneration, expectedReleaseGeneration: releaseGeneration })
    await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId, initial.publicGeneration + 1)
  })

  test("refuses an EN empty required text with PAGE_PUBLISH_BLOCKED and no publication writes", async () => {
    const block = offer()
    const f = await fixture(block)
    block.primary.text = emptyText
    const saved = await saveBlock(f, f.pageId, block, 1)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field", params: { fieldName: "text", blockType: FIXTURE_OFFER_TYPE, blockId: block.id }, locales: ["en"],
    })])
    const params = { fieldName: "text", blockType: FIXTURE_OFFER_TYPE, blockId: block.id }
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    }), "en", [{ code: "missing_required_block_field", params, field: "content.en.blocks.fixture-offer.primary.text" }])

    block.primary.text = offer().primary.text
    const repaired = await saveBlock(f, f.pageId, block, saved.draftGeneration!)
    const result = await publish(f, f.pageId, { expectedDraftGeneration: repaired.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("a never-published page with block and rich-text self-links publishes; two unpublished pages linking to each other still block", async () => {
    const f = await fixture(offer())
    async function saveLinks(pageId: Id<"pages">, targetId: Id<"pages">, slug: string, blockSelfLink = false) {
      const block = offer()
      block.items[0]!.link = { type: "internal", pageId: blockSelfLink ? pageId : targetId }
      const body = replaceBlockField(createSampleBlock(fixtureProseType), "primary.body", richTextLink(targetId))
      return f.owner.mutation(api.cms.publication.saveEditorDraft, {
        pageId, expectedLifecycleGeneration: 1,
        localized: { locale: "en", slug, expectedGeneration: 1, draft: {
          pageType: "page", localized: { title: "Linked page", metaDescription: "A page with links." },
          blocks: [fixtureAsBlock(block), body],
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
      pageType: "page", status: "draft", slug, title: slug,
      content: { en: { title: slug, blocks: [fixtureAsBlock(offer())] } },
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

  test("a sample button with its label but no destination saves and blocks Publish", async () => {
    const block = offer()
    const f = await fixture(block)
    block.items[0]!.link = { type: "none" }
    const saved = await saveBlock(f, f.pageId, block, 1)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    }), "en", [{
      code: "missing_required_block_field",
      field: "content.en.blocks.fixture-offer.items[0].link",
      params: { blockType: FIXTURE_OFFER_TYPE, variant: "link_pair", blockId: block.id, fieldName: "[0].link" },
    }])
  })

  // Empty icons (0.5.5, step 4.1), case 4: the shared button keeps its rule.
  test("a sample button with its icon on and no icon chosen saves and blocks Publish; the published page stays", async () => {
    const block = offer()
    const f = await fixture(block)
    const first = await publish(f, f.pageId)
    const { releaseGeneration } = (await publicationState(f, "en"))!
    block.items[0] = { ...block.items[0]!, withIcon: true, icon: "" }
    const saved = await saveBlock(f, f.pageId, block, 1)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration, expectedPublicGeneration: 1, expectedReleaseGeneration: releaseGeneration,
    }), "en", [{
      code: "missing_required_block_field",
      field: "content.en.blocks.fixture-offer.items[0].icon",
      params: { blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "[0].icon" },
    }])
    await expectSelectedSnapshot(f, f.pageId, "en", first.snapshotId)
  })

  // The same rule for a new block that holds its own copy of the button fields.
  test("a button list written inside a new block keeps the button's rule, and the block's own icon warns", async () => {
    const { parseBlockSpecJson } = await import("@/lib/blocks/authoring/persist")
    const { primitiveToSpec } = await import("@/lib/blocks/authoring/scaffold")
    const primary = primitiveToSpec(NEW_BUTTONS_DEF.primary)
    const model = JSON.stringify({
      type: NEW_BUTTONS_TYPE, label: "Buttons", description: "Buttons beside an icon", icon: "LayoutGrid", group: "cta",
      primary: JSON.parse(JSON.stringify(primary, (key, value) => key === "showsPlaceholder" ? undefined : value)),
      coverage: [{ path: "primary.actions[].link", status: "structural", reason: "The label opens it." }],
    })
    const made = parseBlockSpecJson(model, { newBlock: true })
    expect(made.primary).toEqual(primary)
    // An update of a block whose button list has the opt-in gives the same.
    const stored = parseBlockSpecJson(model.replace(/"kind":"icon"(?:,"config":\{\})?/g, '"kind":"icon","config":{"showsPlaceholder":true}'))
    expect(JSON.stringify(stored).match(/showsPlaceholder/g)).toHaveLength(2)
    expect(parseBlockSpecJson(model, { stored }).primary).toEqual(primary)

    const f = await fixture(buttonsBlock("", "Mail") as unknown as Block)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings.filter((item) => item.code === "placeholder_icon").map((item) => item.field))
      .toEqual([`content.en.blocks.${NEW_BUTTONS_TYPE}.primary.badge`])
    const first = await publish(f, f.pageId)
    const { releaseGeneration } = (await publicationState(f, "en"))!
    const saved = await saveBlock(f, f.pageId, buttonsBlock("", "") as unknown as Block, 1)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration, expectedPublicGeneration: 1, expectedReleaseGeneration: releaseGeneration,
    }), "en", [{
      code: "missing_required_block_field",
      field: `content.en.blocks.${NEW_BUTTONS_TYPE}.primary.actions[0].icon`,
      params: { blockType: NEW_BUTTONS_TYPE, blockId: "buttons-1", fieldName: "actions[0].icon" },
    }])
    await expectSelectedSnapshot(f, f.pageId, "en", first.snapshotId)
  })

  // Icon in a link (0.5.5, step 4.1), case 3: the mark opens the sample of the block, never the publishing.
  test("links that had no name in the paste save with empty labels, and Publish waits for each name and address", async () => {
    const { sampleFieldGaps } = await import("@/lib/blocks/authoring/factory-policy")
    const people = (...links: Parameters<typeof profilesBlock>) => profilesBlock(...links) as unknown as Block
    expect(sampleFieldGaps(PROFILES_DEF, people([""], [""]))).toEqual([])
    const url = "https://example.org/dana"
    const f = await fixture(people(["Dana", url], ["Priya", url]))
    const first = await publish(f, f.pageId)
    let generation = 1
    for (const [links, open] of [[[[""], [""]], [0, 1]], [[["Dana", url], ["Priya"]], [1]], [[["Dana", url], ["", url]], [1]]] as [Parameters<typeof profilesBlock>, number[]][]) {
      const { releaseGeneration } = (await publicationState(f, "en"))!
      const saved = await saveBlock(f, f.pageId, people(...links), generation)
      generation = saved.draftGeneration!
      await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
        expectedDraftGeneration: generation, expectedPublicGeneration: 1, expectedReleaseGeneration: releaseGeneration,
      }), "en", open.map(row => ({
        code: "missing_required_block_field",
        field: `content.en.blocks.${PROFILES_TYPE}.primary.people[${row}].link1`,
        params: { blockType: PROFILES_TYPE, variant: "link_pair", blockId: "profiles-1", fieldName: `people[${row}].link1` },
      })))
      await expectSelectedSnapshot(f, f.pageId, "en", first.snapshotId)
    }
  })

  // Empty icons, case 3: a block made before the placeholder.
  test.each(["", "OldIconName"])("a published page that holds the icon name %j stays as it is, and an empty icon still blocks Publish", async (name) => {
    const f = await fixture(steps(OLD_STEPS_TYPE, "Mail"))
    const first = await publish(f, f.pageId)
    // Such a snapshot dates from before the icon rules.
    await f.t.run(async (ctx) => {
      const snapshot = (await ctx.db.get("pagePublishedSnapshots", first.snapshotId))!
      const candidate = (await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId))!
      const payload = JSON.parse(candidate.payloadJson)
      payload.localized.content.blocks[0].primary.steps[0].icon = name
      const serialized = serializeLocalePublicationCandidate(payload)
      const digest = await digestLocalePublicationCandidate(serialized.payloadJson)
      await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, { ...serialized, digest })
      await ctx.db.patch("pagePublishedSnapshots", first.snapshotId, { candidateDigest: digest })
    })
    expect(await publicIcons(f, "en")).toEqual([name])
    const { releaseGeneration } = (await publicationState(f, "en"))!
    const saved = await saveBlock(f, f.pageId, steps(OLD_STEPS_TYPE, ""), 1)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration, expectedPublicGeneration: 1, expectedReleaseGeneration: releaseGeneration,
    }), "en", [{
      code: "missing_required_block_field",
      field: `content.en.blocks.${OLD_STEPS_TYPE}.primary.steps[0].icon`,
      params: { blockType: OLD_STEPS_TYPE, blockId: "steps-1", fieldName: "steps[0].icon" },
    }])
    expect(await publicIcons(f, "en")).toEqual([name])
  })

  /** The icon warnings of one language: which row, and for which language. */
  const iconWarnings = async (f: Site & { pageId: Id<"pages"> }, locale: string) => {
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
    expect(checklist.blockers).toEqual([])
    return checklist.warnings.filter((item) => item.code === "placeholder_icon")
  }
  const iconWarning = (locale: string, row: number) => expect.objectContaining({
    severity: "warning", locales: [locale],
    field: `content.${locale}.blocks.${NEW_STEPS_TYPE}.primary.steps[${row}].icon`,
    params: { blockType: NEW_STEPS_TYPE, blockId: "steps-1", fieldName: `steps[${row}].icon` },
  })

  test("a page with a removed picture and a removed icon publishes without a word about them; a picture without an address still blocks", async () => {
    const f = await fixture(steps(NEW_STEPS_TYPE, "Mail"))
    const withPhoto = (photo: object, icon = "none") => {
      const block = steps(NEW_STEPS_TYPE, icon) as unknown as { primary: { photo: object } }
      block.primary.photo = photo
      return block as unknown as Block
    }
    const empty = await saveBlock(f, f.pageId, withPhoto({}), 1)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, { expectedDraftGeneration: empty.draftGeneration }), "en", [{
      code: "missing_required_block_field",
      field: `content.en.blocks.${NEW_STEPS_TYPE}.primary.photo`,
      params: { blockType: NEW_STEPS_TYPE, blockId: "steps-1", fieldName: "photo", variant: "image" },
    }])
    const saved = await saveBlock(f, f.pageId, withPhoto({ url: "" }), empty.draftGeneration!)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect([...checklist.blockers, ...checklist.warnings].filter((item) => item.params?.blockId)).toEqual([])
    await publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration })
    expect(await publicIcons(f, "en")).toEqual(["none"])
  })

  // Empty icons, case 1: D3 saved with empty icons, reopened, a row added and
  // an icon removed.
  test("a page whose steps have empty icons saves them as empty, warns for each one and publishes", async () => {
    const f = await fixture(steps(NEW_STEPS_TYPE, "", "Mail"))
    const edited = steps(NEW_STEPS_TYPE, "", "", "")
    const saved = await saveBlock(f, f.pageId, edited, 1)
    const warnings = await iconWarnings(f, "en")
    expect(warnings).toEqual([0, 1, 2].map((row) => iconWarning("en", row)))
    // The page editor says the same before Save.
    expect(blockChecklistItems(edited, "en")).toEqual(warnings.map((item) => ({ ...item, message: "" })))
    const result = await publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
    expect(await publicIcons(f, "en")).toEqual(["", "", ""])
  })

  // Empty icons, case 2.
  test("French keeps its own empty icon and its own warning; publishing French alone leaves English as it is", async () => {
    const f = await fixture(steps(NEW_STEPS_TYPE, "Mail"), { fr: steps(NEW_STEPS_TYPE, "") })
    expect(await iconWarnings(f, "en")).toEqual([])
    expect(await iconWarnings(f, "fr")).toEqual([iconWarning("fr", 0)])
    const english = await publish(f, f.pageId)
    const french = await publish(f, f.pageId, {
      locale: "fr", expectedReleaseGeneration: (await publicationState(f, "fr"))?.releaseGeneration ?? 0,
    })
    const { homePageId } = await f.t.query(api.cms.settings.getSiteConfig, {})
    await publish(f, homePageId!, { locale: "fr" })
    expect([await publicIcons(f, "en"), await publicIcons(f, "fr")]).toEqual([["Mail"], [""]])

    const saved = await saveBlock(f, f.pageId, steps(NEW_STEPS_TYPE, "Star", ""), 1, "fr")
    expect(await iconWarnings(f, "fr")).toEqual([iconWarning("fr", 1)])
    await publish(f, f.pageId, {
      locale: "fr", expectedDraftGeneration: saved.draftGeneration, expectedPublicGeneration: french.publicGeneration,
      expectedReleaseGeneration: (await publicationState(f, "fr"))!.releaseGeneration,
    })
    expect([await publicIcons(f, "en"), await publicIcons(f, "fr")]).toEqual([["Mail"], ["Star", ""]])
    await expectSelectedSnapshot(f, f.pageId, "en", english.snapshotId)
    expect(await iconWarnings(f, "en")).toEqual([])
  })

  // Empty icons, case 6: the prepared draft of a language change.
  test("a prepared French page with an empty icon is selected", async () => {
    const prepared = await transitionFixture("en", steps(NEW_STEPS_TYPE, "Mail"))
    const transitionId = await startTransition(prepared, "replace_content", "en")
    const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, "fr")
    const staged = await save(steps(NEW_STEPS_TYPE, ""), draftGeneration)
    const selected = await (await prepare(staged.generation))()
    await expectSelectedSnapshot(prepared, prepared.pageId, "fr", selected.snapshotId!)
  })

  test("an EN block link without descriptor relations refuses unpublished and missing targets without writes", async () => {
    // The Page descriptor has no shared or localized relation fields.
    const block = offer()
    const f = await fixture(block)
    const targetId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "unpublished-target", title: "Unpublished target",
      content: { en: { title: "Unpublished target", blocks: [] } },
    })
    block.items[0]!.link = { type: "internal", pageId: targetId }
    const saved = await saveBlock(f, f.pageId, block, 1)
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
  ] as const)("a $locale refusal names the linked page by its Content list title", async ({ locale, unpublished }) => {
    const f = await fixture(offer(), { fr: offer() })
    // Never published, with its own title in each language.
    const unpublishedId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "unpublished-target", title: "Unpublished target",
      content: {
        en: { title: "Unpublished target", blocks: [] },
        fr: { title: "Cible non publiée", blocks: [] },
      },
    })
    // Published in English only, then moved to Trash: FR has no title of its
    // own, so the reason uses the default language's title.
    const trashedId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "old-page", title: "Old page",
      content: { en: { title: "Old page", blocks: [] } },
    })
    await publish(f, trashedId)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: trashedId, expectedLifecycleGeneration: 1,
    })
    let generation = 1
    for (const [targetId, targetTitle] of [[unpublishedId, unpublished], [trashedId, "Old page"]] as const) {
      const block = offer()
      block.items[0]!.link = { type: "internal", pageId: targetId }
      const saved = await saveBlock(f, f.pageId, block, generation, locale)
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

  // Save accepts the exact draft the editor sends for an emptied name; only Publish refuses it.
  test("Save accepts a draft without a name; Publish still needs a name (EN)", async () => {
    const f = await fixture(offer())
    const saved = await f.owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId: f.pageId,
      expectedLifecycleGeneration: 1,
      localized: {
        locale: "en", slug: "gate", expectedGeneration: 1,
        draft: {
          pageType: "page",
          localized: {
            title: "",
            metaDescription: "A complete English page.",
          },
          blocks: [fixtureAsBlock(offer())],
        },
      },
    })
    expect(saved.draftGeneration).toBe(2)
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedDraftGeneration: saved.draftGeneration,
    }), "en", [{ code: "missing_default_locale_title", params: { contentType: "page" }, field: "content.title" }])
  })

  test("alt text is a warning and does not stop Publish", async () => {
    const block = offer()
    block.primary.image.alt = ""
    const f = await fixture(block, { blockBefore: createSampleBlock(fixtureProseType) })
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, {
      pageId: f.pageId, locale: "en",
    })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "missing_image_alt_text", severity: "warning" }),
    ]))
    const result = await publish(f, f.pageId)
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("example-domain links warn once per field, name it, focus it and leave Publish open", async () => {
    const block = offer()
    const [button] = block.items
    block.items = [
      { ...button!, link: { type: "external", url: "https://example.com/demo" } },
      { ...button!, link: { type: "external", url: "https://example.community/start" } },
    ]
    block.primary.link = { type: "external", url: "https://notexample.com/careers" }
    const linked = (...hrefs: string[]) => JSON.stringify({ type: "doc", content: [{
      type: "paragraph",
      content: hrefs.map((href) => ({ type: "text", text: `Read ${href} `, marks: [{ type: "link", attrs: { href } }] })),
    }] })
    const body = replaceBlockField(createSampleBlock(fixtureProseType), "primary.body",
      linked("https://docs.EXAMPLE.org/start", "https://example.net/second"))
    const f = await fixture(block, { blockBefore: body })
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    const warnings = checklist.warnings.filter((item) => item.code === "sample_link")
    expect(warnings).toEqual([
      {
        code: "sample_link", severity: "warning", locales: ["en"],
        message: "EN fixture-prose still links to a sample address (docs.example.org). Replace it with your own link.",
        params: { blockType: FIXTURE_PROSE_TYPE, blockId: body.id, fieldName: "body" },
        field: "content.en.blocks.fixture-prose.primary.body",
      },
      {
        code: "sample_link", severity: "warning", locales: ["en"],
        message: "EN fixture-offer still links to a sample address (example.com). Replace it with your own link.",
        params: { blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "[0].link" },
        field: "content.en.blocks.fixture-offer.items[0].link",
      },
    ])

    // The editor's "Edit text" action focuses the server's own field address.
    const metadata = createTranslator({ locale: "fr", messages: fr.metadata })
    const targets = warnings.map((item) => resolveChecklistTarget(item, metadata, "fr", "en", "Champ"))
    expect(targets).toEqual([
      expect.objectContaining({ locale: "en", blockId: body.id, fieldPath: "primary.body" }),
      expect.objectContaining({ locale: "en", blockId: block.id, fieldPath: "items.0.link" }),
    ])
    expect(targets[1]!.fieldLabel).toMatch(/^Offre › /)
    expect(hasChecklistBlockField(warnings[0]!)).toBe(true)
    const t = createTranslator({ locale: "fr", messages: fr.editor.prePublish.items })
    expect(translateChecklistItem(warnings[1]!, t, { block: () => targets[1]!.fieldLabel }))
      .toBe(`${targets[1]!.fieldLabel}\u202f: un lien pointe encore vers une adresse d’exemple (comme example.com). Remplacez-le par votre propre lien.`)

    // A warning never refuses Publish; the editor's acknowledgement is client state.
    const result = await publish(f, f.pageId)
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("links without an address in a text give one warning per block, publish as they are, and stay after a restore and in a copy", async () => {
    const cards = asFixtureCards(createSampleBlock(fixtureCardsType))
    const sentence = (...links: object[]) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
      { type: "text", text: "Spring sale until 31 March. " },
      ...links.map((attrs) => ({ type: "text", text: "Shop the sale", marks: [{ type: "link", attrs }] })),
    ] }] })
    const page = (intro: string, body: string) =>
      fixtureAsBlock({ ...cards, primary: { ...cards.primary, intro }, items: [{ ...cards.items[0]!, body }] })
    const empty = page(sentence({ href: "" }, { href: " ", target: "_blank" }), sentence({ href: "" }))
    const f = await fixture(createSampleBlock(fixtureProseType))
    const linkWarnings = async () => {
      const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
      expect(checklist.blockers).toEqual([])
      return checklist.warnings.filter((item) => item.code === "missing_link_address")
    }
    const warningOn = (fieldName: string, field: string) => ({
      code: "missing_link_address", severity: "warning", locales: ["en"],
      message: `EN fixture-cards has a link without an address in ${fieldName}.`,
      params: { blockType: "fixture-cards", blockId: cards.id, fieldName }, field: `content.en.blocks.fixture-cards.${field}`,
    })
    const draftText = (pageId = f.pageId) => f.t.run(async (ctx) => {
      const [draft] = await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId)).order("desc").take(1)
      const { primary, items } = asFixtureCards("blocks" in draft!.content ? draft!.content.blocks?.[0] : undefined)
      return [primary.intro, items[0]!.body]
    })
    const written = [empty].map(asFixtureCards).flatMap(({ primary, items }) => [primary.intro, items[0]!.body])

    let saved = await saveBlock(f, f.pageId, empty, 1)
    expect(await linkWarnings()).toEqual([warningOn("intro", "primary.intro")])
    expect(await draftText()).toEqual(written)
    const { snapshotId } = await publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", snapshotId)

    // The site owner fills the first text in: the next one is named. Then a page is the target.
    saved = await saveBlock(f, f.pageId, page(sentence({ href: "/sale" }), sentence({ href: "" })), saved.draftGeneration!)
    expect(await linkWarnings()).toEqual([warningOn("[0].body", "items[0].body")])
    saved = await saveBlock(f, f.pageId, page(sentence({ href: "/sale" }), sentence({ href: "", pageId: f.pageId })), saved.draftGeneration!)
    expect(await linkWarnings()).toEqual([])

    const state = (await publicationState(f, "en"))!
    await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
      pageId: f.pageId, locale: "en", snapshotId, expectedDraftGeneration: state.draftGeneration,
      expectedSharedDraftGeneration: 1, expectedLifecycleGeneration: 1,
      expectedPublicGeneration: state.publicGeneration, expectedReleaseGeneration: state.releaseGeneration,
    })
    expect(await draftText()).toEqual(written)
    const copy = await f.owner.mutation(api.cms.publication.duplicatePage, { pageId: f.pageId, locale: "en" })
    expect(await draftText(copy.pageId)).toEqual(written)
  })

  // Every link variant that renders a URL is inspected: a Media link keeps the
  // address it had as an External link when the owner switches its type.
  test.each((["external", "media"] as const).flatMap((type) =>
    ["example.com", "example.net", "example.org"].map((domain) => ({ type, domain }))
  ))("a $type button to $domain alone warns; look-alike hosts do not; Publish stays open", async ({ type, domain }) => {
    const block = offer()
    const f = await fixture(block)
    const file = type === "media" ? await f.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["guide"], { type: "application/pdf" }))
      const mediaId = await ctx.db.insert("media", {
        filename: "guide.pdf", storageId, url: "https://owner.test/guide.pdf", size: 5,
        mimeType: "application/pdf", uploadedAt: Date.now(),
      })
      return { mediaId }
    }) : {}
    const [first, second] = block.items
    block.items = [
      { ...first!, link: { type, url: `https://${domain}/demo`, ...file } },
      { ...second!, link: { type, url: "https://example.community/start", ...file } },
    ]
    block.primary.link = { type, url: "https://notexample.com/careers", ...file }
    const saved = await saveBlock(f, f.pageId, block, 1)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings.filter((item) => item.code === "sample_link")).toEqual([{
      code: "sample_link", severity: "warning", locales: ["en"],
      message: `EN fixture-offer still links to a sample address (${domain}). Replace it with your own link.`,
      params: { blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "[0].link" },
      field: "content.en.blocks.fixture-offer.items[0].link",
    }])
    const result = await publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test("2026-12-06: stale URLs do not warn, but an empty link blocks Publish", async () => {
    const block = offer()
    const f = await fixture(block)
    const [first, second] = block.items
    block.primary.link = { type: "external", url: "https://www.example.net/careers" }
    // Switching type keeps the old url; these variants never render it.
    block.items = [
      { ...first!, link: { type: "internal", pageId: f.pageId, url: "https://example.com/old" } },
      { ...second!, link: { type: "anchor", anchor: "start", url: "https://example.org/old" } },
    ]
    let saved = await saveBlock(f, f.pageId, block, 1)
    const sampleLinks = async () => (await f.owner.query(api.cms.pages.getPrePublishChecklist, {
      pageId: f.pageId, locale: "en",
    })).warnings.filter((item) => item.code === "sample_link")
    expect(await sampleLinks()).toEqual([{
      code: "sample_link", severity: "warning", locales: ["en"],
      message: "EN fixture-offer still links to a sample address (www.example.net). Replace it with your own link.",
      params: { blockType: FIXTURE_OFFER_TYPE, blockId: block.id, fieldName: "link" },
      field: "content.en.blocks.fixture-offer.primary.link",
    }])

    block.primary.link = { type: "none", url: "https://example.com/careers" }
    delete (block.primary as { linkLabel?: string }).linkLabel
    saved = await saveBlock(f, f.pageId, block, saved.draftGeneration!)
    expect(await sampleLinks()).toEqual([])
    await expect(publish(f, f.pageId, { expectedDraftGeneration: saved.draftGeneration })).rejects.toThrow("PAGE_PUBLISH_BLOCKED")
  })

  test("a prepared FR draft with an empty required text returns PAGE_PUBLISH_BLOCKED without writes", async () => {
    const f = await transitionFixture()
    const transitionId = await startTransition(f, "replace_content")
    const { row, save, prepare, draftGeneration } = await prepareDraft(f, transitionId, "fr")
    const source = offer()
    const block = { ...source, primary: { ...source.primary, text: emptyText } }
    const invalid = await save(block, draftGeneration)
    const attempt = await prepare(invalid.generation)
    const beforeTransitionRow = await row()
    await refusesWithoutWrites(f.t, attempt, "fr", [{
      code: "missing_required_block_field",
      field: "content.fr.blocks.fixture-offer.primary.text",
      params: { blockType: FIXTURE_OFFER_TYPE, fieldName: "text", blockId: block.id },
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

  test("prepared block links keep Save open, refuse excluded targets and close deferred targets before activation", async () => {
    const f = await transitionFixture()
    const createTarget = (slug: string) => f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug, title: slug,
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

  // A link in a list-item body: convex-test stores only shipped block types, so
  // that case runs on the link collector with the test-only fixture block
  // (convex/lib/blocks/body-contract.test.ts).
  test.each([
    { type: fixtureProseType, field: "primary.body" },
  ])("$type $field rich-text links refuse unavailable targets on both draft writers", async ({ type, field }) => {
    const block = createSampleBlock(type)
    const target = async (f: Site, status: "unpublished" | "archived" | "missing" | "published") => {
      const pageId = await f.owner.mutation(api.cms.pages.create, {
        pageType: "page", status: "draft", slug: status, title: status,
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
      const invalid = await saveBlock(f, f.pageId, withLink(await target(f, status)), 1)
      const code = status === "missing" ? "broken_internal_link" : "archived_relation_target"
      const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
      expect.soft(checklist.blockers.map((item) => item.code)).toEqual([code])
      const blockers = checklist.blockers.map(({ code, params }) => params ? { code, params } : { code })
      await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
        expectedDraftGeneration: invalid.draftGeneration,
      }), "en", blockers)
      const repaired = await saveBlock(f, f.pageId, withLink(await target(f, "published")), invalid.draftGeneration!)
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
  ])("rich-text image Publish gate warns for $shape in $locale and publishes on both draft writers", async ({ locale, multiple }) => {
    const block = createSampleBlock(fixtureProseType)
    const withPlaceholder = (sources: string[]) => replaceBlockField(
      block, "primary.body",
      richTextImages(...(multiple
        ? [sources[0]!, placeholderImage.url, sources[1]!]
        : [placeholderImage.url]))
    )
    const warning = {
      code: "placeholder_image" as const, severity: "warning" as const, locales: [locale],
      params: { variant: "image" as const, blockType: block.type, blockId: block.id, fieldName: "body" },
      field: `content.${locale}.blocks.fixture-prose.primary.body`,
    }

    const f = await fixture(block, { fr: block })
    const photos = await storeRichTextPhotos(f)
    const saved = await saveBlock(f, f.pageId, withPlaceholder(photos.map((photo) => photo.url)), 1, locale)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings.filter((item) => item.code === "placeholder_image")).toEqual([
      expect.objectContaining(warning),
    ])
    const result = await publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, locale, result.snapshotId)

    const sourceLocale = locale === "en" ? "fr" : "en"
    const prepared = await transitionFixture(sourceLocale, block)
    const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
    const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
    const stagedPhotos = await storeRichTextPhotos(prepared)
    const staged = await save(withPlaceholder(stagedPhotos.map((photo) => photo.url)), draftGeneration)
    const selected = await (await prepare(staged.generation))()
    await expectSelectedSnapshot(prepared, prepared.pageId, locale, selected.snapshotId!)

    for (const [site, records] of [[f, photos], [prepared, stagedPhotos]] as const) {
      const refs = await site.t.run((ctx) => ctx.db.query("pagePublicationMediaReferences")
        .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
          q.eq("pageId", site.pageId).eq("locale", locale).eq("sourceKind", "current_public"))
        .collect())
      // Only real photos are referenced; the grey box is no Media item.
      expect(refs.map((ref) => ref.mediaId).sort()).toEqual(
        (multiple ? records : []).map((record) => record.mediaId).sort()
      )
    }
  })

  test("rich-text image Publish gate walks list items and shared and localized descriptor fields", async () => {
    const f = await fixture(createSampleBlock(fixtureProseType))
    const page = (await f.t.run((ctx) => ctx.db.get("pages", f.pageId)))!
    const photo = richTextImages(placeholderImage.url)
    const faq = asFixtureCards(createSampleBlock(fixtureCardsType))
    const list = replaceBlockField(fixtureAsBlock(faq), "items[1].body", photo)
    // The installed contact item label and Heading contracts do not admit image nodes.
    // Exercise the checklist on those declared fields without expanding Save.
    const sharedFields = contentTypeDefs["page"].sharedFields as Record<string, Primitive>
    sharedFields.sampleGallery = richText({ profile: "full" })
    try {
      for (const locale of ["en", "fr"]) {
        const candidate = {
          ...page,
          sampleGallery: photo,
          content: { [locale]: { title: "Gallery", blocks: [list] } },
        }
        for (const intent of ["readiness", "prepare"] as const) {
          const state = await f.t.run((ctx) => buildPrePublishChecklistWithReferences(
            ctx, candidate as typeof page, { defaultLocale: locale, enabledLocales: [locale] }, intent,
          ))
          // The grey box warns (never blocks), in every declared rich-text place.
          expect(state.blockers.filter((item) => item.params?.variant === "image")).toEqual([])
          expect(state.warnings.filter((item) => item.code === "placeholder_image")).toEqual([
            expect.objectContaining({
              code: "placeholder_image", severity: "warning", field: "sampleGallery",
              params: { variant: "image", contentType: "page", fieldName: "sampleGallery" },
            }),
            expect.objectContaining({
              code: "placeholder_image", severity: "warning", field: `content.${locale}.blocks.fixture-cards.items[1].body`,
              params: { variant: "image", blockType: faq.type, blockId: faq.id, fieldName: "[1].body" },
            }),
          ])
        }
      }
    } finally {
      delete sharedFields.sampleGallery
    }
  })

  // The editor's readiness recomputes these items from unsaved blocks
  // (blockChecklistItems); they must be the server's items, key for key.
  test.each(["en", "fr"])("the editor's block-gap items equal the server checklist's in %s", async (locale) => {
    const f = await fixture(offer())
    const stored = (await f.t.run((ctx) => ctx.db.get("pages", f.pageId)))!
    const block = offer()
    block.primary.text = emptyText
    block.primary.image = placeholderImage
    block.items = [{ ...block.items[0]!, label: "" }, block.items[1]!]
    const page = { ...stored, content: { [locale]: { title: "Gate", blocks: [fixtureAsBlock(block)] } } } as typeof stored
    const state = await f.t.run((ctx) => buildPrePublishChecklistWithReferences(
      ctx, page, { defaultLocale: locale, enabledLocales: [locale] }, "edit",
    ))
    const gapCodes = new Set(["missing_required_block_field", "placeholder_image"])
    // The editor never shows the server's English fallback message for these
    // known codes, so it leaves it empty; everything else matches.
    const shown = (items: PrePublishChecklistItem[]) => items.map((item) => ({ ...item, message: "" }))
    const client = blockChecklistItems(fixtureAsBlock(block), locale)
    expect(client.length).toBe(3)
    expect(shown(state.blockers.filter((item) => gapCodes.has(item.code))))
      .toEqual(client.filter((item) => item.severity === "blocker"))
    expect(shown(state.warnings.filter((item) => gapCodes.has(item.code))))
      .toEqual(client.filter((item) => item.severity === "warning"))
  })

  // No active content type declares a required image field, and the stored
  // draft validators are fixed when the schema loads. So this declares one on
  // the Page descriptor for the test (as above) and runs the checklist
  // the Publish gate of both draft writers runs ("readiness" and "prepare").
  test("a grey box in a required content-type image warns and passes the Publish gate; a missing one blocks (EN)", async () => {
    const f = await fixture(offer())
    const stored = (await f.t.run((ctx) => ctx.db.get("pages", f.pageId)))!
    // A complete page apart from the field under test.
    const heading = JSON.stringify(buildPMDocForContract("Publish gate", { contract: "title" }))
    const page = { ...stored, content: { en: {
      title: "Publish gate", heading, metaDescription: "A complete English page.", blocks: [fixtureAsBlock(offer())],
    } } } as typeof stored
    const sharedFields = contentTypeDefs["page"].sharedFields as Record<string, Primitive>
    sharedFields.sampleCover = image()
    try {
      for (const intent of ["readiness", "prepare"] as const) {
        const check = (sampleCover: unknown) => {
          const candidate = { ...page, sampleCover }
          return f.t.run((ctx) => buildPrePublishChecklistWithReferences(
            ctx, candidate as typeof page, { defaultLocale: "en", enabledLocales: ["en"] }, intent,
          ))
        }
        for (const greyBox of [placeholderImage, {}]) {
          const state = await check(greyBox)
          expect(state.blockers).toEqual([])
          expect(state.canPublish).toBe(true)
          expect(state.warnings).toContainEqual(expect.objectContaining({
            code: "placeholder_image", severity: "warning", field: "sampleCover",
            params: { contentType: "page", fieldName: "sampleCover" },
          }))
        }
        for (const missing of [undefined, null]) {
          const state = await check(missing)
          expect(state.blockers).toContainEqual(expect.objectContaining({
            code: "missing_required_field", severity: "blocker", field: "sampleCover",
            params: { contentType: "page", fieldName: "sampleCover" },
          }))
          expect(state.warnings.filter((item) => item.code === "placeholder_image")).toEqual([])
        }
      }
    } finally {
      delete sharedFields.sampleCover
    }
  })

  test("JSON-looking plain text does not become a publish reference", async () => {
    const block = offer()
    block.primary.linkLabel = ` ${richTextLink("bookkeeping-only")}`
    const f = await fixture(block)
    const result = await publish(f, f.pageId)
    await expectSelectedSnapshot(f, f.pageId, "en", result.snapshotId)
  })

  test.each(["name", "address"] as const)(
    "an empty %s refuses both draft writers in EN and FR without writes",
    async (field) => {
      const block = offer()
      const title = field === "name" ? "" : undefined
      const omitAddress = (f: Site, pageId: Id<"pages">, locale: string) =>
        f.t.run(async (ctx) => {
          // Save already refuses a blank slug. Simulate a persisted invalid draft.
          const row = await ctx.db.query("pageLocaleDrafts")
            .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale))
            .unique()
          await ctx.db.patch("pageLocaleDrafts", row!._id, { slug: "" })
        })
      // An empty address now refuses with the shared code, like the name.
      const assertRefused = (f: Site, attempt: () => Promise<unknown>, locale: string) =>
        refusesWithoutWrites(f.t, attempt, locale, [field === "name"
          ? { code: "missing_default_locale_title", params: { contentType: "page" }, field: "content.title" }
          : { code: "missing_address", field: "content.slug" }])

      for (const locale of ["en", "fr"]) {
        const f = await fixture(block, { fr: block })
        const saved = await saveBlock(f, f.pageId, block, 1, locale, title)
        if (field === "address") await omitAddress(f, f.pageId, locale)
        await assertRefused(f, () => publish(f, f.pageId, {
          locale, expectedDraftGeneration: saved.draftGeneration,
        }), locale)
        const repaired = await saveBlock(f, f.pageId, block, saved.draftGeneration!, locale)
        const published = await publish(f, f.pageId, {
          locale, expectedDraftGeneration: repaired.draftGeneration,
        })
        await expectSelectedSnapshot(f, f.pageId, locale, published.snapshotId)

        const sourceLocale = locale === "en" ? "fr" : "en"
        const prepared = await transitionFixture(sourceLocale)
        const transitionId = await startTransition(prepared, "replace_content", sourceLocale)
        const { save, prepare, draftGeneration } = await prepareDraft(prepared, transitionId, locale)
        const invalidTarget = await save(block, draftGeneration, title)
        if (field === "address") await omitAddress(prepared, prepared.pageId, locale)
        await assertRefused(prepared, await prepare(invalidTarget.generation), locale)
        const repairedTarget = await save(block, invalidTarget.generation)
        const selected = await (await prepare(repairedTarget.generation))()
        await expectSelectedSnapshot(prepared, prepared.pageId, locale, selected.snapshotId!)
      }
    }
  )


  test("the checklist lists missing_address for a routable, non-Home page and never for Home", async () => {
    const block = offer()
    const f = await fixture(block)
    const saved = await saveBlock(f, f.pageId, block, 1)
    const setAddress = (pageId: Id<"pages">, slug: string) => f.t.run(async (ctx) => {
      const row = await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en"))
        .unique()
      await ctx.db.patch("pageLocaleDrafts", row!._id, { slug })
      return row!.generation
    })
    const blankAddress = (pageId: Id<"pages">) => setAddress(pageId, "")
    await blankAddress(f.pageId)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([
      expect.objectContaining({ code: "missing_address", severity: "blocker", field: "content.slug", locales: ["en"] }),
    ])
    expect(saved.draftGeneration).toBeDefined()
    await setAddress(f.pageId, "gate")

    const homePageId = (await f.t.run((ctx) => ctx.db.query("siteSettings").unique()))!.homePageId!
    const homeGeneration = await blankAddress(homePageId)
    const home = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: homePageId, locale: "en" })
    expect(home.blockers.filter((item) => item.code === "missing_address")).toEqual([])
    // Home with an empty address still publishes, on the real mutation.
    const result = await publish(f, homePageId, { expectedDraftGeneration: homeGeneration })
    await expectSelectedSnapshot(f, homePageId, "en", result.snapshotId)
  })
  test("ordinary republish checks the frozen draft base when there is no working draft", async () => {
    const f = await transitionFixture()
    await leaveOldTextEmpty(f)
    const draft = await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en"))
      .unique())
    expect(draft).toBeNull()
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, {
      expectedPublicGeneration: 1, expectedReleaseGeneration: 1,
    }), "en", [{
      code: "missing_required_block_field",
      field: "content.en.blocks.fixture-offer.primary.text",
      params: { blockType: FIXTURE_OFFER_TYPE, blockId: f.block.id, fieldName: "text" },
    }])
  })

  test("2026-12-14: the frozen correction arm cannot select incomplete historical content", async () => {
    const f = await transitionFixture()
    await leaveOldTextEmpty(f)
    const { blockers } = await f.owner.query(api.cms.pages.getPrePublishChecklist, {
      pageId: f.pageId, locale: "en",
    })
    expect(blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field", params: { blockType: FIXTURE_OFFER_TYPE, blockId: f.block.id, fieldName: "text" },
    })])
    await startTransition(f, "correct_label")
    const target = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "fr"))
      .unique())
    expect(target?.hasCurrentSnapshot ?? false).toBe(false)
    expect(await f.t.run((ctx) => ctx.db.get("pagePublishedSnapshots", f.source.snapshotId))).not.toBeNull()
  })

  test("an FR-only required-field blocker does not refuse an EN publish or change FR state", async () => {
    const fr = offer()
    fr.primary.text = emptyText
    const f = await fixture(offer(), { fr })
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

  test("an SEO warning alone never refuses an EN publish", async () => {
    const f = await fixture(offer(), { description: "" })
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale: "en" })
    expect(checklist.blockers).toEqual([])
    expect(checklist.warnings).toEqual([expect.objectContaining({ code: "missing_seo_description" })])
    await expect(publish(f, f.pageId)).resolves.toMatchObject({ locale: "en", publicGeneration: 1 })
  })

  test("a fully filled EN page publishes and selects its new snapshot", async () => {
    const f = await fixture(offer())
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

  test("add-language leaves the empty FR Home a draft, and the owner can publish it", async () => {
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
    const { homePageId, publicLocales } = await f.t.query(api.cms.settings.getSiteConfig, {})
    expect(publicLocales).toEqual(["en"])
    await publish(f, homePageId!, { locale: "fr" })
    await selectedHome(f, "fr")
    await selectedHome(f, "en")
  })
})

test.each((["en", "fr"] as const).flatMap(locale => (["external", "media"] as const).map(type => ({ locale, type }))))(
  "review2 case 2: Publish refuses $type without a renderable destination in $locale and preserves publication",
  async ({ locale, type }) => {
    const block = offer()
    const f = await fixture(block, { fr: offer() })
    const mediaId = await f.t.run(async ctx => {
      const storageId = await ctx.storage.store(new Blob(["file"], { type: "application/pdf" }))
      return ctx.db.insert("media", { filename: "file.pdf", storageId, url: "https://owner.test/file.pdf", size: 4, mimeType: "application/pdf", uploadedAt: Date.now() })
    })
    block.primary.link = type === "external" ? { type, url: "#" } : { type, mediaId }
    const saved = await saveBlock(f, f.pageId, block, 1, locale)
    const checklist = await f.owner.query(api.cms.pages.getPrePublishChecklist, { pageId: f.pageId, locale })
    expect(checklist.blockers).toContainEqual(expect.objectContaining({ code: "missing_required_block_field", field: `content.${locale}.blocks.fixture-offer.primary.link` }))
    await refusesWithoutWrites(f.t, () => publish(f, f.pageId, { locale, expectedDraftGeneration: saved.draftGeneration }), locale,
      checklist.blockers.map(({ code, params, field }) => ({ code, params, field })))
    block.primary.link = { type: "external", url: "https://owner.test/careers" }
    const repaired = await saveBlock(f, f.pageId, block, saved.draftGeneration!, locale)
    const published = await publish(f, f.pageId, { locale, expectedDraftGeneration: repaired.draftGeneration })
    await expectSelectedSnapshot(f, f.pageId, locale, published.snapshotId)
  }
)
