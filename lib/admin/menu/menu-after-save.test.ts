import { expect, test } from "vitest"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { readBlockDefinition } from "@/convex/lib/blocks"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { panelSections, type CanonicalResolvedNavItem, type LocaleNavItem, type NavItem } from "@/convex/lib/menu"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import schema from "@/convex/schema"
import { seedCommunityOwner } from "@/convexTestWithExplicitAdmin"
import { convexTestWithAuth as convexTest } from "@/test-utils/convexAuthFixtures"
import { mergeLocale, projectLocale, replaceDefaultLocale } from "./locale-projection"
import { menuAfterSave } from "./menu-after-save"
import { decideMenu } from "./public-visibility"

const OWNER = { subject: "menu-after-save-owner", tokenIdentifier: "menu-after-save-owner" }

const text = (id: string): StoredBlock => ({
  id, type: "rich-text", enabled: true, primary: { body: JSON.stringify(buildPMDocForContract("Words", { contract: "full" })) },
})
const url = (address: string) => ({ type: "external" as const, url: address })

/** News has only blocks, About has a page that is not published, Shop has a link and a block. Plans is switched off and has a page that is not published. */
const menu = (draftPage: Id<"pages">, plansPage: Id<"pages">): NavItem[] => [
  { id: "news", label: { en: "News", fr: "Nouvelles" }, panel: { columns: 2, sections: [], blocks: { en: [text("one")], fr: [text("un")] } } },
  { id: "about", label: { en: "About", fr: "À propos" }, target: { type: "internal", pageId: draftPage } },
  { id: "shop", label: { en: "Shop" }, panel: {
    columns: 1, blocks: { en: [text("two")] },
    sections: [{ id: "group", kind: "linkGroup", links: [{ id: "cart", label: { en: "Cart" }, target: url("https://example.com/cart") }] }],
  } },
  { id: "plans", label: { en: "Plans" }, target: { type: "internal", pageId: plansPage }, isDisabled: true },
]

type Panel = Extract<NonNullable<LocaleNavItem["panel"]>, { columns: number }>
const change = (id: string, edit: (item: LocaleNavItem, panel: Panel) => Partial<LocaleNavItem>) => (nav: LocaleNavItem[]) =>
  nav.map((item) => (item.id === id ? { ...item, ...edit(item, item.panel as Panel) } : item))
const hide = (blocks?: StoredBlock[]) => blocks?.map((block) => ({ ...block, enabled: false }))

const seen = (nav: CanonicalResolvedNavItem[]) =>
  decideMenu(nav, {}).items.map(({ id, panel }) => [id, ...panelSections(panel).map(({ section }) => (section.kind === "linkGroup" ? section.links.map((link) => link.id) : section.id))])

// The owner changes the menu; the preview before Save and the public menu after Save must agree.
test.each<[string, string, (nav: LocaleNavItem[]) => LocaleNavItem[], string[]]>([
  ["hides the only block", "en", change("news", (_, panel) => ({ panel: { ...panel, blocks: hide(panel.blocks) } })), ["shop"]],
  ["removes the only block", "en", change("news", (_, panel) => ({ panel: { ...panel, blocks: undefined } })), ["shop"]],
  ["removes the only French block", "fr", change("news", (_, panel) => ({ panel: { ...panel, blocks: undefined } })), []],
  ["gives the item an address in the place of the block", "en", change("news", (_, panel) => ({ target: url("https://example.com/news"), panel: { ...panel, blocks: undefined } })), ["news", "shop"]],
  ["switches the item off", "en", change("news", () => ({ isDisabled: true })), ["shop"]],
  ["switches an item on whose page is not published", "en", change("plans", () => ({ isDisabled: false })), ["news", "shop"]],
  ["hides a block beside a link", "en", change("shop", (_, panel) => ({ panel: { ...panel, blocks: hide(panel.blocks) } })), ["news", "shop"]],
  ["removes the link and keeps the block", "en", change("shop", (_, panel) => ({ panel: { ...panel, sections: [] } })), ["news", "shop"]],
  ["gives a block to the item whose page is not published", "en", change("about", () => ({ target: undefined, panel: { columns: 1, sections: [], blocks: [text("three")] } })), ["news", "about", "shop"]],
  ["translates a label", "fr", change("shop", () => ({ label: "Boutique" })), ["news"]],
])("the owner %s (%s): the preview shows what visitors get after Save", async (_, locale, edit, expected) => {
  const t = convexTest(schema, import.meta.glob("../../../convex/**/*.ts"))
  await seedCommunityOwner(t, OWNER)
  await t.run(async (ctx) => {
    await ctx.db.insert("siteSettings", { siteName: "Menus", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], updatedAt: 1 })
    await ctx.db.insert("pagePublicationCutover", { key: "published-snapshot-v1", phase: "legacy", revision: 1, updatedAt: 1 })
    const draftPage = (slug: string) => ctx.db.insert("pages", { slug, pageType: "page", status: "draft", content: {}, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert("menus", { slug: "primary", nav: menu(await draftPage("about"), await draftPage("plans")), updatedAt: 1 })
  })
  const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
  const publicNav = async () => (await t.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale, languageVersion }))!.nav
  const owner = t.withIdentity(OWNER)
  const shown = (await owner.query(api.cms.menus.getResolvedForEditor, { slug: "primary", locale, languageVersion }))!.nav
  const saved = (await owner.query(api.cms.menus.getCanonical, { slug: "primary" }))!.nav
  const draft = edit(projectLocale(saved, locale, "en"))
  const preview = seen(menuAfterSave({ draft, saved, shown, locale, defaultLocale: "en" }))
  await owner.mutation(api.cms.menus.saveCanonical, {
    slug: "primary", locale, nav: locale === "en" ? replaceDefaultLocale(saved, "en", draft) : mergeLocale(saved, locale, draft),
  })
  expect(preview).toEqual(seen(await publicNav()))
  expect(preview.map(([id]) => id)).toEqual(expected)
})

// Write to us has only a form, Contact has an address too, Help has a link beside the form.
test.each([[false, [["contact"], ["help", ["faq"]]]], [true, [["write"], ["contact"], ["help", ["faq"]]]]])("with Forms %s the preview, the public menu and the editor agree on panels with a form", async (isOn, expected) => {
  const t = convexTest(schema, import.meta.glob("../../../convex/**/*.ts"))
  await seedCommunityOwner(t, OWNER)
  const form = { id: "form", type: "contact-form", enabled: true, ...readBlockDefinition("contact-form")?.preview } as StoredBlock
  const blocks = { en: [form] }
  const saved: NavItem[] = [
    { id: "write", label: { en: "Write to us" }, panel: { columns: 1, sections: [], blocks } },
    { id: "contact", label: { en: "Contact" }, target: url("https://example.com/contact"), panel: { columns: 1, sections: [], blocks } },
    { id: "help", label: { en: "Help" }, panel: {
      columns: 1, blocks, sections: [{ id: "group", kind: "linkGroup", links: [{ id: "faq", label: { en: "FAQ" }, target: url("https://example.com/faq") }] }],
    } },
  ]
  await t.run(async (ctx) => {
    await ctx.db.insert("siteSettings", { siteName: "Menus", siteUrl: "", defaultLocale: "en", enabledLocales: ["en"], updatedAt: 1 })
    await ctx.db.insert("pagePublicationCutover", { key: "published-snapshot-v1", phase: "legacy", revision: 1, updatedAt: 1 })
    const enabledModules = ["email", "resend", "inbox", ...(isOn ? ["form"] : [])].map((moduleId) => ({ moduleId, configVersion: 1, enabledAt: 1 }))
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules })
    await ctx.db.insert("menus", { slug: "primary", nav: saved, updatedAt: 1 })
  })
  const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
  const read = { slug: "primary", locale: "en", languageVersion }
  const visitors = (await t.query(api.cms.menus.getWithResolvedLinks, read))!.nav
  const shown = (await t.withIdentity(OWNER).query(api.cms.menus.getResolvedForEditor, read))!.nav
  const modules = await t.query(api.cms.modules.publicBlockAvailability, {})
  const preview = menuAfterSave({ draft: projectLocale(saved, "en", "en"), saved, shown, modules, locale: "en", defaultLocale: "en" })
  for (const nav of [visitors, preview]) {
    const { items, nodes } = decideMenu(nav, {})
    expect(seen(nav)).toEqual(expected)
    expect(items.find(({ id }) => id === "contact")?.panel !== undefined).toBe(isOn)
    expect(nodes.get("write")?.reason).toBe(isOn ? null : "Empty")
  }
})
