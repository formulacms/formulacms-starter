import { bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { asFixtureCards, fixtureCardsType, fixtureCardsDef } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  const { withScreenBlocks } = await import("@/test-utils/screen-blocks")
  return withScreenBlocks(withFixtureBlocks(await importOriginal()))
})
import { vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { describe, expect, it } from "vitest"
import { AdminI18nProvider } from "@/test-utils/admin-i18n"
import { blockProfile, createInstalledSampleBlock } from "@/test-utils/block-profile"
import { installPublishRelationFixture, publishBlockerParityCases } from "@/test-utils/publish-blocker-parity"
import { blockDefs, type Primitive } from "@/convex/lib/blocks"
import { buildPrePublishChecklistWithReferences } from "@/convex/lib/publishing/checklist"
import type { Doc } from "@/convex/_generated/dataModel"
import type { QueryCtx } from "@/convex/_generated/server"
import { publishBlockerMessage } from "./checklist"
import { usePrePublishReadinessCopy } from "./pre-publish-readiness"
import { captureSavedChecklistField, savedChecklistFieldMatches, useChecklistTarget } from "./checklist-target"
import type { PrePublishChecklistItem } from "./types"

function refusal(item: (typeof publishBlockerParityCases)[number]["item"], field: string | number | undefined = item.field) {
  return new ConvexError({
    code: "PAGE_PUBLISH_BLOCKED", locale: item.locales[0],
    blockers: [{ code: item.code, params: item.params, ...(field === undefined ? {} : { field }) }],
  })
}

describe("server refusal preserves the readiness address", () => {
  installPublishRelationFixture()
  it.each(publishBlockerParityCases)("$locale $kind uses the production readiness label callback", blockProfile([]), ({ locale, item, replacementWording }) => {
    const { result } = renderHook(() => usePrePublishReadinessCopy(), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const readiness = result.current.itemMessage(item)
    expect(readiness).toContain(" › ")
    // One scope rule for every resolved block line, the button pair included (walk3 note a).
    expect(readiness).not.toMatch(/^(EN|FR) /)
    if (replacementWording) expect(readiness).toContain(replacementWording)
    expect(publishBlockerMessage(refusal(item), result.current.itemMessage)).toBe(readiness)
  })

  // A required leaf inside a list row, read from the real server checklist (the
  // refusal's source): the editor and the list name the row with the resolved-field wording.
  it.each(["en", "fr"] as const)("%s an empty required row field agrees between the server refusal and readiness", blockProfile([]), async (locale) => {
    const row = fixtureCardsDef.items.config.item as Primitive
    const emptyValue = (row.config.fields as Record<string, Primitive>).body.default
    const sample = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
    const block = { ...sample, id: "contact-2", items: sample.items.map((item, index) => index === 1 ? { ...item, body: emptyValue } : item) }
    const page = { _id: "pages:parity", pageType: "page", status: "draft", slug: "parity", content: { [locale]: {
      title: "Parity", heading: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Parity"}]}]}', blocks: [block],
    } } } as unknown as Doc<"pages">
    const ctx = { db: { get: async () => null, normalizeId: (_table: string, id: string) => id, query: () => ({ withIndex: () => ({ take: async () => [] }) }) } } as unknown as QueryCtx
    const { blockers } = await buildPrePublishChecklistWithReferences(ctx, page, { defaultLocale: locale, enabledLocales: [locale] })
    expect(blockers).toEqual([expect.objectContaining({
      code: "missing_required_block_field",
      field: `content.${locale}.blocks.fixture-cards.items[1].body`,
      params: { blockType: "fixture-cards", blockId: "contact-2", fieldName: "[1].body" },
    })])
    const item = blockers[0]!
    const { result } = renderHook(() => usePrePublishReadinessCopy(), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const readiness = result.current.itemMessage(item)
    expect(readiness).toContain(" › ")
    expect(readiness).toMatch(locale === "fr" ? / : ce champ est obligatoire\.$/ : / is required\.$/)
    expect(publishBlockerMessage(new ConvexError({
      code: "PAGE_PUBLISH_BLOCKED", locale,
      blockers: [{ code: item.code, params: item.params, field: item.field }],
    }), result.current.itemMessage)).toBe(readiness)
  })

  it.each(["en", "fr"] as const)("%s a link without an address in a row: the server's warning has its words and its field in the editor", blockProfile([]), async (locale) => {
    const sample = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
    const body = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Shop the sale", marks: [{ type: "link", attrs: { href: "" } }] }] }] })
    const block = { ...sample, id: "cards-2", items: sample.items.map((item, index) => index === 1 ? { ...item, body } : item) }
    const page = { _id: "pages:parity", pageType: "page", status: "draft", slug: "parity", content: { [locale]: { title: "Parity", blocks: [block] } } } as unknown as Doc<"pages">
    const ctx = { db: { get: async () => null, normalizeId: (_table: string, id: string) => id, query: () => ({ withIndex: () => ({ take: async () => [] }) }) } } as unknown as QueryCtx
    const { blockers, warnings } = await buildPrePublishChecklistWithReferences(ctx, page, { defaultLocale: locale, enabledLocales: [locale] })
    expect(blockers).toEqual([])
    const item = warnings.find(({ code }) => code === "missing_link_address")!
    const { result } = renderHook(() => ({ copy: usePrePublishReadinessCopy(), target: useChecklistTarget() }), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const target = result.current.target(item)
    expect(target).toMatchObject({ blockId: "cards-2", fieldPath: "items.1.body" })
    expect(target.fieldLabel).toContain(" › ")
    expect(result.current.copy.itemMessage(item)).toBe(`${target.fieldLabel}${locale === "fr" ? " : adresse de lien manquante." : ": missing link address."}`)
  })

  it.each([42, null, {}, ["field"]])("leaves malformed fieldName %j to the caller fallback before production formatting", blockProfile([]), (fieldName) => {
    const { result } = renderHook(() => usePrePublishReadinessCopy(), {
      wrapper: ({ children }) => <AdminI18nProvider>{children}</AdminI18nProvider>,
    })
    const error = new ConvexError({
      code: "PAGE_PUBLISH_BLOCKED", locale: "en",
      blockers: [{ code: "missing_required_field", params: { contentType: "page", fieldName } }],
    })
    expect(publishBlockerMessage(error, result.current.itemMessage)).toBeUndefined()
  })

  it.each([undefined, 42])("keeps the legacy label for absent or nonstring field %s", blockProfile([]), (field) => {
    const { locale, item } = publishBlockerParityCases[0]!
    const { result } = renderHook(() => usePrePublishReadinessCopy(), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const error = field === undefined
      ? new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers: [{ code: item.code, params: item.params }] })
      : refusal(item, field)
    expect(publishBlockerMessage(error, result.current.itemMessage)).toBe(
      result.current.itemMessage({ ...item, field: undefined })
    )
  })

  it("uses the existing saved-field guard for a refusal address and refuses stale or missing fields", blockProfile([]), () => {
    const { item } = publishBlockerParityCases[0]!
    const { result } = renderHook(() => ({ copy: usePrePublishReadinessCopy(), target: useChecklistTarget() }), {
      wrapper: ({ children }) => <AdminI18nProvider>{children}</AdminI18nProvider>,
    })
    const saved = { ...createInstalledSampleBlock(bannerType), id: "hero-2" }
    publishBlockerMessage(refusal(item), (rebuilt) => {
      const target = result.current.target(rebuilt)
      expect(target).toMatchObject({ blockId: saved.id, fieldPath: "primary.description" })
      const field = { blockId: target.blockId!, fieldPath: target.fieldPath! }
      const binding = captureSavedChecklistField([saved], field, rebuilt.params?.blockType)
      expect(binding).not.toBeNull()
      expect(binding && savedChecklistFieldMatches(binding, [saved], false)).toBe(true)
      // goToChecklistItem opens the readiness report when either guard refuses.
      expect(captureSavedChecklistField([], field, rebuilt.params?.blockType)).toBeNull()
      expect(captureSavedChecklistField([saved], { ...field, fieldPath: "primary.missing" }, rebuilt.params?.blockType)).toBeNull()
      return result.current.copy.itemMessage(rebuilt)
    })
  })
})

// fix9: only a field label resolved from the block definition drops the "EN "/"FR "
// prefix. A block-name or fallback label is not proof of resolution.
describe("a block line without a resolved field keeps its locale prefix", () => {
  const parityItem = (locale: "en" | "fr", kind: string): PrePublishChecklistItem =>
    publishBlockerParityCases.find((entry) => entry.locale === locale && entry.kind === kind)!.item
  // Owner 2026-12-06: repair required before Publish, drafts remain saveable.
  const fallbackCases = (["en", "fr"] as const).flatMap((locale) => {
    const text = parityItem(locale, "text")
    const field = (path: string) => `content.${locale}.blocks.${text.params?.blockType}.${path}`
    const fr = locale === "fr"
    return [
      { locale, kind: "button pair without a field", item: { ...parityItem(locale, "repeated-row"), field: undefined },
        expected: fr ? "FR Bandeau : le bouton ou le lien doit avoir un libellé et une destination." : "EN Banner: the button or link needs both a label and a destination." },
      { locale, kind: "type-only image", item: { ...parityItem(locale, "image"), field: undefined },
        expected: fr ? "FR Bandeau : une image obligatoire est manquante dans Image." : "EN Banner is missing a required image in Image." },
      { locale, kind: "type-only plain", item: { ...text, field: undefined },
        expected: fr ? "FR Bandeau — renseignez le champ description avant de publier." : "EN Banner — fill in description before publishing." },
      { locale, kind: "uninstalled type", item: { ...text, field: `content.${locale}.blocks.retired-block.primary.description`, params: { ...text.params, blockType: "retired-block" } },
        expected: fr ? "FR bloc de contenu — renseignez le champ description avant de publier." : "EN content block — fill in description before publishing." },
      { locale, kind: "unresolvable path", item: { ...text, field: field("primary.retired"), params: { ...text.params, fieldName: "retired" } },
        expected: fr ? "FR Bandeau — renseignez le champ retired avant de publier." : "EN Banner — fill in retired before publishing.",
        focus: { blockId: text.params?.blockId, fieldPath: "primary.retired" } },
    ]
  })

  installPublishRelationFixture()
  it.each(fallbackCases)("$locale $kind: refusal, readiness and the header target agree", blockProfile([]), ({ locale, item, expected, focus }) => {
    const { result } = renderHook(() => ({ copy: usePrePublishReadinessCopy(), target: useChecklistTarget() }), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const readiness = result.current.copy.itemMessage(item)
    expect(readiness).toBe(expected)
    const blockers = [{ code: item.code, params: item.params, ...(item.field === undefined ? {} : { field: item.field }) }]
    expect(publishBlockerMessage(new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers }), result.current.copy.itemMessage)).toBe(readiness)
    // The editor header and the list toast pass the readiness message as the fallback label.
    const target = result.current.target(item, locale, readiness)
    expect(target.reason).toBe(readiness)
    expect(target.fieldLabel).toBeUndefined()
    // The focus address never depends on the label.
    if (focus) expect(target).toMatchObject(focus)
  })

  it.each(["en", "fr"] as const)("%s a resolved line whose block left the draft keeps the resolved wording and falls back to the report", blockProfile([]), (locale) => {
    const item = parityItem(locale, "image")
    const { result } = renderHook(() => ({ copy: usePrePublishReadinessCopy(), target: useChecklistTarget() }), {
      wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
    })
    const readiness = result.current.copy.itemMessage(item)
    expect(readiness).toBe(locale === "fr" ? "Bandeau › Image : ajoutez une image." : "Banner › Image: add an image.")
    const target = result.current.target(item, locale, readiness)
    expect(target).toMatchObject({ reason: readiness, fieldLabel: readiness.split(/ ?: /u)[0], blockId: item.params?.blockId, fieldPath: "primary.image" })
    // goToChecklistItem opens the readiness report when the saved draft lacks the block.
    expect(captureSavedChecklistField([], { blockId: target.blockId!, fieldPath: target.fieldPath! }, item.params?.blockType)).toBeNull()
  })
})

import { BLOCK_METADATA as fixtureMetadata } from "@/lib/blocks/builder"
Reflect.set(fixtureMetadata, "fixture-cards", { ...fixtureMetadata[formType], label: "Cards", description: "Test-only cards." })
