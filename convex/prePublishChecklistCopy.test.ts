import { PLACEHOLDER_IMAGE_URL } from "./lib/blocks/primitives"
import type { Block } from "./lib/blocks"
import type { Doc } from "./_generated/dataModel"
import { buildPMDocForContract } from "./lib/richtext/build"
import { createSampleBlock } from "./lib/blocks/sample"
import { buildPrePublishChecklist } from "./lib/publishing/checklist"
/// <reference types="vite/client" />
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test } from "vitest"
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
        ...(text ? { content: [{ type: "text", text }] } : {}),
      },
    ],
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
    blockProfile(["hero"]),
    async (locale) => {
      const { actor } = await setup(locale)
      const hero = (image: { url: string; alt: string }) => ({
        id: "hero",
        type: "hero" as const,
        enabled: true,
        primary: {
          eyebrow: "",
          eyebrowLink: { type: "internal" as const },
          description: canonicalBody(""),
          image,
        },
        items: [],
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
        params: { blockType: "hero", fieldName: "description" },
        locales: [locale],
      })
      expect(
        checklist.blockers.some((item) =>
          item.field?.endsWith(".primary.eyebrow")
        )
      ).toBe(true) // Owner 2026-12-06: storage-optional eyebrow is required.
      expect(
        checklist.warnings.find(
          (item) => item.code === "missing_image_alt_text"
        )
      ).toMatchObject({ params: { blockType: "hero" } })
      expect(
        checklist.blockers.find((item) => item.code === "broken_internal_link")
      ).toMatchObject({
        params: {
          variant: "missing_link_target",
          blockType: "hero",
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
        params: { variant: "image", blockType: "hero", blockId: "hero", fieldName: "image" },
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

// A Heading is mandatory independently for each language being published.
test("Heading blockers are per locale and Title is an optional override", async () => {
  const { buildPrePublishChecklist } =
    await import("./lib/publishing/checklist")
  const { buildPMDocForContract } = await import("./lib/richtext/build")
  const heading = (value: string) =>
    JSON.stringify(buildPMDocForContract(value, { contract: "title" }))
  const page = {
    _id: "pages:heading",
    pageType: "page",
    content: {
      en: { title: "English", heading: heading("English"), blocks: [] },
      fr: { title: "Stale plain title", heading: heading(" "), blocks: [] },
    },
  } as unknown as import("./_generated/dataModel").Doc<"pages">
  const checklist = buildPrePublishChecklist(page, {
    defaultLocale: "en",
    enabledLocales: ["en", "fr"],
  })
  expect(checklist.blockers).toEqual([
    expect.objectContaining({ code: "missing_heading", locales: ["fr"] }),
  ])
  expect(checklist.warnings.map((item) => item.code)).not.toContain(
    "missing_seo_title"
  )
})

test.each(["en", "fr"])(
  "misplaced openers warn before publishing in %s",
  (locale) => {
    const hero = createSampleBlock("hero")
    const body = createSampleBlock("rich-text")
    const page = {
      pageType: "page",
      content: {
        [locale]: {
          title: "Heading",
          heading: JSON.stringify(
            buildPMDocForContract("Heading", { contract: "title" })
          ),
          blocks: [body, hero],
        },
      },
    } as unknown as Doc<"pages">
    const localized = page.content![locale] as { blocks: Block[] }
    const config = { defaultLocale: locale, enabledLocales: [locale] }
    const checklist = buildPrePublishChecklist(page, config)
    expect(checklist.canPublish).toBe(true)
    expect(checklist.warnings).toContainEqual(
      expect.objectContaining({ code: "opener_not_first", severity: "warning", locales: [locale] })
    )
    localized.blocks = [hero, body]
    expect(
      buildPrePublishChecklist(page, config).warnings.some(
        (item) => item.code === "opener_not_first"
      )
    ).toBe(false)
    localized.blocks = [{ ...body, enabled: false }, hero]
    expect(
      buildPrePublishChecklist(page, config).warnings.some(
        (item) => item.code === "opener_not_first"
      )
    ).toBe(false)
  }
)
