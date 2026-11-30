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
import { group, list, text } from "@/convex/lib/blocks/primitives"
import { blockProfile, createInstalledSampleBlock } from "@/test-utils/block-profile"
import { translateChecklistItem, checklistItemKey } from "./checklist"
import type { PrePublishChecklistItem } from "./types"
import { hasChecklistBlockField, isChecklistHeading } from "./readiness"

const blocker: PrePublishChecklistItem = {
  code: "missing_required_block_field", severity: "blocker", message: "RAW hero-with-image image",
  params: { blockType: "hero-with-image", blockId: "hero-2", fieldName: "image", variant: "image" },
  field: "content.fr.blocks.hero-with-image.primary.image", locales: ["fr"],
}
describe.each([
  ["en", en, "Hero with Image › Image"],
  ["fr", fr, "Bannière avec image › Image"],
] as const)("blocker targets in %s", (locale, messages, label) => {
  it("uses descriptor metadata and keeps locale/occurrence identity separate", () => {
    const metadata = createTranslator({ locale, messages: messages.metadata })
    const target = resolveChecklistTarget(blocker, metadata, "en", "Field")
    expect(target).toEqual({ locale: "fr", blockId: "hero-2", fieldPath: "primary.image", label, fieldLabel: label })
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const message = translateChecklistItem(blocker, t, { block: () => target.fieldLabel })
    expect(message).toBe(locale === "fr" ? `${label} : remplacez l’image provisoire.` : `${label}: replace the placeholder image.`)
    expect(message).not.toContain("hero-with-image")
    expect(message).not.toContain("primary.image")
  })

})
it("two occurrences of the same block and field have distinct checklist keys", () => {
  expect(checklistItemKey(blocker)).not.toBe(checklistItemKey({ ...blocker, params: { ...blocker.params, blockId: "hero-1" } }))
})
it("does not invent a focus address for a legacy blocker without an occurrence id", () => {
  const metadata = createTranslator({ locale: "en", messages: en.metadata })
  expect(resolveChecklistTarget({ ...blocker, params: { blockType: "hero-with-image" } }, metadata, "en", "Field").blockId).toBeUndefined()
})

it("normalizes indexed server addresses for the existing form-focus path", () => {
  const metadata = createTranslator({ locale: "en", messages: en.metadata })
  const target = resolveChecklistTarget({ ...blocker, field: "content.fr.blocks.hero-with-image.items.[0].label" }, metadata, "en", "Field")
  expect(target.fieldPath).toBe("items.0.label")
  expect(target.label).toBe("Hero with Image › Label")
})

it("matches the saved nested primary path and refuses a different or ambiguous row", blockProfile(["features-icon-grid"]), () => {
  const type = "features-icon-grid"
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
  it("resolves every server variant to an address or the existing Heading/report fallback", blockProfile(["hero-with-image", "rich-text-body"]), () => {
    const metadata = createTranslator({ locale, messages: messages.metadata })
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const cases: Array<{ item: PrePublishChecklistItem; destination: "field" | "heading" | "report" }> = [
      { item: { ...blocker, params: { ...blocker.params, variant: undefined } }, destination: "field" },
      { item: blocker, destination: "field" },
      { item: { ...blocker, params: { ...blocker.params, variant: "relation" } }, destination: "field" },
      { item: { ...blocker, params: { variant: "image", blockType: "rich-text-body", blockId: "body-1", fieldName: "body" }, field: "content.fr.blocks.rich-text-body.primary.body" }, destination: "field" },
      // Legacy server refusal envelope omits field; keep the report fallback.
      { item: { ...blocker, field: undefined }, destination: "report" },
      ...["missing_heading", "missing_default_locale_title"].map((code) => ({ item: { code, severity: "blocker" as const, message: "RAW" }, destination: "heading" as const })),
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { contentType: "post", fieldName: "name" } }, destination: "report" },
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { variant: "body" }, field: "body" }, destination: "report" },
      { item: { code: "missing_required_field", severity: "blocker", message: "RAW", params: { variant: "image", contentType: "post", fieldName: "heading" } }, destination: "report" },
      ...[undefined, "missing_link_target", "disallowed_type"].map((variant) => ({ item: { code: "broken_internal_link", severity: "blocker" as const, message: "RAW", params: variant ? { variant: variant as "missing_link_target" | "disallowed_type" } : undefined }, destination: "report" as const })),
      ...[false, true].flatMap((localeSpecific) => [undefined, "post"].map((contentType) => ({ item: { code: "archived_relation_target", severity: "blocker" as const, message: "RAW", params: { localeSpecific, contentType, targetTitle: "Destination" } }, destination: "report" as const }))),
      { item: { ...blocker, code: "broken_internal_link", params: { ...blocker.params, variant: "missing_link_target" } }, destination: "field" },
    ]
    for (const { item, destination } of cases) {
      const target = resolveChecklistTarget(item, metadata, locale, "Field.")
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
