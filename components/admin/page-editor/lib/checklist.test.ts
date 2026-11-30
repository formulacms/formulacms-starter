import { INSTALLED_BLOCK_TYPES, readBlockDefinition } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { withCurrentOpenerPlacement } from "./checklist"
import { ConvexError } from "convex/values"
import { describe, it, expect } from "vitest"
import {
  checklistItemKey,
  checklistItemsKey,
  publishChecklistCountLabel,
  publishBlockerMessage,
  translateChecklistItem,
} from "./checklist"
import { createTranslator } from "next-intl"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { PrePublishChecklistItem } from "./types"

function item(
  partial: Partial<PrePublishChecklistItem> & { code: string }
): PrePublishChecklistItem {
  return { severity: "warning", message: "", ...partial }
}

describe("checklistItemKey", () => {
  it("combines code with the joined locales", () => {
    expect(checklistItemKey(item({ code: "A", locales: ["en", "fr"] }))).toBe(
      "A:en,fr"
    )
  })

  it("uses an empty locale segment when locales are absent", () => {
    expect(checklistItemKey(item({ code: "A" }))).toBe("A:")
  })
})

describe("checklistItemsKey", () => {
  it("is order-independent (keys are sorted before joining)", () => {
    const a = [item({ code: "B" }), item({ code: "A" })]
    const b = [item({ code: "A" }), item({ code: "B" })]
    expect(checklistItemsKey(a)).toBe(checklistItemsKey(b))
    expect(checklistItemsKey(a)).toBe("A:|B:")
  })
})

describe("publishChecklistCountLabel", () => {
  it("prioritises blockers over warnings", () => {
    expect(publishChecklistCountLabel(2, 3)).toBe("2 blockers")
    expect(publishChecklistCountLabel(1, 0)).toBe("1 blocker")
  })

  it("shows warnings when there are no blockers", () => {
    expect(publishChecklistCountLabel(0, 1)).toBe("1 warning")
    expect(publishChecklistCountLabel(0, 4)).toBe("4 warnings")
  })

  it("reports Ready when clean", () => {
    expect(publishChecklistCountLabel(0, 0)).toBe("Ready")
  })
})

const knownCodes = [
  "missing_default_locale_title",
  "missing_default_locale_content",
  "missing_heading",
  "opener_not_first",
  "missing_seo_description",
  "missing_enabled_locale_translation",
  "missing_required_block_field",
  "missing_required_field",
  "missing_image_alt_text",
  "broken_internal_link",
  "archived_relation_target",
] as const

describe.each([
  ["en", en],
  ["fr", fr],
] as const)("checklist code translation in %s", (locale, messages) => {
  const t = createTranslator({
    locale,
    messages: messages.editor.prePublish.items,
  })
  it.each(knownCodes)(
    "translates legacy %s without rendering the stored English message",
    (code) => {
      const text = translateChecklistItem(
        item({ code, message: "STORED ENGLISH", locales: ["en"] }),
        t
      )
      expect(text).not.toContain("STORED ENGLISH")
      expect(text).not.toMatch(/\{\w+\}/)
      expect(text.length).toBeGreaterThan(10)
    }
  )
  it("uses the compatibility message only for an unknown code", () => {
    expect(
      translateChecklistItem(
        item({ code: "future_code", message: "Future compatibility message" }),
        t
      )
    ).toBe("Future compatibility message")
  })
  it("shows the same named image field in readiness and Publish refusal", () => {
    const blocker = {
      code: "missing_required_block_field",
      params: { variant: "image", blockId: "studio-gallery", blockType: "rich-text-body", fieldName: "body" },
    } as const
    const message = (checklistItem: PrePublishChecklistItem) =>
      translateChecklistItem(checklistItem, t)
    const readiness = message(item({ ...blocker, severity: "blocker", locales: [locale] }))
    const failure = new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers: [blocker] })
    expect(publishBlockerMessage(failure, message)).toBe(readiness)
    expect(readiness).toBe(locale === "fr"
      ? "FR rich-text-body : une image obligatoire est manquante dans Body."
      : "EN rich-text-body is missing a required image in Body.")
  })
  it("keeps distinct required image, related page, and body messages", () => {
    const base = {
      code: "missing_required_block_field",
      locales: ["fr"],
      field: "content.fr.blocks.hero.title",
      message: "ENGLISH",
    }
    const image = translateChecklistItem(
      item({ ...base, params: { variant: "image", blockType: "hero" } }),
      t
    )
    const relation = translateChecklistItem(
      item({ ...base, params: { variant: "relation", blockType: "hero" } }),
      t
    )
    const body = translateChecklistItem(
      item({ code: "missing_required_field", field: "body", locales: ["fr"] }),
      t
    )
    expect(image).toBe(
      locale === "fr"
        ? "FR hero : une image obligatoire est manquante."
        : "FR hero is missing a required image."
    )
    expect(relation).toBe(
      locale === "fr"
        ? "FR hero : une page liée obligatoire est manquante."
        : "FR hero is missing a required related page."
    )
    expect(body).toBe(t("missingBody", { locale: "FR" }))
  })
  it("renders link and reference variants with localized contextual labels and editorial titles", () => {
    const labels = {
      contentType: () => (locale === "fr" ? "Article" : "Post"),
      field: () => (locale === "fr" ? "Nom" : "Name"),
    }
    expect(
      translateChecklistItem(
        item({
          code: "missing_required_field",
          params: { contentType: "post", fieldName: "name" },
        }),
        t,
        labels
      )
    ).toBe(
      locale === "fr"
        ? "Article : le champ obligatoire Nom est vide."
        : "Post is missing required Name."
    )
    const wrongType = translateChecklistItem(
      item({
        code: "broken_internal_link",
        params: {
          variant: "disallowed_type",
          contentType: "post",
          targetTitle: "Équipe",
        },
      }),
      t,
      labels
    )
    expect(wrongType).toBe(
      t("disallowedTarget", {
        contentType: labels.contentType(),
        title: "Équipe",
      })
    )
    const missingLink = translateChecklistItem(
      item({
        code: "broken_internal_link",
        params: { variant: "missing_link_target", blockType: "hero" },
        locales: ["fr"],
      }),
      t
    )
    expect(missingLink).toBe(
      t("missingLinkTarget", { scope: "FR ", blockType: "hero" })
    )
    for (const contentType of [undefined, "post"]) {
      for (const localeSpecific of [false, true]) {
        const text = translateChecklistItem(
          item({
            code: "archived_relation_target",
            params: { contentType, targetTitle: "Équipe", localeSpecific },
            locales: ["en", "fr"],
          }),
          t,
          labels
        )
        const key = contentType
          ? localeSpecific
            ? "unpublishedDescriptorTargetLocales"
            : "unpublishedDescriptorTarget"
          : localeSpecific
            ? "unpublishedTargetLocales"
            : "unpublishedTarget"
        expect(text).toBe(
          t(key, {
            title: "Équipe",
            locale: "EN, FR",
            contentType: labels.contentType(),
          })
        )
      }
    }
  })
})

const openerType = INSTALLED_BLOCK_TYPES.find((type) => readBlockDefinition(type)?.opensPage)
it.runIf(Boolean(openerType)).each(["en", "fr"])("mirrors unsaved opener placement in %s", (locale) => {
  const hero = createSampleBlock(openerType!),
    section = createSampleBlock("rich-text-body")
  const base = { canPublish: true, blockers: [], warnings: [] }
  const warned = withCurrentOpenerPlacement(base, [section, hero], locale)
  expect(warned.canPublish).toBe(true)
  expect(warned.warnings).toEqual([
    expect.objectContaining({ code: "opener_not_first", severity: "warning", locales: [locale] }),
  ])
  const messages = locale === "fr" ? fr : en
  expect(translateChecklistItem(warned.warnings[0]!, createTranslator({
    locale,
    messages: messages.editor.prePublish.items,
  }))).toBe(locale === "fr"
    ? "La section d’ouverture n’est pas en première position."
    : "The opening section is out of order.")
  expect(
    withCurrentOpenerPlacement(warned, [hero, section], locale).warnings
  ).toEqual([])
  expect(
    withCurrentOpenerPlacement(
      base,
      [{ ...section, enabled: false }, hero],
      locale
    ).canPublish
  ).toBe(true)
})

// Current dictionary strings remain intact; image/link-pair routing precedes
// the generic resolved-field branch for both editor and Page creator.
describe.each([["en", en], ["fr", fr]] as const)("P5 shared variant wording %s", (locale, messages) => {
  const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
  const block = locale === "fr" ? "Bannière" : "Hero"
  const labels = { block: () => "Resolved field", blockType: () => block }
  const missing = (variant?: "image" | "relation" | "link_pair") => item({ code: "missing_required_block_field", severity: "blocker", locales: ["en"], params: { blockType: "example-block", blockId: "block-1", fieldName: "description", ...(variant ? { variant } : {}) } })
  it("retains the current image, relation and resolved-field strings", () => {
    expect(messages.editor.prePublish.items.missingBlockImage).toBe(locale === "en" ? "{scope}{blockType} is missing a required image." : "{scope}{blockType} : une image obligatoire est manquante.")
    expect(messages.editor.prePublish.items.missingBlockRelation).toBe(locale === "en" ? "{scope}{blockType} is missing a required related page." : "{scope}{blockType} : une page liée obligatoire est manquante.")
    expect(messages.editor.prePublish.items.missingResolvedBlockField).toBe(locale === "en" ? "{label} is required." : "{label} : ce champ est obligatoire.")
    // One image wording (#245, merge step M4): it names the field, and a resolved label asks to replace the placeholder.
    expect(translateChecklistItem(missing("image"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero is missing a required image in Description." : "EN Bannière : une image obligatoire est manquante dans Description.")
    expect(translateChecklistItem(missing("image"), t, labels)).toBe(locale === "en" ? "Resolved field: replace the placeholder image." : "Resolved field : remplacez l’image provisoire.")
    expect(translateChecklistItem(missing("relation"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero is missing a required related page." : "EN Bannière : une page liée obligatoire est manquante.")
    expect(translateChecklistItem(missing(), t, labels)).toBe(locale === "en" ? "Resolved field is required." : "Resolved field : ce champ est obligatoire.")
    expect(translateChecklistItem(missing("relation"), t, labels)).toBe(locale === "en" ? "Resolved field is required." : "Resolved field : ce champ est obligatoire.")
    expect(translateChecklistItem(missing(), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero is missing required description." : "EN Bannière : le champ obligatoire description est vide.")
  })
  it("uses the shared link-pair message before the generic resolved field", () => {
    // One scope rule (walk3 note a): a resolved label carries no locale scope; a bare block type keeps it.
    expect(translateChecklistItem(missing("link_pair"), t, labels)).toBe(locale === "en" ? "Resolved field: the button or link needs both a label and a destination." : "Resolved field : le bouton ou le lien doit avoir un libellé et une destination.")
    expect(translateChecklistItem(missing("link_pair"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero: the button or link needs both a label and a destination." : "EN Bannière : le bouton ou le lien doit avoir un libellé et une destination.")
  })
})
