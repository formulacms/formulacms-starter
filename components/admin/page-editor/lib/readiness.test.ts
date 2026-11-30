import { describe, expect, it } from "vitest"
import type { PrePublishChecklist } from "./types"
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
