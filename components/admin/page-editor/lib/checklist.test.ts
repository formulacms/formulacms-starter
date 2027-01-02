import { readBlockDefinition } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { withCurrentBlockGaps, withCurrentHeading, withCurrentH1Warnings, withMissingPackages } from "./checklist"
import { EMPTY_PM_DOC, PLACEHOLDER_IMAGE_URL } from "@/convex/lib/blocks/primitives"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { blockProfile } from "@/test-utils/block-profile"
import { ConvexError } from "convex/values"
import { describe, it, expect } from "vitest"
import {
  blockGapPath,
  blockChecklistItems,
  blockGapChecklistItem,
  checklistItemKey,
  checklistItemsKey,
  publishChecklistCountLabel,
  publishBlockerMessage,
  translateChecklistItem,
} from "./checklist"
import { createTranslator } from "next-intl"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import project from "@/.formulacms/place.json"
import type { PrePublishChecklistItem } from "./types"

/** The sentence that formulacms wrote. The site owner can write it in another way: a site expects its own sentence. */
const sentence = (shipped: string, own: string) => project.place === "mother" ? shipped : own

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
  "missing_seo_description",
  "missing_enabled_locale_translation",
  "missing_required_block_field",
  "missing_required_field",
  "missing_image_alt_text",
  "broken_internal_link",
  "archived_relation_target",
  "sample_link",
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
  it("names the field of an icon that is not chosen yet", () => {
    const text = translateChecklistItem(
      item({ code: "placeholder_icon", locales: [locale], params: { blockType: "steps", blockId: "s", fieldName: "steps[0].icon" } }),
      t, { block: () => "Steps › Icon" }
    )
    expect(text).toBe(sentence(locale === "fr"
      ? "Steps › Icon : icône manquante."
      : "Steps › Icon: missing icon.", t("placeholderIcon", { label: "Steps › Icon" })))
  })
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
      params: { variant: "image", blockId: "studio-gallery", blockType: "rich-text", fieldName: "body" },
    } as const
    const message = (checklistItem: PrePublishChecklistItem) =>
      translateChecklistItem(checklistItem, t)
    const readiness = message(item({ ...blocker, severity: "blocker", locales: [locale] }))
    const failure = new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers: [blocker] })
    expect(publishBlockerMessage(failure, message)).toBe(readiness)
    expect(readiness).toBe(locale === "fr"
      ? "FR rich-text : une image obligatoire est manquante dans Body."
      : "EN rich-text is missing a required image in Body.")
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
          params: { contentType: "page", fieldName: "name" },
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
          contentType: "page",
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
    for (const contentType of [undefined, "page"]) {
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

// Owner 2026-12-06: repair before Publish only; image/link-pair routing precedes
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
    // One wording for an image: it names the field, and a resolved label asks to add an image.
    expect(translateChecklistItem(missing("image"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero is missing a required image in Description." : "EN Bannière : une image obligatoire est manquante dans Description.")
    expect(translateChecklistItem(missing("image"), t, labels)).toBe(locale === "en" ? "Resolved field: add an image." : "Resolved field : ajoutez une image.")
    expect(translateChecklistItem(missing("relation"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero is missing a required related page." : "EN Bannière : une page liée obligatoire est manquante.")
    expect(translateChecklistItem(missing(), t, labels)).toBe(locale === "en" ? "Resolved field is required." : "Resolved field : ce champ est obligatoire.")
    expect(translateChecklistItem(missing("relation"), t, labels)).toBe(locale === "en" ? "Resolved field is required." : "Resolved field : ce champ est obligatoire.")
    expect(translateChecklistItem(missing(), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero — fill in description before publishing." : "EN Bannière — renseignez le champ description avant de publier.")
  })
  it("uses the shared link-pair message before the generic resolved field", () => {
    // One scope rule (walk3 note a): a resolved label carries no locale scope; a bare block type keeps it.
    expect(translateChecklistItem(missing("link_pair"), t, labels)).toBe(locale === "en" ? "Resolved field: the button or link needs both a label and a destination." : "Resolved field : le bouton ou le lien doit avoir un libellé et une destination.")
    expect(translateChecklistItem(missing("link_pair"), t, { blockType: labels.blockType })).toBe(locale === "en" ? "EN Hero: the button or link needs both a label and a destination." : "EN Bannière : le bouton ou le lien doit avoir un libellé et une destination.")
  })
  it("names the block and the fix for an example-domain link", () => {
    const sample = item({ code: "sample_link", severity: "warning", locales: ["en"], params: { blockType: "example-block", blockId: "block-1", fieldName: "[0].link" } })
    expect(translateChecklistItem(sample, t, labels)).toBe(locale === "en"
      ? "Resolved field still links to a sample address (such as example.com). Replace it with your own link."
      : "Resolved field\u202f: un lien pointe encore vers une adresse d’exemple (comme example.com). Remplacez-le par votre propre lien.")
    expect(translateChecklistItem(sample, t, { blockType: labels.blockType })).toBe(locale === "en"
      ? "EN Hero still links to a sample address (such as example.com). Replace it with your own link."
      : "EN Bannière\u202f: un lien pointe encore vers une adresse d’exemple (comme example.com). Remplacez-le par votre propre lien.")
  })
})

// One gap-to-item mapping (review S1) and readiness that follows the unsaved
// blocks. Server parity of the emitted items: convex/publishGate.test.ts.
describe("block gaps as readiness items", () => {
  const filledImage = { url: "/media/photo.jpg", width: 1200, height: 800, alt: "A photo" }
  function hero(primary: Record<string, unknown> = {}) {
    const block = createSampleBlock("hero")
    return {
      ...block,
      primary: { ...block.primary, image: filledImage, ...primary },
    } as typeof block
  }
  const field = (block: { type: string }, path: string, locale = "en") =>
    `content.${locale}.blocks.${block.type}.${path}`

  it("maps a grey box to the placeholder_image warning and an empty field to a blocker", blockProfile(["hero"]), () => {
    const block = hero({ description: EMPTY_PM_DOC, image: { url: PLACEHOLDER_IMAGE_URL } })
    expect(blockChecklistItems(block, "fr")).toEqual([
      {
        code: "missing_required_block_field", severity: "blocker",
        message: "",
        params: { blockType: "hero", blockId: block.id, fieldName: "description" },
        field: field(block, "primary.description", "fr"), locales: ["fr"],
      },
      {
        code: "placeholder_image", severity: "warning",
        message: "",
        params: { variant: "image", blockType: "hero", blockId: block.id, fieldName: "image" },
        field: field(block, "primary.image", "fr"), locales: ["fr"],
      },
    ])
  })

  it("keeps the image, link-pair and row variants of the server items", blockProfile(["hero"]), () => {
    const block = hero({ image: null })
    block.items = [{ ...block.items[0]!, label: "" }]
    const gaps = blockFieldGaps(readBlockDefinition("hero")!, block)
    const items = gaps.map((gap) => blockGapChecklistItem(gap, block, "en"))
    expect(items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: "missing_required_block_field", severity: "blocker",
        params: { variant: "image", blockType: "hero", blockId: block.id, fieldName: "image" },
      }),
      expect.objectContaining({
        code: "missing_required_block_field", severity: "blocker",
        params: { variant: "link_pair", blockType: "hero", blockId: block.id, fieldName: "[0].link" },
        field: field(block, "items[0].link"),
      }),
    ]))
  })

  const serverChecklist = (block: { id: string; type: string }, extra: PrePublishChecklistItem[] = []) => ({
    canPublish: false,
    blockers: [
      item({ code: "missing_heading", severity: "blocker", locales: ["en"], field: "content.heading" }),
      item({
        code: "missing_required_block_field", severity: "blocker", locales: ["en"],
        params: { blockType: "hero", blockId: block.id, fieldName: "description" },
        field: field(block, "primary.description"),
      }),
    ],
    warnings: [
      item({
        code: "placeholder_image", locales: ["en"],
        params: { variant: "image", blockType: "hero", blockId: block.id, fieldName: "image" },
        field: field(block, "primary.image"),
      }),
      ...extra,
    ],
  })

  it("clears a required text blocker and a grey-box warning as soon as the fields are filled", blockProfile(["hero"]), () => {
    const block = hero()
    const visible = withCurrentBlockGaps(serverChecklist(block), [block], "en")
    expect(visible.blockers.map((entry) => entry.code)).toEqual(["missing_heading"])
    expect(visible.warnings).toEqual([])
    expect(visible.canPublish).toBe(false)
    const noHeading = { ...serverChecklist(block), blockers: serverChecklist(block).blockers.slice(1) }
    expect(withCurrentBlockGaps(noHeading, [block], "en")).toMatchObject({ canPublish: true, blockers: [], warnings: [] })
  })

  // Empty icons, case 5: the owner chooses an icon and has not saved yet.
  it("clears the icon warning that the server reported once the block has no empty icon", blockProfile(["hero"]), () => {
    const block = hero()
    const server = { ...serverChecklist(block), warnings: [item({
      code: "placeholder_icon", locales: ["en"], params: { blockType: "hero", blockId: block.id, fieldName: "mark" },
      field: field(block, "primary.mark"),
    })] }
    expect(withCurrentBlockGaps(server, [block], "en").warnings).toEqual([])
    expect(withCurrentBlockGaps(server, [block], "fr").warnings).toEqual(server.warnings)
  })

  it("adds the gaps of unsaved edits after the page-level items", blockProfile(["hero"]), () => {
    const saved = hero()
    const edited = hero({ description: EMPTY_PM_DOC, image: { url: PLACEHOLDER_IMAGE_URL } })
    const checklist = {
      canPublish: false,
      blockers: [item({ code: "missing_heading", severity: "blocker", locales: ["en"] })],
      warnings: [item({ code: "missing_seo_description", locales: ["en"] })],
    }
    expect(withCurrentBlockGaps(checklist, [saved], "en")).toEqual({ ...checklist, canPublish: false })
    const visible = withCurrentBlockGaps(checklist, [edited], "en")
    expect(visible.blockers.map((entry) => [entry.code, entry.field])).toEqual([
      ["missing_heading", undefined],
      ["missing_required_block_field", field(edited, "primary.description")],
    ])
    expect(visible.warnings.map((entry) => entry.code)).toEqual(["missing_seo_description", "placeholder_image"])
  })

  it("orders each block's gaps before that block's other items, in block order", blockProfile(["hero"]), () => {
    const first = hero()
    const second = hero({ image: null })
    const link = item({
      code: "broken_internal_link", severity: "blocker", locales: ["en"],
      params: { blockType: "hero", blockId: first.id }, field: field(first, "primary.eyebrowLink"),
    })
    const heading = item({ code: "missing_heading", severity: "blocker", locales: ["en"] })
    const server = { canPublish: false, warnings: [], blockers: [heading, link, item({
      code: "missing_required_block_field", severity: "blocker", locales: ["en"],
      params: { variant: "image", blockType: "hero", blockId: second.id, fieldName: "image" },
      field: field(second, "primary.image"),
    })] }
    const codes = (blocks: ReturnType<typeof hero>[]) =>
      withCurrentBlockGaps(server, blocks, "en").blockers.map((entry) => `${entry.code}:${entry.params?.blockId ?? ""}`)
    expect(codes([first, second])).toEqual([
      "missing_heading:", `broken_internal_link:${first.id}`, `missing_required_block_field:${second.id}`,
    ])
    const emptied = { ...first, primary: { ...first.primary, description: EMPTY_PM_DOC } }
    expect(codes([emptied, second])).toEqual([
      "missing_heading:", `missing_required_block_field:${first.id}`, `broken_internal_link:${first.id}`,
      `missing_required_block_field:${second.id}`,
    ])
    // Moving the second block first moves its gap ahead of the first block's items.
    expect(codes([second, first])[1]).toBe(`missing_required_block_field:${second.id}`)
  })

  it("keeps a rich-text grey box, other languages, disabled blocks and broken links as the server reported them", blockProfile(["hero"]), () => {
    const block = hero()
    const richTextGreyBox = item({
      code: "placeholder_image", locales: ["en"],
      params: { variant: "image", blockType: "hero", blockId: block.id, fieldName: "description" },
      field: field(block, "primary.description"),
    })
    const french = item({
      code: "missing_required_block_field", severity: "blocker", locales: ["fr"],
      params: { blockType: "hero", blockId: block.id, fieldName: "description" },
      field: field(block, "primary.description", "fr"),
    })
    const checklist = serverChecklist(block, [richTextGreyBox])
    checklist.blockers.push(french)
    const visible = withCurrentBlockGaps(checklist, [block], "en")
    expect(visible.warnings).toEqual([richTextGreyBox])
    expect(visible.blockers).toContain(french)

    const disabled = { ...hero({ description: EMPTY_PM_DOC }), enabled: false }
    expect(withCurrentBlockGaps({ canPublish: true, blockers: [], warnings: [] }, [disabled], "en").blockers).toEqual([])

    const unlinked = hero()
    unlinked.items = [{ ...unlinked.items[0]!, link: { type: "none" } }]
    const broken = item({
      code: "broken_internal_link", severity: "blocker", locales: ["en"],
      params: { blockType: "hero", blockId: unlinked.id },
      field: field(unlinked, "items[0].link"),
    })
    expect(withCurrentBlockGaps({ canPublish: false, blockers: [broken], warnings: [] }, [unlinked], "en").blockers)
      .toEqual([broken])
  })
})

describe("readiness follows the unsaved Page name", () => {
  const noName = (locale: string) =>
    item({
      code: "missing_default_locale_title", severity: "blocker", field: "content.title", locales: [locale],
      params: { contentType: "page", localeSpecific: locale !== "en" },
    })
  const gap = item({ code: "missing_required_block_field", severity: "blocker", locales: ["en"], field: "content.en.blocks.hero.primary.description" })
  const untranslated = item({ code: "missing_locale", severity: "blocker", locales: ["fr"] })
  const warning = item({ code: "missing_seo_description", locales: ["en"] })
  const run = (blockers: PrePublishChecklistItem[], locale: string, name: string, addMissing = true) =>
    withCurrentHeading({ canPublish: blockers.length === 0, blockers, warnings: [warning] }, { locale, defaultLocale: "en", pageType: "page", name, addMissing })

  it("a name cleared in French blocks before Save and a typed one clears it again", () => {
    const cleared = run([], "fr", "  ")
    expect(cleared).toEqual({ canPublish: false, blockers: [noName("fr")], warnings: [warning] })
    expect(run(cleared.blockers, "fr", "Accueil")).toEqual({ canPublish: true, blockers: [], warnings: [warning] })
  })

  it.each([
    ["en", "en", "Add a name for the default locale (EN) before publishing."],
    ["en", "fr", "Give it a name before publishing."],
    ["fr", "en", "Ajoutez un nom dans la langue par défaut (EN) avant de publier."],
    ["fr", "fr", "Donnez-lui un nom avant de publier."],
  ] as const)("the %s admin says it for content in %s", (admin, locale, words) => {
    const t = createTranslator({ locale: admin, messages: (admin === "fr" ? fr : en).editor.prePublish.items })
    expect(translateChecklistItem(run([], locale, "").blockers[0]!, t)).toBe(words)
  })

  it("stands first for the default language, after the other names for a second one, and is not doubled", () => {
    expect(run([gap], "en", "").blockers).toEqual([noName("en"), gap])
    expect(run([noName("en"), gap], "fr", "").blockers).toEqual([noName("en"), noName("fr"), gap])
    expect(run([noName("en"), gap], "en", "").blockers).toEqual([noName("en"), gap])
  })

  it("a typed name removes only its own language's blocker", () => {
    expect(run([noName("en"), noName("fr"), gap], "fr", "Bonjour").blockers).toEqual([noName("en"), gap])
    expect(run([gap, untranslated], "fr", "Bonjour").blockers).toEqual([gap, untranslated])
  })

  it("without addMissing an empty name adds nothing, but a typed one still clears its blocker", () => {
    expect(run([gap], "fr", "", false).blockers).toEqual([gap])
    expect(run([noName("en"), gap], "en", "Hello", false).blockers).toEqual([gap])
  })
})

describe.each([
  ["en", en, "EN has no H1. Choose H1 for one heading in the text toolbar.", "EN has 2 H1 headings. Keep H1 on one heading."],
  ["fr", fr, "EN : aucun H1. Choisissez H1 pour un titre dans la barre d’outils du texte.", "EN : 2 titres H1. Gardez H1 sur un seul titre."],
] as const)("H1 warnings in %s", (locale, messages, missing, multiple) => {
  it("translates both codes with the language and count", () => {
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    expect(translateChecklistItem(item({ code: "h1_missing", locales: ["en"] }), t)).toBe(missing)
    expect(translateChecklistItem(item({ code: "h1_multiple", locales: ["en"], params: { count: 2 } }), t)).toBe(multiple)
  })
})

it("mirrors the unsaved H1 choices only for the current language", blockProfile(["rich-text"]), () => {
  const heading = (text: string, level: number) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text }] }] })
  const block = createSampleBlock("rich-text")
  block.primary.heading = heading("Section", 1)
  const other = item({ code: "h1_missing", locales: ["fr"] })
  const base = { canPublish: true, blockers: [], warnings: [item({ code: "h1_missing", locales: ["en"] }), other] }
  const peer = { ...block, id: "peer", primary: { ...block.primary, heading: heading("Peer", 1) } }
  const args = { blocks: [block, peer], locale: "en", pageHeading: undefined, pageType: "page" }
  const result = withCurrentH1Warnings(base, args)
  expect(result.canPublish).toBe(true)
  expect(result.warnings).toEqual([other, expect.objectContaining({ code: "h1_multiple", locales: ["en"], params: { count: 2 } })])
  block.primary.heading = heading("Section", 2)
  expect(withCurrentH1Warnings(result, args).warnings).toEqual([other])
  expect(withCurrentH1Warnings(result, { ...args, blocks: [block] }).warnings)
    .toEqual([other, expect.objectContaining({ code: "h1_missing", locales: ["en"] })])
  expect(withCurrentH1Warnings(result, { ...args, blocks: [] }).warnings).toEqual([other])
  expect(withCurrentH1Warnings(result, { ...args, blocks: [{ ...block, enabled: false }] }).warnings).toEqual([other])
})

it("leaves out the heading of a contact form while its module is off", blockProfile(["rich-text", "contact-form"]), () => {
  const heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Title" }] }] })
  const rich = createSampleBlock("rich-text")
  rich.primary.heading = heading
  const form = createSampleBlock("contact-form")
  form.primary.heading = heading
  const run = (availability: Record<string, boolean>) =>
    withCurrentH1Warnings({ canPublish: true, blockers: [], warnings: [] }, {
      blocks: [rich, form], locale: "en", pageType: "page", availability,
    }).warnings
  expect(run({ form: false })).toEqual([])
  expect(run({ form: true })).toEqual([expect.objectContaining({ code: "h1_multiple", params: { count: 2 } })])
})

it("a gap has no place in a block that is off, or under an id that two blocks share", blockProfile(["hero"]), () => {
  const sample = createSampleBlock("hero")
  const block = { ...sample, primary: { ...sample.primary, eyebrow: "" } } as typeof sample
  const [gap] = blockChecklistItems(block, "en")
  expect(blockGapPath(gap, [block], "en")).toBe("primary.eyebrow")
  expect(blockGapPath(gap, [block], "fr")).toBeUndefined()
  expect(blockGapPath(gap, [sample], "en")).toBeUndefined()
  expect(blockGapPath(gap, [{ ...block, enabled: false }], "en")).toBeUndefined()
  expect(blockGapPath(gap, [block, block], "en")).toBeUndefined()
})

it("a script that waits for a package is one warning for its block, never a blocker, and none once the package is there", () => {
  const type = "rich-text", block = createSampleBlock(type), clean = { canPublish: true, blockers: [], warnings: [] }
  const ask = (blocks: (typeof block)[], packages: Record<string, string[]>) =>
    withMissingPackages(clean, { blocks, locale: "en", packages, words: (names) => `Run pnpm add ${names.join(" ")}.` })
  const shown = ask([block, createSampleBlock(type)], { [type]: ["sample-slider"], other: ["sample-motion"] })
  expect(shown).toMatchObject({ canPublish: true, blockers: [], warnings: [{ severity: "warning", locales: ["en"] }] })
  const t = createTranslator({ locale: "fr", messages: fr, namespace: "editor.prePublish" })
  expect(translateChecklistItem(shown.warnings[0]!, (key, values) => t(`items.${key}`, values), { blockType: () => "Questions" }))
    .toBe("Questions : Run pnpm add sample-slider.")
  expect(ask([block], {})).toBe(clean)
  expect(ask([{ ...block, enabled: false } as typeof block], { [type]: ["sample-slider"] })).toBe(clean)
})
