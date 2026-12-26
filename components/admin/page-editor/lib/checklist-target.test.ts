import { vi } from "vitest"
import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { createTranslator } from "next-intl"
import { describe, expect, it } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import {
  captureSavedChecklistField,
  resolveChecklistTarget,
  savedChecklistFieldMatches,
} from "./checklist-target"
import { blockDefs, installedBlockDefs } from "@/convex/lib/blocks"
import { group, list, text, type Primitive } from "@/convex/lib/blocks/primitives"
import { button } from "@/convex/lib/blocks/fields"
import { blockProfile, createInstalledSampleBlock } from "@/test-utils/block-profile"
import { translateChecklistItem, checklistItemKey } from "./checklist"
import type { PrePublishChecklistItem } from "./types"
import { hasChecklistBlockField, isChecklistHeading } from "./readiness"

const blocker: PrePublishChecklistItem = {
  code: "missing_required_block_field", severity: "blocker", message: "RAW hero image",
  params: { blockType: bannerType, blockId: "hero-2", fieldName: "image", variant: "image" },
  field: "content.fr.blocks.screen-banner.primary.image", locales: ["fr"],
}
describe.each([
  ["en", en, "Banner › Image"],
  ["fr", fr, "Bandeau › Image"],
] as const)("blocker targets in %s", (locale, messages, label) => {
  it("uses descriptor metadata and keeps locale/occurrence identity separate", () => {
    const metadata = createTranslator({ locale, messages: messages.metadata })
    const target = resolveChecklistTarget(blocker, metadata, locale, "en", "Field")
    expect(target).toEqual({ locale: "fr", blockId: "hero-2", fieldPath: "primary.image", label, fieldLabel: label })
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const message = translateChecklistItem(blocker, t, { block: () => target.fieldLabel })
    expect(message).toBe(locale === "fr" ? `${label} : ajoutez une image.` : `${label}: add an image.`)
    expect(message).not.toContain(bannerType)
    expect(message).not.toContain("primary.image")
  })

})
it("two occurrences of the same block and field have distinct checklist keys", () => {
  expect(checklistItemKey(blocker)).not.toBe(checklistItemKey({ ...blocker, params: { ...blocker.params, blockId: "hero-1" } }))
})
it("does not invent a focus address for a legacy blocker without an occurrence id", () => {
  const metadata = createTranslator({ locale: "en", messages: en.metadata })
  expect(resolveChecklistTarget({ ...blocker, params: { blockType: bannerType } }, metadata, "en", "en", "Field").blockId).toBeUndefined()
})

it("normalizes indexed server addresses for the existing form-focus path", () => {
  const metadata = createTranslator({ locale: "en", messages: en.metadata })
  const target = resolveChecklistTarget({ ...blocker, field: "content.fr.blocks.screen-banner.items.[0].label" }, metadata, "en", "en", "Field")
  expect(target.fieldPath).toBe("items.0.label")
  expect(target.label).toBe("Banner › Button 1 › Label")
})

// A2 walk 3, fix 2: two Hero buttons with sample links read as two warnings
// that name their button, not two identical "Banner › Link" lines.
describe.each([
  ["en", en, ["Banner › Button 1 › Link", "Banner › Button 2 › Link"], "Eyebrow Link", "Banner › Button 2 › Link still links to a sample address (such as example.com). Replace it with your own link."],
  ["fr", fr, ["Bandeau › Bouton 1 › Lien", "Bandeau › Bouton 2 › Lien"], "Lien du surtitre", "Bandeau › Bouton 2 › Lien\u202f: un lien pointe encore vers une adresse d’exemple (comme example.com). Remplacez-le par votre propre lien."],
] as const)("sample-link warnings in %s", (locale, messages, names, eyebrow, second) => {
  it("name each button's link; the eyebrow link keeps its name", blockProfile([]), () => {
    const metadata = createTranslator({ locale, messages: messages.metadata })
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const warning = (row: number): PrePublishChecklistItem => ({
      code: "sample_link", severity: "warning", message: "RAW", locales: ["en"],
      params: { blockType: bannerType, blockId: "hero-1", fieldName: `[${row}].link` },
      field: `content.en.blocks.screen-banner.items[${row}].link`,
    })
    const targets = [0, 1].map((row) => resolveChecklistTarget(warning(row), metadata, locale, "en", "Field"))
    expect(targets.map((target) => target.fieldLabel)).toEqual(names)
    expect(targets.map((target) => target.fieldPath)).toEqual(["items.0.link", "items.1.link"])
    expect(translateChecklistItem(warning(1), t, { block: () => targets[1]!.fieldLabel })).toBe(second)
    const block = locale === "fr" ? "Bandeau" : "Banner"
    expect(resolveChecklistTarget({ ...warning(0), params: { blockType: bannerType, blockId: "hero-1", fieldName: "eyebrowLink" }, field: "content.en.blocks.screen-banner.primary.eyebrowLink" }, metadata, locale, "en", "Field").fieldLabel)
      .toBe(`${block} › ${eyebrow}`)
  })
  // Other repeated items keep the field's own label with its row number.
  it("names a row of another repeated item by its field and number", blockProfile([]), () => {
    const original = blockDefs[articleType]
    Reflect.set(blockDefs, articleType, { ...original, items: list(group({ label: text() })), fieldLabels: { ...original.fieldLabels, "items[].label": { en: "Label", fr: "Libellé" } } })
    try {
      const metadata = createTranslator({ locale, messages: messages.metadata })
      expect(resolveChecklistTarget({ code: "sample_link", severity: "warning", message: "RAW", locales: ["en"], params: { blockType: articleType, blockId: "rich-text-1", fieldName: "[1].label" }, field: "content.en.blocks.screen-article.items[1].label" }, metadata, locale, "en", "Field").fieldLabel)
        .toBe(locale === "fr" ? "Article › Libellé 2" : "Article › Label 2")
    } finally {
      Reflect.set(blockDefs, articleType, original)
    }
  })
})

// A2 walk 3, fix 6: French puts a narrow no-break space (U+202F) before a colon.
it("A2's French notices put a narrow no-break space before the colon", () => {
  for (const text of [
    fr.editor.prePublish.items.sampleLink,
    fr.editor.prePublish.items.sampleLinkResolved,
  ]) {
    expect(text).toContain("\u202f:")
    expect(text).not.toMatch(/[ \u00a0]:/)
  }
})

// The shared `button` field object sits in both blocks; each label comes from
// the block that owns the occurrence, not from whichever block registered first.
it("two blocks sharing the button field each name their own field", blockProfile([]), () => {
  const original = blockDefs[articleType]
  Reflect.set(blockDefs, articleType, {
    ...original,
    items: blockDefs[bannerType].items,
    fieldLabels: {
      ...original.fieldLabels,
      items: { en: "Actions", fr: "Actions" },
      "items[].label": { en: "Action", fr: "Action du bouton" },
    },
  })
  try {
    for (const [locale, messages, hero, richText] of [
      ["en", en, "Banner › Button 1 › Label", "Article › Button 1 › Action"],
      ["fr", fr, "Bandeau › Bouton 1 › Libellé", "Article › Bouton 1 › Action du bouton"],
    ] as const) {
      const metadata = createTranslator({ locale, messages: messages.metadata })
      const label = (type: string) => resolveChecklistTarget({
        ...blocker,
        params: { blockType: type, blockId: `${type}-1`, fieldName: "[0].label" },
        field: `content.fr.blocks.${type}.items[0].label`,
      }, metadata, locale, "en", "Field").fieldLabel
      expect(label(bannerType)).toBe(hero)
      expect(label(articleType)).toBe(richText)
    }
  } finally {
    Reflect.set(blockDefs, articleType, original)
  }
})

// One block can use the shared `button` at two paths; the second row, both
// address spellings and a French admin over English content all resolve.
it("one block names the same field object differently at two paths and on any row", blockProfile([]), () => {
  const original = blockDefs[articleType]
  Reflect.set(blockDefs, articleType, {
    ...original,
    primary: group({ ...(original.primary.config.fields as Record<string, Primitive>), cta: button }),
    items: list(button),
    fieldLabels: {
      ...original.fieldLabels,
      "primary.cta": { en: "Main action", fr: "Action principale" },
      "primary.cta.label": { en: "Main action text", fr: "Texte de l’action principale" },
      items: { en: "Actions", fr: "Actions" },
      "items[].label": { en: "Action text", fr: "Texte de l’action" },
    },
  })
  try {
    const metadata = createTranslator({ locale: "fr", messages: fr.metadata })
    const label = (field: string) => resolveChecklistTarget({
      ...blocker,
      params: { blockType: articleType, blockId: "rich-text-1", fieldName: "label" },
      field: `content.en.blocks.screen-article.${field}`,
      locales: ["en"],
    }, metadata, "fr", "en", "Champ")
    expect(label("primary.cta.label")).toMatchObject({ locale: "en", fieldLabel: "Article › Texte de l’action principale" })
    expect(label("items[1].label")).toMatchObject({ fieldPath: "items.1.label", fieldLabel: "Article › Bouton 2 › Texte de l’action" })
    expect(label("items.[1].label").fieldLabel).toBe("Article › Bouton 2 › Texte de l’action")
  } finally {
    Reflect.set(blockDefs, articleType, original)
  }
})

it("matches the saved nested primary path and refuses a different or ambiguous row", blockProfile([]), () => {
  const type = bannerType
  const original = blockDefs[type]
  const installed = installedBlockDefs[type]
  const sample = createInstalledSampleBlock(type)
  const cards = list(group({ details: list(group({ copy: text() })) }))
  const definition = { ...original, primary: group({ ...original.primary.config.fields, cards }) }
  Reflect.set(blockDefs, type, definition)
  Reflect.set(installedBlockDefs, type, definition)
  try {
    const parent = (rows: unknown[]) => ({ itemId: "parent", details: rows })
    const a = { copy: "A" }, b = { copy: "" }, c = { copy: "C" }
    const withRows = (rows: unknown[]) => ({ ...sample, primary: { ...sample.primary, cards: [parent(rows)] } })
    const saved = withRows([a, b, c])
    const field = { blockId: saved.id, fieldPath: "primary.cards.0.details.1.copy" }
    const binding = captureSavedChecklistField([saved], field, type)
    expect(binding).not.toBeNull()
    if (!binding) throw new Error("Expected a saved nested binding")
    expect(savedChecklistFieldMatches(binding, [saved], false)).toBe(true)
    expect(savedChecklistFieldMatches(binding, [saved], true)).toBe(false)
    expect(savedChecklistFieldMatches(binding, [withRows([b, c])], false)).toBe(false)
    expect(savedChecklistFieldMatches(binding, [withRows([c, a, b])], false)).toBe(false)
    expect(savedChecklistFieldMatches(binding, [withRows([b, b, c])], false)).toBe(false)
    expect(savedChecklistFieldMatches(binding, [saved, saved], false)).toBe(false)
    expect(captureSavedChecklistField([withRows([b, b, c])], field, type)).toBeNull()

    const durable = withRows([a, { ...b, itemId: "b" }, c])
    const durableBinding = captureSavedChecklistField([durable], field, type)
    if (!durableBinding) throw new Error("Expected a durable saved binding")
    expect(savedChecklistFieldMatches(durableBinding, [durable], true)).toBe(true)
    expect(savedChecklistFieldMatches(durableBinding, [withRows([{ ...a, itemId: "b" }, { ...b, itemId: "b" }, c])], true)).toBe(false)
  } finally {
    Reflect.set(blockDefs, type, original)
    Reflect.set(installedBlockDefs, type, installed)
  }
})

// Current refusals preserve the saved field address. Legacy payloads can omit it;
// preserve the existing report fallback for those payloads.
describe.each([["en", en], ["fr", fr]] as const)("merged server blocker coverage in %s", (locale, messages) => {
  it("resolves every server variant to an address or the existing Heading/report fallback", blockProfile([]), () => {
    const metadata = createTranslator({ locale, messages: messages.metadata })
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const cases: Array<{ item: PrePublishChecklistItem; destination: "field" | "heading" | "report" }> = [
      { item: { ...blocker, params: { ...blocker.params, variant: undefined } }, destination: "field" },
      { item: blocker, destination: "field" },
      { item: { ...blocker, params: { ...blocker.params, variant: "relation" } }, destination: "field" },
      { item: { ...blocker, params: { variant: "image", blockType: articleType, blockId: "body-1", fieldName: "body" }, field: "content.fr.blocks.screen-article.primary.body" }, destination: "field" },
      // Legacy server refusal envelope omits field; keep the report fallback.
      { item: { ...blocker, field: undefined }, destination: "report" },
      ...["missing_heading", "missing_default_locale_title"].map((code) => ({ item: { code, severity: "blocker" as const, message: "RAW" }, destination: "heading" as const })),
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { contentType: "page", fieldName: "name" } }, destination: "report" },
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { variant: "body" }, field: "body" }, destination: "report" },
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { variant: "image", contentType: "page", fieldName: "heading" } }, destination: "report" },
      ...[undefined, "missing_link_target", "disallowed_type"].map((variant) => ({ item: { code: "broken_internal_link", severity: "blocker" as const, message: "RAW", params: variant ? { variant: variant as "missing_link_target" | "disallowed_type" } : undefined }, destination: "report" as const })),
      ...[false, true].flatMap((localeSpecific) => [undefined, "page"].map((contentType) => ({ item: { code: "archived_relation_target", severity: "blocker" as const, message: "RAW", params: { localeSpecific, contentType, targetTitle: "Destination" } }, destination: "report" as const }))),
      { item: { ...blocker, code: "broken_internal_link", params: { ...blocker.params, variant: "missing_link_target" } }, destination: "field" },
    ]
    for (const { item, destination } of cases) {
      const target = resolveChecklistTarget(item, metadata, locale, locale, "Field.")
      const actualDestination = isChecklistHeading(item) ? "heading"
        : hasChecklistBlockField(item) && target.blockId && target.fieldPath ? "field" : "report"
      expect(actualDestination, item.code + ":" + (item.params?.variant ?? "default")).toBe(destination)
      expect(target.label).toBeTruthy()
      const reason = translateChecklistItem(item, t, { block: () => target.fieldLabel })
      expect(reason).toBeTruthy()
      expect(reason).not.toContain("RAW")
    }
  })
})
