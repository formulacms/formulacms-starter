import { describe, expect, it } from "vitest"
import type { PrePublishChecklist, PrePublishChecklistItem } from "./types"
import { buildPageReadinessSuggestions } from "./readiness"

function checklist(
  partial: Partial<PrePublishChecklist> = {}
): PrePublishChecklist {
  return { canPublish: false, blockers: [], warnings: [], ...partial }
}

describe("buildPageReadinessSuggestions", () => {
  it("maps checklist issues to a small deduplicated set of existing actions", () => {
    const suggestions = buildPageReadinessSuggestions(
      checklist({
        blockers: [
          {
            code: "missing_default_locale_title",
            severity: "blocker",
            message: "Add a title.",
            locales: ["en"],
          },
          {
            code: "broken_internal_link",
            severity: "blocker",
            message: "Replace the missing page.",
            locales: ["fr"],
          },
        ],
        warnings: [
          {
            code: "missing_seo_description",
            severity: "warning",
            message: "Add an SEO description.",
            locales: ["en"],
          },
          {
            code: "missing_seo_description",
            severity: "warning",
            message: "Add an SEO description.",
          },
          {
            code: "missing_enabled_locale_translation",
            severity: "warning",
            message: "Add French content.",
            locales: ["fr"],
          },
        ],
      }),
      { canGenerateMeta: true }
    )

    expect(suggestions).toEqual([
      { id: "focus-title", label: "Add title", locale: "en", item: expect.objectContaining({ code: "missing_default_locale_title" }) },
      { id: "open-content", label: "Review content", locale: "fr" },
      { id: "generate-meta", label: "Generate SEO suggestion", locale: "en" },
      { id: "review-locale", label: "Review FR content", locale: "fr" },
    ])
  })

  // fix12: the open tab's own missing version opens a language with content
  // instead of "Review EN content" (which reopens the same tab); another
  // language's missing version keeps its review step.
  it("an absent open tab links to its source language", () => {
    const absentLanguage = {
      text: "This page has no English version yet. Write it here.",
      source: { locale: "fr", name: "French", href: "/admin/pages/page-1?locale=fr" },
    }
    const suggestions = buildPageReadinessSuggestions(
      checklist({
        blockers: [
          { code: "missing_enabled_locale_translation", severity: "blocker", message: absentLanguage.text, locales: ["en"], absentLanguage },
        ],
        warnings: [
          { code: "missing_enabled_locale_translation", severity: "warning", message: "Add DE content.", locales: ["de"] },
        ],
      }),
      { canGenerateMeta: false }
    )
    expect(suggestions).toEqual([
      { id: "open-locale", label: "Open French", locale: "fr", href: "/admin/pages/page-1?locale=fr" },
      { id: "review-locale", label: "Review DE content", locale: "de" },
    ])
  })

  it("opens SEO directly when metadata generation is unavailable", () => {
    const suggestions = buildPageReadinessSuggestions(
      checklist({
        warnings: [
          {
            code: "missing_seo_description",
            severity: "warning",
            message: "Add an SEO description.",
            locales: ["en"],
          },
        ],
      }),
      { canGenerateMeta: false }
    )

    expect(suggestions).toEqual([
      { id: "open-seo", label: "Review SEO", locale: "en" },
    ])
  })

  it("offers the block picker when the page has no content sections", () => {
    const suggestions = buildPageReadinessSuggestions(
      checklist({
        warnings: [
          {
            code: "missing_default_locale_content",
            severity: "warning",
            message: "Add content.",
            locales: ["en"],
          },
        ],
      }),
      { canGenerateMeta: false }
    )

    expect(suggestions).toEqual([
      { id: "add-content", label: "Add content", locale: "en" },
    ])
  })
})

it("offers Heading repair in the affected language", () => {
  expect(
    buildPageReadinessSuggestions(
      checklist({
        blockers: [
          {
            code: "missing_heading",
            severity: "blocker",
            message: "Missing Heading",
            locales: ["fr"],
          },
        ],
      }),
      { canGenerateMeta: false }
    )
  ).toEqual([{ id: "focus-title", label: "Add heading", locale: "fr", item: expect.objectContaining({ code: "missing_heading" }) }])
})

it("routes a misplaced opener to content review", () => {
  const checklist = {
    canPublish: false,
    blockers: [
      {
        code: "opener_not_first",
        severity: "blocker",
        message: "Move it",
        locales: ["fr"],
      },
    ],
    warnings: [],
  } as PrePublishChecklist
  expect(
    buildPageReadinessSuggestions(checklist, { canGenerateMeta: false })
  ).toContainEqual({
    id: "open-content",
    label: "Review content",
    locale: "fr",
  })
})

describe("sample-link warning focus", () => {
  const sampleLink: PrePublishChecklistItem = {
    code: "sample_link", severity: "warning", message: "", locales: ["en"],
    params: { blockType: "example-block", blockId: "hero-1", fieldName: "[0].link" },
    field: "content.en.blocks.example-block.items[0].link",
  }
  const resolveTarget = (item: { params?: { blockId?: string } }) => ({
    locale: "en", blockId: item.params?.blockId, fieldPath: "items.0.link", label: "Hero › Link",
  })

  it("offers Edit text on the warning's own field", () => {
    expect(buildPageReadinessSuggestions(checklist({ warnings: [sampleLink] }), {
      canGenerateMeta: false, resolveTarget,
    })).toEqual([{
      id: "focus-field", label: "Edit text", item: sampleLink, locale: "en",
      target: { locale: "en", blockId: "hero-1", fieldPath: "items.0.link", label: "Hero › Link" },
    }])
  })

  it("keeps one focus action, and a field blocker comes first", () => {
    const blocker: PrePublishChecklistItem = { ...sampleLink, code: "missing_required_block_field", severity: "blocker", params: { ...sampleLink.params, blockId: "hero-2" } }
    const suggestions = buildPageReadinessSuggestions(checklist({ blockers: [blocker], warnings: [sampleLink] }), {
      canGenerateMeta: false, resolveTarget,
    })
    expect(suggestions.filter((item) => item.id === "focus-field")).toEqual([
      expect.objectContaining({ label: "Go to field: Hero › Link", item: blocker }),
    ])
  })

  it("offers Add URL identifier for an empty address and Go to field for a grey box", () => {
    const address: PrePublishChecklistItem = {
      code: "missing_address", severity: "blocker", message: "", field: "content.slug", locales: ["fr"],
    }
    const greyBox: PrePublishChecklistItem = {
      code: "placeholder_image", severity: "warning", message: "", locales: ["fr"],
      params: { variant: "image", blockType: "hero", blockId: "hero-1", fieldName: "image" },
      field: "content.fr.blocks.hero.primary.image",
    }
    const resolveTarget = (item: PrePublishChecklistItem) => ({
      locale: item.locales?.[0] ?? "en", blockId: item.params?.blockId, fieldPath: "primary.image", label: "Hero › Image",
    })
    const goToImage = {
      id: "focus-field", label: "Go to field: Hero › Image", item: greyBox,
      target: resolveTarget(greyBox), locale: "fr",
    }
    // As the Heading's action beside a sample-link warning: the address has its
    // own action, and with no field blocker the grey box gets the field action.
    expect(buildPageReadinessSuggestions(checklist({ blockers: [address], warnings: [greyBox] }), { canGenerateMeta: false, resolveTarget }))
      .toEqual([{ id: "focus-address", label: "Add URL identifier", item: address, locale: "fr" }, goToImage])
    expect(buildPageReadinessSuggestions(checklist({ canPublish: true, warnings: [greyBox] }), { canGenerateMeta: false, resolveTarget }))
      .toEqual([goToImage])
  })
})


it.each(["h1_missing", "h1_multiple"])("treats %s as a content warning without a field target", (code) => {
  const warnings: PrePublishChecklistItem[] = [{ code, severity: "warning", message: "", locales: ["fr"] }]
  expect(buildPageReadinessSuggestions(checklist({ canPublish: true, warnings }), { canGenerateMeta: false })).toEqual([
    { id: "open-content", label: "Review content", locale: "fr" },
  ])
})
