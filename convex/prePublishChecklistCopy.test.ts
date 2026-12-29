import { PLACEHOLDER_IMAGE_URL } from "./lib/blocks/primitives"
import type { Doc } from "./_generated/dataModel"
import { createSampleBlock } from "./lib/blocks/sample"
import { buildPrePublishChecklist } from "./lib/publishing/checklist"
/// <reference types="vite/client" />
import { asFixtureHero, fixtureAsBlock, fixtureHeroType, fixtureProseType } from "@/test-utils/fixture-blocks"
import { describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"
import en from "../messages/admin/en.json"
import fr from "../messages/admin/fr.json"

const canonicalBody = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "paragraph",
        ...(text ? { content: [{ type: "description", text }] } : {}),
      },
    ],
  })

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})

const modules = import.meta.glob("./**/*.ts")
const owner = { subject: "checklist-owner", tokenIdentifier: "checklist-owner" }
async function setup(defaultLocale: "en" | "fr" = "en") {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: owner,
  })
  const actor = t.withIdentity(owner)
  await actor.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Checklist",
    timezone: "UTC",
    defaultLocale,
  })
  return { t, actor }
}

describe("live checklist translation inputs and revision compatibility", () => {
  test.each(["en", "fr"] as const)(
    "block field, image, and missing-link variants survive the readiness validator in %s",
    async (locale) => {
      const { actor } = await setup(locale)
      const hero = (image: { url: string; alt: string }) => fixtureAsBlock({
        id: "hero",
        type: "fixture-hero",
        enabled: true,
        primary: {
          heading: "",
          eyebrow: "",
          description: canonicalBody(""),
          image,
        },
        items: [{ label: "Go on", link: { type: "internal" }, withIcon: false, enabled: true }],
      })
      const pageId = await actor.mutation(api.cms.pages.create, {
        status: "draft",
        pageType: "page",
        slug: "incomplete-hero",
        title: "Incomplete hero",
        content: {
          [locale]: {
            title: "Incomplete hero",
            blocks: [hero({ url: "https://example.com/hero.jpg", alt: "" })],
          },
        },
      })
      let checklist = await actor.query(api.cms.pages.getPrePublishChecklist, {
        pageId,
      })
      expect(
        checklist.blockers.find(
          (item) => item.code === "missing_required_block_field" && item.params?.fieldName === "description"
        )
      ).toMatchObject({
        params: { blockType: "fixture-hero", fieldName: "description" },
        locales: [locale],
      })
      expect(
        checklist.blockers.some((item) =>
          item.field?.endsWith(".primary.eyebrow")
        )
      ).toBe(false) // Owner 2026-12-28: an optional field never stops Publish.
      expect(
        checklist.warnings.find(
          (item) => item.code === "missing_image_alt_text"
        )
      ).toMatchObject({ params: { blockType: "fixture-hero" } })
      expect(
        checklist.blockers.find((item) => item.code === "broken_internal_link")
      ).toMatchObject({
        params: {
          variant: "missing_link_target",
          blockType: "fixture-hero",
        },
      })
      await actor.mutation(api.cms.publication.saveEditorDraft, {
        pageId,
        expectedLifecycleGeneration: 1,
        localized: {
          locale,
          slug: "incomplete-hero",
          expectedGeneration: 1,
          draft: {
            pageType: "page",
            localized: { title: "Incomplete hero" },
            blocks: [hero({ url: PLACEHOLDER_IMAGE_URL, alt: "" })],
          },
        },
      })
      checklist = await actor.query(api.cms.pages.getPrePublishChecklist, {
        pageId,
      })
      expect(
        checklist.warnings.find((item) => item.code === "placeholder_image")
      ).toMatchObject({
        code: "placeholder_image",
        severity: "warning",
        params: { variant: "image", blockType: "fixture-hero", blockId: "hero", fieldName: "image" },
        locales: [locale],
      })
      expect(checklist.blockers.some((item) => item.params?.variant === "image")).toBe(false)
      // The grey box changes only the image rule; the empty description and
      // missing link target must still block readiness.
      expect(checklist.blockers).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "missing_required_block_field", params: expect.objectContaining({ fieldName: "description" }) }),
        expect.objectContaining({ code: "broken_internal_link", params: expect.objectContaining({ variant: "missing_link_target" }) }),
      ]))
      const messages = locale === "en" ? en : fr
      expect(messages.editor.prePublish.items.placeholderImage).toContain("{label}")
      expect(messages.editor.prePublish.items.missingAddress.length).toBeGreaterThan(0)
    }
  )
})

// A name is mandatory independently for each language being published.
test("a page without a name in one language is stopped for that language only", () => {
  const page = {
    pageType: "page",
    content: {
      en: { title: "English", blocks: [] },
      fr: { title: " ", blocks: [] },
    },
  } as unknown as Doc<"pages">
  // Publish builds the checklist with the language it publishes as the default.
  const blockers = (locale: string) => buildPrePublishChecklist(page, { defaultLocale: locale, enabledLocales: [locale] }).blockers
  expect(blockers("en")).toEqual([])
  expect(blockers("fr")).toEqual([
    expect.objectContaining({ code: "missing_default_locale_title", locales: ["fr"] }),
  ])
})

// Owner 2026-12-23: a hero section is a normal block, anywhere on the page, any number of times.
test.each(["en", "fr"])("two hero sections after a text publish in %s; only the H1 count is reported", (locale) => {
  const page = (level: number) => {
    const second = asFixtureHero(createSampleBlock(fixtureHeroType, { locale }))
    second.primary.heading = second.primary.heading.replace('"level":1', `"level":${level}`)
    return {
      pageType: "page",
      content: { [locale]: { title: "Page", blocks: [createSampleBlock(fixtureProseType), createSampleBlock(fixtureHeroType, { locale }), second] } },
    } as unknown as Doc<"pages">
  }
  const config = { defaultLocale: locale, enabledLocales: [locale] }
  const h1 = (level: number) => {
    const { canPublish, warnings } = buildPrePublishChecklist(page(level), config)
    return [canPublish, ...warnings.filter(({ code }) => code.startsWith("h1_")).map(({ code, params }) => [code, params?.count])]
  }
  expect(h1(1)).toEqual([true, ["h1_multiple", 2]])
  expect(h1(2)).toEqual([true])
})
