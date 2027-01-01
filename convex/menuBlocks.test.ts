/// <reference types="vite/client" />

import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { seedCommunityOwner } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import { ARCHIVED_BLOCK_TYPES, activeBlockTypes, readBlockDefinition } from "./lib/blocks"
import type { StoredBlock } from "./lib/blocks/keptFields"
import { panelBlocks, type NavItem } from "./lib/menu"
import { buildPMDocForContract } from "./lib/richtext/build"
import schema from "./schema"

const OWNER = { subject: "menu-blocks-owner", tokenIdentifier: "menu-blocks-owner" }
const target = { type: "external" as const, url: "https://example.com/path" }
const words = (text: string) => JSON.stringify(buildPMDocForContract(text, { contract: "full" }))

const text = (id: string, body: string): StoredBlock => ({
  id,
  type: "rich-text",
  enabled: true,
  primary: { body: words(body) },
})
const news = (blocks?: Record<string, StoredBlock[]>): NavItem[] => [
  {
    id: "news",
    label: { en: "News", fr: "Nouvelles" },
    panel: {
      columns: 2,
      sections: [{ id: "links", kind: "linkGroup", links: [{ id: "all", label: { en: "All", fr: "Tout" }, target }] }],
      ...(blocks ? { blocks } : {}),
    },
  },
]

/** What `site/manifest.json` does when a block is archived. */
async function archive(type: string, run: () => Promise<void>) {
  const list = ARCHIVED_BLOCK_TYPES as string[]
  list.push(type)
  try { await run() } finally { list.pop() }
}

async function site(nav: NavItem[], { slug = "primary", modules = [] as string[] } = {}) {
  const t = convexTest(schema, import.meta.glob("./**/*.ts"))
  await seedCommunityOwner(t, OWNER)
  await t.run(async (ctx) => {
    await ctx.db.insert("siteSettings", { siteName: "Menus", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], updatedAt: 1 })
    await ctx.db.insert("pagePublicationCutover", { key: "published-snapshot-v1", phase: "legacy", revision: 1, updatedAt: 1 })
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: modules.map((moduleId) => ({ moduleId, configVersion: 1, enabledAt: 1 })) })
    await ctx.db.insert("menus", { slug, nav, updatedAt: 1 })
  })
  const owner = t.withIdentity(OWNER)
  return {
    save: (next: NavItem[], locale = "en") => owner.mutation(api.cms.menus.saveCanonical, { slug, nav: next, locale }),
    put: (next: NavItem[]) => t.run(async (ctx) => ctx.db.patch("menus", (await ctx.db.query("menus").first())!._id, { nav: next })),
    inEditor: async (locale: string) => {
      const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
      return (await owner.query(api.cms.menus.getResolvedForEditor, { slug, locale, languageVersion }))!.nav
    },
    /** The owner switches the module in Modules, without a Save of the menu. */
    setForm: async (enabled: boolean) => {
      const { version } = await owner.query(api.cms.modules.effective, {})
      await owner.mutation(api.cms.modules.commit, { expectedConfigurationVersion: version, changes: [{ moduleId: "form", enabled }] })
    },
    /** What the last switch tells the public site to read again. */
    renewed: () => t.run(async (ctx) => (await ctx.db.query("siteLanguageLifecycleIntents").collect()).map((intent) => [intent.operationKind, intent.phase])),
    missing: (...locales: string[]) => owner.query(api.cms.menus.countMenuTextMissing, { locales }),
    stored: async () => (await t.run((ctx) => ctx.db.query("menus").first()))!.nav,
    shown: async (locale: string) => {
      const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
      return (await t.query(api.cms.menus.getWithResolvedLinks, { slug, locale, languageVersion }))!.nav
    },
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A block with every field of its example filled, as the page editor makes it. */
const filled = (id: string, type: string) => ({ id, type, enabled: true, ...readBlockDefinition(type)?.preview }) as StoredBlock

test("the server takes every block that the page editor offers, and no other", async () => {
  const s = await site(news(), { modules: ["email", "resend", "inbox", "form"] })
  const offered = activeBlockTypes(ARCHIVED_BLOCK_TYPES)
  const unavailable = { data: { code: "MENU_BLOCK_NOT_AVAILABLE" } }
  const refused = await Promise.all(offered.map((type) => s.save(news({ en: [filled("a", type)] })).then(() => [], (error) => [[type, error.data?.code]])))
  // An example with an empty required field is refused for that field, as at Publish of a page.
  expect(refused.flat().filter(([, code]) => code !== "MENU_BLOCK_INCOMPLETE")).toEqual([])
  await s.save(news())
  await expect(s.save(news({ en: [{ ...text("a", "Hi"), type: "no-such-block" }] }))).rejects.toMatchObject(unavailable)
  await archive("rich-text", async () => {
    await expect(s.save(news({ en: [text("a", "Hi")] }))).rejects.toMatchObject(unavailable)
  })
  expect(await s.stored()).toEqual(news())
})

test("a block whose module is off is refused, and one that stands in the menu stays", async () => {
  const s = await site(news({ en: [filled("old", "contact-form")] }))
  await s.save(news({ en: [text("a", "Hi"), filled("old", "contact-form")] }))
  await expect(s.save(news({ en: [filled("old", "contact-form"), filled("new", "contact-form")] }))).rejects.toMatchObject({ data: { code: "MENU_BLOCK_NOT_AVAILABLE", blockType: "contact-form" } })
})

test("a block that is archived later stays, can be changed and copied to another language, and gets no second one", async () => {
  const s = await site(news({ en: [text("a", "Hi")] }))
  await archive("rich-text", async () => {
    await s.save(news({ en: [text("a", "Hello")] }))
    await s.save(news({ fr: [text("copy", "Hello")] }), "fr")
    await expect(s.save(news({ en: [text("a", "Hello"), text("b", "Two")] }))).rejects.toMatchObject({ data: { code: "MENU_BLOCK_NOT_AVAILABLE" } })
  })
  expect(Object.keys(panelBlocks((await s.stored())[0]!.panel)!)).toEqual(["en", "fr"])
})

test("a menu without open panels takes no blocks", async () => {
  const s = await site(news(), { slug: "footer" })
  await expect(s.save(news({ en: [text("a", "Hi")] }))).rejects.toMatchObject({ data: { code: "MENU_BLOCK_NOT_AVAILABLE" } })
})

test("an old menu is unchanged by a Save and for a visitor", async () => {
  const s = await site(news())
  await s.save(news())
  expect(await s.stored()).toEqual(news())
  expect((await s.shown("en"))[0]!.panel).not.toHaveProperty("blocks")
})

test("each language keeps its own blocks, in the order of the owner", async () => {
  const s = await site(news())
  await s.save(news({ en: [text("one", "First"), text("two", "Second")] }))
  await s.save(news({ fr: [text("un", "Premier")] }), "fr")
  const blocks = panelBlocks((await s.stored())[0]!.panel)
  expect(blocks?.en?.map(({ id }) => id)).toEqual(["one", "two"])
  expect(blocks?.fr?.map(({ id }) => id)).toEqual(["un"])
  expect(panelBlocks((await s.shown("fr"))[0]!.panel)?.map(({ id }) => id)).toEqual(["un"])
  // The last block of a language goes, and the other language stays.
  await s.save(news(), "en")
  expect(panelBlocks((await s.stored())[0]!.panel)).toEqual({ fr: blocks?.fr })
})

test("a block with an empty required field is not saved, because a menu is live at Save", async () => {
  const s = await site(news())
  await expect(s.save(news({ en: [text("a", "")] }))).rejects.toMatchObject({
    data: { code: "MENU_BLOCK_INCOMPLETE", locale: "en", blockers: [{ params: { blockId: "a", blockType: "rich-text" } }] },
  })
  expect(await s.stored()).toEqual(news())
})

test("a block that is turned off stays stored and a visitor does not get it", async () => {
  const s = await site(news())
  await s.save(news({ en: [{ ...text("off", "Later"), enabled: false }, text("on", "Now")] }))
  expect(panelBlocks((await s.stored())[0]!.panel)?.en).toHaveLength(2)
  expect(panelBlocks((await s.shown("en"))[0]!.panel)?.map(({ id }) => id)).toEqual(["on"])
})

test("a switched-off item or link gives a visitor no word and no address of it, and gives them again when it is on", async () => {
  const s = await site(news())
  const secret = { type: "external" as const, url: "https://example.com/secret" }
  const menu = (isDisabled: boolean): NavItem[] => {
    const link = (id: string) => ({ id, label: { en: "Secret link", fr: "Lien secret" }, target: secret, isDisabled })
    return [
      {
        id: "news",
        label: { en: "News", fr: "Nouvelles" },
        panel: { columns: 1, sections: [{ id: "links", kind: "linkGroup", links: [{ id: "all", label: { en: "All", fr: "Tout" }, target }, link("beside")] }] },
      },
      {
        id: "plan",
        label: { en: "Secret plan", fr: "Plan secret" },
        target: secret,
        isDisabled,
        panel: {
          columns: 1,
          sections: [
            { id: "group", kind: "linkGroup", heading: { en: "Secret group" }, links: [{ ...link("inside"), isDisabled: false }] },
            { id: "card", kind: "featured", heading: { en: "Secret card", fr: "Carte secret" }, target: secret },
          ],
          blocks: { en: [text("one", "Secret block")], fr: [text("un", "Bloc secret")] },
        },
      },
    ]
  }
  await s.put(menu(true))
  const answer = JSON.stringify([await s.shown("en"), await s.shown("fr")])
  expect(answer).toContain("Tout")
  expect(answer).not.toMatch(/secret|plan|beside/i)
  expect(await s.inEditor("en")).toMatchObject([
    { panel: { sections: [{ links: [{ id: "all" }, { id: "beside", target: { url: secret.url } }] }] } },
    { id: "plan", label: "Secret plan", isDisabled: true },
  ])

  await s.put(menu(false))
  expect(await s.shown("fr")).toMatchObject([
    { panel: { sections: [{ links: [{ id: "all" }, { id: "beside" }] }] } },
    { label: "Plan secret", target: { url: secret.url }, panel: { sections: [{}, { heading: "Carte secret" }], blocks: [{ id: "un" }] } },
  ])
  expect(panelBlocks((await s.shown("en"))[1]!.panel)?.map(({ id }) => id)).toEqual(["one"])
})

test("the count of missing text counts an item whose panel shows blocks in the main language only", async () => {
  const s = await site(news())
  expect(await s.missing("en", "fr")).toEqual({ en: 0, fr: 0 })
  await s.save(news({ en: [{ ...text("a", "Hi"), enabled: false }] }))
  expect(await s.missing("fr")).toEqual({ fr: 0 })
  await s.save(news({ en: [text("a", "Hi")] }))
  expect(await s.missing("en", "fr")).toEqual({ en: 0, fr: 1 })
  await s.save(news({ fr: [text("b", "Salut")] }), "fr")
  expect(await s.missing("fr")).toEqual({ fr: 0 })
  // Blocks that only French has are no gap: each language has its own.
  await s.save(news())
  expect(await s.missing("en", "fr")).toEqual({ en: 0, fr: 0 })
})

test("a visitor gets no block of a module that is off, in any language, and gets it again when it is on, without a Save", async () => {
  const form = (id: string) => filled(id, "contact-form")
  const s = await site(news({ en: [form("a"), text("b", "Hi")], fr: [form("c")] }), { modules: ["email", "resend", "inbox", "form"] })
  const ids = async (locale: string) =>
    [await s.shown(locale), await s.inEditor(locale)].map((nav) => panelBlocks(nav[0]!.panel)?.map(({ id }) => id))
  expect(await ids("en")).toEqual([["a", "b"], ["a", "b"]])
  await s.setForm(false)
  const [en, fr] = [await ids("en"), await ids("fr")]
  expect([en, fr]).toEqual([[["b"], ["b"]], [[], []]])
  expect(JSON.stringify(await s.shown("en"))).not.toContain("contact-form")
  expect(await s.renewed()).toHaveLength(1)
  await s.setForm(true)
  expect([await ids("en"), await ids("fr")]).toEqual([[["a", "b"], ["a", "b"]], [["c"], ["c"]]])
  expect(await s.renewed()).toHaveLength(2)
})
