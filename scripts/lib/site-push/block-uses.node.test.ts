import { describe, expect, test } from "vitest"
import { assertBlocksInstalled, codeBlocks, failureLine, parseBlockList, unknownBlockUses } from "./block-uses"
import { backupOf, blocksOf, livePage } from "./block-uses.fixture"
import type { BackupTables } from "./zip"

const code = codeBlocks([{ type: "rich-text" }, { type: "quote", selected: false }, { type: "faq", archived: true }])
const settings = { siteSettings: [{ enabledLocales: ["en", "fr"] }] }
const home = livePage("home", "en", "Home", ["rich-text"])
const about = livePage("about", "fr", "About", ["rich-text"])
const uses = (...parts: Parameters<typeof backupOf>) =>
  unknownBlockUses(backupOf(settings, ...parts), code).map(({ type, page, language, place }) => [type, page, language, place])
const stop = (command: "push" | "restore", tables: BackupTables) => {
  try { assertBlocksInstalled(command, tables, code) } catch (error) { return failureLine(command === "push" ? "Push" : "Restore", error) }
}

describe("where a backup uses a block that the code does not have", () => {
  const draftOfAbout = { pageLocaleDrafts: [{ pageId: "about", locale: "fr", content: { title: "About", blocks: blocksOf("hero") } }] }

  test.each<[string, Parameters<typeof backupOf>, string | undefined]>([
    ["the language draft of a live page", [about, draftOfAbout], undefined],
    ["the live content of a page row", [{ pages: [{ _id: "about", content: { fr: { title: "About", blocks: blocksOf("hero") } } }] }], undefined],
    ["the staged content", [about, { pageStaging: [{ pageId: "about", content: { fr: { blocks: blocksOf("hero") } } }] }], undefined],
    ["the last version of a withdrawn page", [livePage("about", "fr", "About", ["hero"]), { pageLocalePublicationStates: [
      { _id: "about-fr", pageId: "about", locale: "fr", adminTitle: "About", hasCurrentSnapshot: false, draftBaseSnapshotId: "about-fr-0" },
    ] }], undefined],
    ["a page in Trash", [about, draftOfAbout, { pagePublicationPageStates: [{ pageId: "about", lifecycleState: "trashed" }] }], "in Trash"],
    ["a language that is off", [livePage("about", "fr", "About", ["hero"]), { siteSettings: [{ _id: "siteSettings-0", enabledLocales: ["en"] }] }], "language is off"],
    ["the suggestion of an AI job", [about, { aiJobs: [{ pageId: "about", locale: "fr", title: "About", state: "done",
      sourcePage: { blocks: [] }, suggestion: { blocks: [], draft: { blocks: blocksOf("hero") } } }] }], "open AI suggestion"],
  ])("%s", (_, parts, place) => {
    expect(uses(...parts)).toEqual([["hero", "About", "French", place]])
  })

  test("an AI output of an installed type that is not selected, because its schema takes selected types only", () => {
    const job = { _id: "job", pageId: "about", locale: "fr", title: "About", state: "done" }
    expect(uses(about, livePage("quotes", "en", "Quotes", ["quote"]), { aiJobs: [job], aiJobUnits: [
      { jobId: "job", blockType: "quote", output: blocksOf("quote")[0] }, { jobId: "job", output: "a text" },
    ] })).toEqual([["quote", "About", "French", "open AI suggestion"]])
  })

  test("old versions, a dismissed suggestion and an archived block that is installed do not count", () => {
    expect(uses(livePage("home", "en", "Home", ["hero"], ["rich-text", "faq"]), {
      aiJobs: [{ _id: "job", pageId: "home", locale: "en", title: "Home", state: "done", reviewedAt: 2000 }],
      aiJobUnits: [{ jobId: "job", blockType: "hero" }],
    })).toEqual([])
  })

  test("a named version that is missing or damaged counts, but not while the page is being erased", () => {
    const missing = { pageLocalePublicationStates: [{ pageId: "home", locale: "en", adminTitle: "Home", currentSnapshotId: "gone" }] }
    const damaged = { pageLocalePublicationCandidates: [{ _id: "text-about-fr-0", payloadJson: '{"localized":' }] }
    expect(uses({ pages: [{ _id: "home" }] }, missing, about, damaged)).toEqual([
      [null, "Home", "English", undefined], [null, "About", "French", undefined],
    ])
    const purge = { pagePurges: [{ pageId: "home", slug: "home", localizedTitles: { en: "Home" } }] }
    expect(uses({ pages: [{ _id: "home" }] }, missing, purge)).toEqual([])
    expect(uses(livePage("home", "en", "Home", ["hero"]), purge)).toEqual([["hero", "Home", "English", "being erased"]])
  })

  test("a page takes its title in that language, else the title of the page, else its address", () => {
    const draft = (pageId: string) => ({ pageLocaleDrafts: [{ pageId, locale: "fr", content: { blocks: blocksOf("hero") } }] })
    const french = { pageLocalePublicationStates: [{ pageId: "home", locale: "fr", adminTitle: "Accueil" }] }
    expect(uses(home, french, draft("home"))[0][1]).toBe("Accueil")
    expect(uses(home, draft("home"))[0][1]).toBe("Home")
    expect(uses({ pages: [{ _id: "p1", slug: "contact" }] }, draft("p1"))[0][1]).toBe("/contact")
  })
})

/** The item News of a menu, with the blocks of its panel for each language. */
const newsMenu = (blocks: Record<string, string[]>, menu: object = {}) => ({ menus: [{ slug: "primary", ...menu, nav: [
  { id: "about", label: { en: "About" } },
  { id: "news", label: { fr: "Actualités", en: "News" }, panel: { sections: [], blocks: Object.fromEntries(Object.entries(blocks).map(([locale, types]) => [locale, blocksOf(...types)])) } },
] }] })

describe("the blocks in a menu", () => {
  const english = { siteSettings: [{ _id: "siteSettings-0", enabledLocales: ["en", "fr"], defaultLocale: "en" }] }

  test("a use in any language counts, with the item, the language and what stands in the way", () => {
    expect(uses(english, newsMenu({ en: ["rich-text", "hero"], fr: ["hero", "hero"] }))).toEqual([
      ["hero", "Main navigation, News", "English", undefined], ["hero", "Main navigation, News", "French", undefined],
    ])
    expect(uses({ siteSettings: [{ _id: "siteSettings-0", enabledLocales: ["en"], defaultLocale: "en" }] }, newsMenu({ fr: ["hero"] }))[0][3]).toBe("language is off")
    expect(uses(english, newsMenu({ en: ["hero"] }, { deletedAt: 1 }))[0][3]).toBe("in Trash")
    expect(uses({ menus: [{ slug: "footer", nav: [{ id: "a", label: {} }] }] })).toEqual([])
  })

  test("the stop names the menu; with a page beside it, it counts places", () => {
    const live = [english, newsMenu({ en: ["team"] })]
    expect(stop("push", backupOf(...live))).toBe("Your site was not put online. 1 menu uses this block: Team. Remove it from this menu on the live site, then run pnpm site:prod again: Main navigation, News (English).")
    expect(stop("push", backupOf(...live, livePage("home", "fr", "Home", ["team"])))).toBe("Your site was not put online. 2 places use this block: Team. Remove it from these places on the live site, then run pnpm site:prod again: Home (French), Main navigation, News (English).")
    expect(stop("restore", backupOf(...live))).toBe("Restore stopped. 1 menu in this backup uses a block that its code does not have: Team. Choose another version.")
  })
})

describe("the words of the stop", () => {
  const damaged = { pageLocalePublicationCandidates: [{ _id: "text-about-fr-0" }] }

  test("push and restore say how many pages use the block, which block, and what to do", () => {
    const live = backupOf(settings, livePage("home", "fr", "Home", ["team"]), livePage("about", "en", "About", ["team"]), livePage("contact", "en", "Contact", ["team"]))
    expect(stop("push", live)).toBe("Your site was not put online. 3 pages use this block: Team. Remove it from these pages on the live site, then run pnpm site:prod again: Home (French), About (English), Contact (English).")
    expect(stop("restore", live)).toBe("Restore stopped. 3 pages in this backup use a block that its code does not have: Team. Choose another version.")
    expect(stop("push", backupOf(settings, home))).toBeUndefined()
  })

  test("one page", () => {
    const live = backupOf(settings, livePage("home", "fr", "Home", ["team"]))
    expect(stop("push", live)).toBe("Your site was not put online. 1 page uses this block: Team. Remove it from this page on the live site, then run pnpm site:prod again: Home (French).")
    expect(stop("restore", live)).toBe("Restore stopped. 1 page in this backup uses a block that its code does not have: Team. Choose another version.")
  })

  test("a page in two languages stands in the list twice and counts twice", () => {
    const live = backupOf(settings, livePage("home", "en", "Home", ["team"]), livePage("home", "fr", "Accueil", ["team"]))
    expect(stop("push", live)).toBe("Your site was not put online. 2 pages use this block: Team. Remove it from these pages on the live site, then run pnpm site:prod again: Home (English), Accueil (French).")
    expect(stop("restore", live)).toBe("Restore stopped. 2 pages in this backup use a block that its code does not have: Team. Choose another version.")
  })

  test("two blocks each have their own sentences, before a version that cannot be read", () => {
    const live = [settings, livePage("home", "en", "Home", ["team", "big-banner"]), livePage("contact", "en", "Contact", ["team"])]
    expect(stop("push", backupOf(...live))).toBe("Your site was not put online. 2 pages use this block: Team. Remove it from these pages on the live site, then run pnpm site:prod again: Home (English), Contact (English). 1 page uses this block: Big Banner. Remove it from this page on the live site, then run pnpm site:prod again: Home (English).")
    expect(stop("restore", backupOf(...live))).toBe("Restore stopped. 2 pages in this backup use a block that its code does not have: Team. 1 page in this backup uses a block that its code does not have: Big Banner. Choose another version.")
    expect(stop("push", backupOf(...live, about, damaged))).toBe("Your site was not put online. 2 pages use this block: Team. Remove it from these pages on the live site, then run pnpm site:prod again: Home (English), Contact (English). 1 page uses this block: Big Banner. Remove it from this page on the live site, then run pnpm site:prod again: Home (English). A published page on the live site cannot be read: About (French). The live site was not changed.")
  })

  test("only a version that cannot be read", () => {
    const live = backupOf(settings, about, damaged)
    expect(stop("push", live)).toBe("Your site was not put online. A published page on the live site cannot be read: About (French). The live site was not changed.")
    expect(stop("restore", live)).toBe("Restore stopped. A published page in this backup cannot be read: About (French). The site was not changed. Choose another version.")
  })

  test("many pages are all named", () => {
    const pages = Array.from({ length: 12 }, (_, i) => livePage(`p${i}`, "en", `Service ${i}`, ["team"]))
    const all = Array.from({ length: 12 }, (_, i) => `Service ${i} (English)`).join(", ")
    expect(stop("push", backupOf(settings, ...pages))).toBe(`Your site was not put online. 12 pages use this block: Team. Remove it from these pages on the live site, then run pnpm site:prod again: ${all}.`)
  })
})

test("the block list of a commit: today's form, the form with its own site folder, and a damaged one", () => {
  const list = [{ type: "hero" }, { type: "quote", selected: false }]
  expect([...parseBlockList(JSON.stringify(list)).installed]).toEqual(["hero", "quote"])
  expect([...parseBlockList(JSON.stringify({ $format: 1, blocks: list })).selected]).toEqual(["hero"])
  expect(() => parseBlockList("{")).toThrow("The block list of the code cannot be read.")
})
