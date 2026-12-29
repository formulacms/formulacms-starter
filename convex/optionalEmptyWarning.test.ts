/** A site owner adds an optional Subtitle to Hero, Rich text and Contact form.
 * Left empty, Publish warns and goes on. */
import type * as Blocks from "./lib/blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { group, text } = await import("./lib/blocks/primitives")
  const actual = await importOriginal<typeof Blocks>()
  const withSubtitle = (def: NonNullable<ReturnType<typeof actual.readBlockDefinition>>) => {
    const primary = group({ ...def.primary.config.fields as Record<string, Primitive>, subtitle: text().optional() })
    const { fields } = def.validator as unknown as { fields: Record<string, Validator<unknown>> }
    return { ...def, primary, validator: v.object({ ...fields, primary: primary.validator }) }
  }
  return withFixtureBlocks(actual, {
    definitions: Object.fromEntries(["hero", "rich-text", "contact-form"].flatMap((type) => {
      const def = actual.readBlockDefinition(type)
      return def ? [[type, withSubtitle(def) as never]] : []
    })),
  })
})
/// <reference types="vite/client" />

import { v, type Validator } from "convex/values"
import { createTranslator } from "next-intl"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { translateChecklistItem, withCurrentBlockGaps } from "@/components/admin/page-editor/lib/checklist"
import { resolveChecklistTarget } from "@/components/admin/page-editor/lib/checklist-target-label"
import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { blockProfile } from "@/test-utils/block-profile"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import type { Block, InstalledBlockType, Primitive } from "./lib/blocks"
import { assertRequiredBlockContent } from "./lib/blocks/requiredContent"
import { createSampleBlock } from "./lib/blocks/sample"
import { buildPrePublishChecklistWithReferences, type PrePublishChecklist } from "./lib/publishing/checklist"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const EMPTY_TEXT = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
const OWNER = { subject: "optional-owner", tokenIdentifier: "optional-owner" }
const app = () => convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })

/** The sample of a shipped block, with the Subtitle that the site owner added. */
function withFields(type: string, fields: Record<string, unknown>, enabled = true): Block {
  const sample = createSampleBlock(type as InstalledBlockType) as unknown as { primary: object }
  return { ...sample, id: "owner-block", enabled, primary: { ...sample.primary, ...fields } } as unknown as Block
}

const checklistOf = (block: Block, locale = "en") => app().run((ctx) => buildPrePublishChecklistWithReferences(ctx, {
  pageType: "page", content: { [locale]: { title: "Page", blocks: [block] } },
} as unknown as Doc<"pages">, { defaultLocale: locale, enabledLocales: [locale] }, "prepare"))

const ofBlock = ({ blockers, warnings }: Pick<PrePublishChecklist, "blockers" | "warnings">) => ({
  blockers: blockers.filter((item) => item.params?.blockId),
  warnings: warnings.filter((item) => item.code === "optional_empty"),
})

describe("an optional field that the site owner added", () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  describe.each(["hero", "rich-text", "contact-form"])("%s", (type) => {
    test.each([["missing", undefined], ["empty", ""], ["only spaces", "   "]])("%s: one warning with the block and the field, no blocker", blockProfile([type]), async (_state, subtitle) => {
      const fields = { subtitle }
      const { blockers, warnings } = ofBlock(await checklistOf(withFields(type, fields)))
      expect(blockers).toEqual([])
      expect(warnings).toEqual([expect.objectContaining({
        severity: "warning", locales: ["en"], field: `content.en.blocks.${type}.primary.subtitle`,
        params: { blockType: type, blockId: "owner-block", fieldName: "subtitle" },
      })])
      expect(ofBlock(await checklistOf(withFields(type, fields, false))).warnings).toEqual([])
    })
  })

  test("the four shipped optional texts, all empty: four warnings with the block and the field, no blocker", blockProfile(["hero", "contact-form"]), async () => {
    const texts = { hero: ["eyebrow", "eyebrowLinkLabel"], "contact-form": ["submitLabel", "thankYouMessage"] }
    for (const [type, names] of Object.entries(texts)) {
      const block = withFields(type, { subtitle: "Filled", ...Object.fromEntries(names.map((name) => [name, ""])) })
      const { blockers, warnings } = ofBlock(await checklistOf(block))
      expect(blockers).toEqual([])
      expect(warnings.map(({ field }) => field).sort()).toEqual(names.map((name) => `content.en.blocks.${type}.primary.${name}`))
      expect(() => assertRequiredBlockContent("en", { blocks: [block] })).not.toThrow()
    }
  })

  test("Publish makes the page public without the Subtitle; a required Description left empty is still refused", blockProfile(["hero"]), async () => {
    const t = app()
    const owner = t.withIdentity(OWNER)
    await owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Optional", timezone: "UTC", defaultLocale: "en" })
    const make = (slug: string, block: Block) => owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug, title: slug, content: { en: { title: slug, blocks: [block] } },
    })
    const publish = (pageId: Awaited<ReturnType<typeof make>>) => owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    const pageId = await make("offer", withFields("hero", { subtitle: "" }))
    await publish(pageId)
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    const page = await t.query(api.cms.pages.getPublicPageById, { id: pageId, locale: "en", languageVersion })
    expect(page!.content.en).toMatchObject({ blocks: [{ type: "hero", primary: { eyebrow: "We're hiring!" } }] })

    const refused = await publish(await make("no-description", withFields("hero", { description: EMPTY_TEXT, subtitle: "" }))).catch((error: unknown) => error)
    expect((refused as { data?: unknown }).data).toEqual({ code: "PAGE_PUBLISH_BLOCKED", locale: "en", blockers: [{
      code: "missing_required_block_field", field: "content.en.blocks.hero.primary.description",
      params: { blockType: "hero", blockId: "owner-block", fieldName: "description" },
    }] })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
  })

  test("the second check, for a page that is published during a change of language, accepts the empty Subtitle too", blockProfile(["hero"]), () => {
    const check = (fields: Record<string, unknown>) => () => assertRequiredBlockContent("en", { blocks: [withFields("hero", fields)] })
    expect(check({ subtitle: "" })).not.toThrow()
    expect(check({ subtitle: "", description: EMPTY_TEXT })).toThrow("primary.description")
  })

  test("the editor follows the Subtitle before Save: filled, the warning goes; cleared, exactly one is back", blockProfile(["hero"]), async () => {
    const server = await checklistOf(withFields("hero", { subtitle: "" })) as PrePublishChecklist
    const now = (subtitle: string) => ofBlock(withCurrentBlockGaps(server as never, [withFields("hero", { subtitle })], "en") as never)
    expect(now("Fresh bread").warnings).toEqual([])
    expect(now("").warnings.map(({ field, params }) => ({ field, params }))).toEqual(
      ofBlock(server).warnings.map(({ field, params }) => ({ field, params })))
  })

  test.each([["en", en, "is empty"], ["fr", fr, "est vide"]] as const)("%s: the warning names the block and the field", blockProfile(["hero"]), async (locale, messages, words) => {
    const [item] = ofBlock(await checklistOf(withFields("hero", { subtitle: undefined }), locale)).warnings
    const t = createTranslator({ locale, messages: messages.editor.prePublish.items })
    const target = resolveChecklistTarget(item as never, ((key: string) => key) as never, locale, locale, "Field")
    const block = adminBlockMetadata("hero", locale)!.label
    const text = translateChecklistItem(item as never, t as never, { block: () => target.fieldLabel, blockType: () => block })
    expect(text.startsWith(locale === "fr" ? `${block} : Subtitle ${words}.` : `${block}: Subtitle ${words}.`), text).toBe(true)
  })
})
