/// <reference types="vite/client" />
import { validate } from "convex-helpers/validators"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { Block } from "./lib/blocks"
import type { StoredBlock, StoredFields } from "./lib/blocks/keptFields"
import { projectPublicPage } from "./lib/contentTypes/publicProjection"
import { publicPageValidator } from "./lib/contentTypes/publicValidator"
import schema from "./schema"
import type { GroupSpec } from "@/lib/blocks/authoring/scaffold"

/**
 * A site owner changed the fields of the block "Event" that a page uses. The
 * definition below is the one of today; the stored rows are older. Real saved
 * drafts, real Publish, real public query.
 */
const eventDef = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { date, group, list, number, text } = await import("./lib/blocks/primitives")
  const { v } = await import("convex/values")
  // Subtitle and the note of a day are removed, Price is new, When was text.
  const primary = group({
    title: text(),
    when: date(),
    price: number({ default: 0 }).optional(),
    days: list(group({ day: text() })).optional(),
  })
  eventDef.current = {
    type: "event",
    primary,
    validator: v.object({ id: v.string(), type: v.literal("event"), enabled: v.boolean(), primary: primary.validator }),
    aiHint: { purpose: "An event.", fields: "title" },
  }
  return withFixtureBlocks(await importOriginal(), { definitions: { event: eventDef.current as never } })
})

// The kit of the drawings loads it, and it needs a browser document. No drawing here has an image.
vi.mock("next/image", () => ({ default: () => null }))

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "field-owner", tokenIdentifier: "field-owner" }

/** What the older definition stored. */
const OLD: StoredFields = {
  title: "Boat trips",
  subtitle: "Three hours on the water",
  when: "2026-12-28",
  days: [
    { itemId: "mo", day: "Monday", note: "Bring a coat" },
    { itemId: "tu", day: "Tuesday", note: "No dogs" },
  ],
}

async function fixture(primary: StoredFields = OLD) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Trips", timezone: "UTC", defaultLocale: "en" })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "trips",
    content: { en: { title: "Trips", blocks: [{ id: "e1", type: "event", enabled: true, primary: { title: "x", when: "" } } as unknown as Block] } },
  })
  const f = { t, owner, pageId }
  await store(f, primary)
  return f
}
type F = { t: ReturnType<typeof convexTest>; owner: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>; pageId: Id<"pages"> }

const draftRow = (f: F) =>
  f.t.run(async (ctx) => {
    const row = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
    return row && { ...row, content: row.content as typeof row.content & { blocks: StoredBlock[] } }
  })

/** A row as the older definition wrote it. */
async function store(f: F, primary: StoredFields) {
  if (!(await draftRow(f))) await save(f, { title: "x", when: "" })
  const draft = await draftRow(f)
  await f.t.run((ctx) =>
    ctx.db.patch("pageLocaleDrafts", draft._id, {
      content: { ...draft.content, blocks: [{ id: "e1", type: "event" as never, enabled: true, primary }] },
    })
  )
}
/** The editor's Save. */
async function save(f: F, primary: StoredFields) {
  const c = await clocks(f)
  await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId: f.pageId, locale: "en", slug: "trips",
    expectedDraftGeneration: c.expectedDraftGeneration, expectedLifecycleGeneration: c.expectedLifecycleGeneration,
    draft: { pageType: "page", localized: { title: "Trips" }, blocks: [{ id: "e1", type: "event", enabled: true, primary }] },
  } as never)
}
async function editorDraft(f: F, primary: StoredFields) {
  const c = await clocks(f)
  return {
    pageId: f.pageId, expectedLifecycleGeneration: c.expectedLifecycleGeneration,
    localized: {
      locale: "en", slug: "trips", expectedGeneration: c.expectedDraftGeneration,
      draft: { pageType: "page", localized: { title: "Trips" }, blocks: [{ id: "e1", type: "event", enabled: true, primary }] },
    },
  }
}
/** The Save button of the page editor of today. */
const saveInEditor = async (f: F, primary: StoredFields) =>
  void await f.owner.mutation(api.cms.publication.saveEditorDraft, await editorDraft(f, primary) as never)
const storedPrimary = async (f: F) => (await draftRow(f)).content.blocks[0]!.primary

const clocks = (f: F) =>
  f.t.run(async (ctx) => {
    const state = (await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
    const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", f.pageId)).unique())!
    const life = (await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", f.pageId)).unique())!
    return {
      expectedDraftGeneration: state.draftGeneration, expectedSharedDraftGeneration: shared.generation,
      expectedLifecycleGeneration: life.lifecycleGeneration, expectedPublicGeneration: state.publicGeneration,
      expectedReleaseGeneration: state.releaseGeneration,
    }
  })
const publish = async (f: F) =>
  f.owner.mutation(api.cms.publication.publishLocale, { pageId: f.pageId, locale: "en", ...(await clocks(f)) })
const editorView = (f: F) => f.owner.query(api.cms.pages.getForEdit, { id: f.pageId })
const editorPrimary = async (f: F) =>
  ((await editorView(f))!.page.content!.en as { blocks: { primary: StoredFields }[] }).blocks[0]!.primary
async function publicBlock(f: F) {
  const page = await f.t.query(api.cms.pages.getPublicPageById, {
    id: f.pageId, locale: "en",
    languageVersion: await f.t.run(async (ctx) => (await ctx.db.query("siteLanguageAuthority").unique())?.version ?? 0),
  })
  // convex-test does not look inside a record; Convex refuses the whole page for one name that the shape does not have.
  expect(validate(publicPageValidator, page, { throw: true })).toBe(true)
  return (page!.content.en as unknown as { blocks: StoredBlock[] }).blocks[0]!
}
const publicPrimary = async (f: F) => (await publicBlock(f)).primary

/** Does something while the block has more fields than today. */
async function withFields<T>(more: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const { fields } = (eventDef.current as { primary: { config: { fields: Record<string, unknown> } } }).primary.config
  const today = { ...fields }
  Object.assign(fields, more)
  try { return await work() } finally { for (const name of Object.keys(more)) delete fields[name]; Object.assign(fields, today) }
}
/** Does something with the code of before: Subtitle and the note of a day are still there. */
async function withOldCode<T>(work: () => Promise<T>, more: Record<string, unknown> = {}): Promise<T> {
  const { group, list, text } = await import("./lib/blocks/primitives")
  return withFields({ subtitle: text(), days: list(group({ day: text(), note: text() })).optional(), ...more }, work)
}

beforeEach(() => vi.useRealTimers())

describe("one reading everywhere", () => {
  const seen = { title: "Boat trips", when: "2026-12-28", days: [{ itemId: "mo", day: "Monday" }, { itemId: "tu", day: "Tuesday" }] }

  test("the editor follows the definition of today; the public answer also has the words that the code no longer knows", async () => {
    const f = await fixture()
    expect(await editorPrimary(f)).toEqual(seen)
    await withOldCode(() => publish(f))
    expect(await publicPrimary(f)).toEqual(OLD)
    // The published copy itself keeps every word.
    const payload = await f.t.run(async (ctx) => JSON.stringify(await ctx.db.query("pageLocalePublicationCandidates").collect()))
    expect(payload).toContain("Three hours on the water")
  })

  test("a site that still reads pages without published copies follows it too", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const { content } = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
      const page = (await ctx.db.get("pages", f.pageId))!
      expect(projectPublicPage({ ...page, status: "published", content: { en: content } } as never, "en")!.content.en)
        .toMatchObject({ blocks: [{ id: "e1", type: "event", enabled: true, primary: OLD }] })
    })
  })

  test("a price that nobody filled in is absent on the public page, never 0", async () => {
    const f = await fixture()
    await publish(f)
    expect("price" in (await publicPrimary(f))).toBe(false)
  })

  test("search and the AI context never show the words of a removed field", async () => {
    const f = await fixture()
    const { extractBlockText } = await import("./lib/publishing/search")
    const { flattenBlockText } = await import("./lib/agents/pageContext")
    const { currentBlocks } = await import("./lib/blocks/current")
    const blocks = currentBlocks((await draftRow(f)).content.blocks, "en")
    expect(extractBlockText(blocks)).toContain("Monday")
    expect(extractBlockText(blocks) + flattenBlockText(blocks[0]!)).not.toMatch(/Three hours|coat/)
  })
})

/** The backend is new at once; a page without a cached copy is still drawn by the code of before. */
describe("the pages of before keep working until the new pages are online", () => {
  test("a list that is gone, first level and in the block's own fields: the drawing of before and the new drawing both render", async () => {
    const { scaffoldBlock, specToPrimitive } = await import("@/lib/blocks/authoring/scaffold")
    const row = (name: string): GroupSpec => ({ kind: "group", fields: { [name]: { kind: "text" } } })
    /** The real drawing that `blocks:author` writes for a block with a title and these lists. */
    const drawing = async (lists: { guests?: GroupSpec; stops?: GroupSpec }) => {
      const primary: GroupSpec = { kind: "group", fields: { title: { kind: "text" }, ...(lists.guests && { guests: { kind: "list", item: lists.guests } }) } }
      const { rendererSource } = scaffoldBlock({ type: "event", label: "Event", description: "An event.", icon: "Layout", group: "misc", primary, ...(lists.stops && { items: { item: lists.stops } }) })
      const def = { type: "event", primary: specToPrimitive(primary), ...(lists.stops && { items: specToPrimitive({ kind: "list", item: lists.stops }) }) }
      const [{ transpileModule, ModuleKind, JsxEmit }, jsx, kit, { createElement }, { renderToStaticMarkup }] = await Promise.all([
        import("typescript"), import("react/jsx-runtime"), import("@/components/block-kit"), import("react"), import("react-dom/server")])
      const made: Record<string, unknown> = {}
      const modules: Record<string, unknown> = { "react/jsx-runtime": jsx, "@/components/block-kit": kit, "@/convex/lib/blocks": { eventDef: def } }
      new Function("require", "exports", transpileModule(rendererSource, { compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX } }).outputText)((id: string) => modules[id], made)
      return (block: unknown) => renderToStaticMarkup(createElement(Object.values(made)[0] as never, { block, ctx: { locale: "en", defaultLocale: "en", pagePaths: {} } } as never))
    }
    const before = await drawing({ guests: row("name"), stops: row("stop") })
    const after = await drawing({})
    const f = await fixture()
    const draft = await draftRow(f)
    await f.t.run((ctx) => ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [{
      id: "e1", type: "event" as never, enabled: true,
      primary: { ...OLD, guests: [{ itemId: "g1", name: "Ana the guide" }] }, items: [{ itemId: "s1", stop: "The old lighthouse" }],
    }] } }))
    const { group, list, text } = await import("./lib/blocks/primitives")
    const def = eventDef.current as { items?: unknown }
    def.items = list(group({ stop: text() }))
    await withOldCode(() => publish(f), { guests: list(group({ name: text() })) })
    delete def.items
    const block = await publicBlock(f)
    expect(before(block)).toMatch(/Boat trips.*Ana the guide.*The old lighthouse/s)
    expect(after(block)).toContain("Boat trips")
    expect(after(block)).not.toMatch(/Ana the guide|The old lighthouse/)
    // The editor shows the fields of today only.
    expect(JSON.stringify(await editorView(f))).not.toMatch(/Ana the guide|The old lighthouse/)
    // The job runs after the new pages are online.
    await f.t.action(internal.cms.removedFields.run, { removals: [
      { id: "l1", block: "event", path: "primary.guests", date: "2026-12-28" }, { id: "l2", block: "event", path: "items", date: "2026-12-28" }] })
    expect(JSON.stringify(await publicBlock(f))).not.toMatch(/Ana the guide|The old lighthouse/)
  })
})

/** An earlier version of the code is online, so the block has no Subtitle and no note of a day for some time. */
describe("Publish while the code does not know a field", () => {
  const FRESH: StoredFields = { title: "Boat trips", when: "2026-12-28", days: [{ itemId: "mo", day: "Monday" }] }
  /** A page that is public without Subtitle and note, and a draft where a person wrote both. */
  async function unseen() {
    const f = await fixture(FRESH)
    await publish(f)
    await withOldCode(() => saveInEditor(f, { ...FRESH, subtitle: "Not announced", days: [{ itemId: "mo", day: "Monday", note: "Not announced" }] }))
    await saveInEditor(f, { ...FRESH, title: "Boat trips 2027" })
    return { f, version: (await publish(f)) as { snapshotId: Id<"pagePublishedSnapshots"> } }
  }
  const shown = async (f: F) => JSON.stringify(await publicBlock(f))
  const versions = (f: F) => f.t.run(async (ctx) => JSON.stringify(await ctx.db.query("pageLocalePublicationCandidates").collect()))

  test("words that never were public stay private, also when the field comes back, until a person publishes again", async () => {
    const { f } = await unseen()
    expect(await publicPrimary(f)).toEqual({ ...FRESH, title: "Boat trips 2027" })
    // Another correction, and nobody loses the words.
    await saveInEditor(f, { ...FRESH, title: "Boat trips 2028" })
    await publish(f)
    expect(await publicPrimary(f)).toEqual({ ...FRESH, title: "Boat trips 2028" })
    await withOldCode(async () => {
      expect(await shown(f)).toContain("Boat trips 2028")
      expect(await shown(f)).not.toContain("Not announced")
      const seen = await editorPrimary(f)
      expect(seen).toMatchObject({ subtitle: "Not announced", days: [{ note: "Not announced" }] })
      await saveInEditor(f, seen)
      await publish(f)
      expect(await publicPrimary(f)).toMatchObject({ subtitle: "Not announced", days: [{ note: "Not announced" }] })
    })
    // Now they are public: the next loss of the field changes nothing for a visitor.
    await saveInEditor(f, FRESH)
    await publish(f)
    expect(await publicPrimary(f)).toMatchObject({ title: "Boat trips", subtitle: "Not announced" })
  })

  test("words that were public stay public", async () => {
    const f = await fixture()
    await withOldCode(() => publish(f))
    await saveInEditor(f, { ...(await editorPrimary(f)), title: "Boat trips 2027" })
    await publish(f)
    expect(await publicPrimary(f)).toEqual({ ...OLD, title: "Boat trips 2027" })
    await withOldCode(async () => expect(await publicPrimary(f)).toEqual({ ...OLD, title: "Boat trips 2027" }))
  })

  test("a row of a list is found by its id; in doubt its words are private", async () => {
    const f = await fixture()
    const monday = { itemId: "mo", day: "Monday", note: "Bring a coat" }
    await store(f, { ...OLD, days: [monday, { itemId: "tu", day: "Tuesday", note: "No dogs" }, { day: "Friday", note: "No id" }] })
    await withOldCode(() => publish(f))
    await store(f, { ...OLD, days: [{ day: "Friday", note: "No id" }, { itemId: "tu", day: "Tuesday", note: "Not announced" }, monday] })
    await publish(f)
    // Publish gives the first row a new id: nobody can say that it is the row of before.
    expect((await publicPrimary(f)).days).toEqual([{ itemId: expect.any(String), day: "Friday" }, { itemId: "tu", day: "Tuesday" }, monday])
    expect(await versions(f)).toContain("Not announced")
  })

  test("words that the code cannot show because the type was changed by hand are private too", async () => {
    const f = await fixture(FRESH)
    await publish(f)
    const { number, text } = await import("./lib/blocks/primitives")
    await withFields({ places: text() }, () => saveInEditor(f, { ...FRESH, places: "Not announced" }))
    await withFields({ places: number({ default: 0 }).optional() }, () => publish(f))
    await withFields({ places: text() }, async () => {
      expect(await shown(f)).not.toContain("Not announced")
      expect((await editorPrimary(f)).places).toBe("Not announced")
    })
  })

  test("Restore and the removal job keep private words private", async () => {
    const { f, version } = await unseen()
    await saveInEditor(f, { ...FRESH, title: "Other" })
    await publish(f)
    await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, { pageId: f.pageId, locale: "en", snapshotId: version.snapshotId, ...(await clocks(f)) } as never)
    expect(await storedPrimary(f)).toMatchObject({ title: "Boat trips 2027", subtitle: "Not announced" })
    await publish(f)
    expect(await publicPrimary(f)).toEqual({ ...FRESH, title: "Boat trips 2027" })
    await f.t.action(internal.cms.removedFields.run, { removals: [{ id: "p1", block: "event", path: "primary.subtitle", date: "2026-12-28" }] })
    await withOldCode(async () => {
      expect(await shown(f)).not.toContain("Not announced")
      expect(await editorPrimary(f)).toMatchObject({ subtitle: "", days: [{ note: "Not announced" }] })
    })
  })

  test("a change of the site language takes the list along, also when the field is back", async () => {
    const { f } = await unseen()
    const { settings, authority } = await f.t.run(async (ctx) => ({ settings: (await ctx.db.query("siteSettings").unique())!, authority: (await ctx.db.query("siteLanguageAuthority").unique())! }))
    await withOldCode(async () => {
      await f.owner.mutation(api.cms.language.startLanguageTransition, {
        mode: "correct_label", sourceLocale: "en", targetLocale: "fr", expectedSettingsUpdatedAt: settings.updatedAt, expectedAuthorityVersion: authority.version })
      await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    })
    const copies = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationCandidates").withIndex("by_pageId_and_locale_and_createdAt", (q) => q.eq("pageId", f.pageId).eq("locale", "fr")).collect())
    expect(copies.map(({ privateFields }) => privateFields)).toEqual([expect.arrayContaining([["e1", "primary", "subtitle"], ["e1", "primary", "days", "0", "note"]])])
    expect(copies[0]!.payloadJson).toContain("Not announced")
  })

  test("a new address of the page above keeps private words private, also when the field is back", async () => {
    const { f } = await unseen()
    const parentId = await f.owner.mutation(api.cms.pages.create, { pageType: "page", status: "draft", slug: "sea", content: { en: { title: "Sea", blocks: [] } } } as never) as Id<"pages">
    const parent = { ...f, pageId: parentId }
    await publish(parent)
    const c = await clocks(f)
    await f.owner.mutation(api.cms.publication.saveEditorDraft, { pageId: f.pageId, expectedLifecycleGeneration: c.expectedLifecycleGeneration, shared: { parentId, expectedGeneration: c.expectedSharedDraftGeneration } } as never)
    await publish(f)
    const p = await clocks(parent)
    await f.owner.mutation(api.cms.publication.saveEditorDraft, { pageId: parentId, expectedLifecycleGeneration: p.expectedLifecycleGeneration,
      localized: { locale: "en", slug: "ocean", expectedGeneration: p.expectedDraftGeneration, draft: { pageType: "page", localized: { title: "Sea" }, blocks: [] } } } as never)
    await publish(parent)
    await withOldCode(async () => {
      await f.t.mutation(internal.cms.publication.movePublishedDescendants, { rootPageId: parentId, locale: "en" })
      const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())
      expect(state!.currentPath).toBe("/ocean/trips")
      expect(await shown(f)).toContain("Boat trips 2027")
      expect(await shown(f)).not.toContain("Not announced")
      expect(await editorPrimary(f)).toMatchObject({ subtitle: "Not announced" })
    })
  })
})

describe("Publish and empty fields", () => {
  const counts = (f: F) =>
    f.t.run(async (ctx) => ({
      snapshots: (await ctx.db.query("pagePublishedSnapshots").collect()).length,
      state: await ctx.db.query("pageLocalePublicationStates").collect(),
    }))

  test("a required empty field refuses Publish and changes nothing; filled, it publishes", async () => {
    const f = await fixture()
    await publish(f)
    await store(f, { ...OLD, when: "Every Sunday at 10" })
    const before = await counts(f)
    await expect(publish(f)).rejects.toMatchObject({
      data: { code: "PAGE_PUBLISH_BLOCKED", locale: "en", blockers: [{ code: "missing_required_block_field", params: { blockType: "event", fieldName: "when" } }] },
    })
    expect(await counts(f)).toEqual(before)
    expect((await publicPrimary(f)).when).toBe("2026-12-28")
    await store(f, { ...OLD, when: "2027-01-05" })
    await publish(f)
    expect((await publicPrimary(f)).when).toBe("2027-01-05")
  })
})

describe.each([["saveEditorDraft", saveInEditor], ["saveLocaleDraft", save]] as const)("%s follows the definition of today", (_name, write) => {
  const change = async (f: F, next: StoredFields) =>
    write(f, { ...(await editorPrimary(f)), ...next })

  test("a value of another type is refused, also beside a removed field; nothing is written", async () => {
    const f = await fixture()
    const before = await draftRow(f)
    for (const [next, field] of [[{ price: "12" }, "price"], [{ subtitle: "Typed", price: "12" }, "price"], [{ days: [{ itemId: "mo", day: 5, note: "Typed" }] }, "days.day"]] as const)
      await expect(change(f, next as never)).rejects.toMatchObject({ data: { code: "BLOCK_FIELDS_CHANGED", blockType: "event", field } })
    expect(await draftRow(f)).toEqual(before)
  })

  test("a field that the site owner removed is left out of the Save, also in a row; the rest is stored and the words of before stay", async () => {
    const f = await fixture()
    await change(f, {
      title: "New", price: 12, subtitle: "Typed",
      days: [{ itemId: "tu", day: "Tuesday morning", note: "Typed" }, { itemId: "mo", day: "Monday", note: "Typed" }, { itemId: "we", day: "Wednesday", note: "Typed" }],
    })
    expect(await storedPrimary(f)).toEqual({
      ...OLD, title: "New", price: 12,
      days: [{ itemId: "tu", day: "Tuesday morning", note: "No dogs" }, { itemId: "mo", day: "Monday", note: "Bring a coat" }, { itemId: "we", day: "Wednesday" }],
    })
  })

  test("a changed title keeps the words of a field that a wrong merge lost, and of a type that was changed by hand", async () => {
    const f = await fixture({ ...OLD, when: "Every Sunday at 10" })
    await change(f, { title: "New", price: 12 })
    expect(await storedPrimary(f)).toEqual({ ...OLD, when: "Every Sunday at 10", title: "New", price: 12 })
  })
})

describe("other writers", () => {
  test("an accepted AI job with a field that the definition does not have is refused, also in a row; nothing is written", async () => {
    const f = await fixture()
    const before = await draftRow(f)
    for (const [next, field] of [[{ subtitle: "Written" }, "subtitle"], [{ days: [{ itemId: "mo", day: "Monday", note: "Written" }] }, "days.note"]] as const) {
      const args = await editorDraft(f, { ...(await editorPrimary(f)), ...next } as StoredFields)
      await expect(f.owner.mutation(internal.cms.publication.saveJobDraft, { ...args, archivedBlocks: {} } as never))
        .rejects.toMatchObject({ data: { code: "BLOCK_FIELDS_CHANGED", blockType: "event", field } })
    }
    expect(await draftRow(f)).toEqual(before)
  })

  test("a new page takes only fields of the definition", async () => {
    const f = await fixture()
    await expect(f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "two",
      content: { en: { title: "Two", blocks: [{ id: "e1", type: "event", enabled: true, primary: { title: "x", when: "", invented: "y" } }] } },
    } as never)).rejects.toMatchObject({ data: { code: "BLOCK_FIELDS_CHANGED", field: "invented" } })
  })

  test("Restore of an older version brings its hidden words back too", async () => {
    const f = await fixture()
    const { snapshotId } = (await publish(f)) as { snapshotId: Id<"pagePublishedSnapshots"> }
    await saveInEditor(f, { title: "Other", when: "2027-01-05", days: [] })
    const c = await clocks(f)
    await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, { pageId: f.pageId, locale: "en", snapshotId, ...c } as never)
    expect(await storedPrimary(f)).toEqual(OLD)
  })

  test.each([
    ["the block's own field", (day: string): StoredFields => ({ weekday: day }), "weekday"],
    ["a row of a list", (day: string): StoredFields => ({ shifts: [{ itemId: "s1", day: "Monday" }, { itemId: "s2", day }] }), "shifts.day"],
  ] as const)("Restore refuses a version with a choice that the code no longer has, and changes nothing: %s", async (_name, words, field) => {
    const { group, list, select } = await import("./lib/blocks/primitives")
    const fields = (options: readonly [string, string]) => {
      const day = () => select({ options, default: "Monday" }).optional()
      return { weekday: day(), shifts: list(group({ day: day() })).optional() }
    }
    const f = await fixture()
    const seen = { title: "Boat trips", when: "2026-12-28", days: [] }
    const { snapshotId } = await withFields(fields(["Monday", "Tuesday"]), async () => {
      await saveInEditor(f, { ...seen, ...words("Tuesday") })
      const copy = (await publish(f)) as { snapshotId: Id<"pagePublishedSnapshots"> }
      await saveInEditor(f, { ...seen, title: "New", ...words("Monday") })
      return copy
    })
    const restore = async () => f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, { pageId: f.pageId, locale: "en", snapshotId, ...(await clocks(f)) } as never)
    await withFields(fields(["Monday", "Sunday"]), async () => {
      const before = [await draftRow(f), await clocks(f)]
      await expect(restore()).rejects.toMatchObject({ data: { code: "RESTORE_CHOICE_GONE", blockType: "event", field, choice: "Tuesday" } })
      expect([await draftRow(f), await clocks(f)]).toEqual(before)
    })
    // The way out: the choice is back in the code.
    await withFields(fields(["Monday", "Tuesday"]), restore)
    expect(await storedPrimary(f)).toMatchObject({ title: "Boat trips", ...words("Tuesday") })
  })

  test("a duplicated page takes the visible words only", async () => {
    const f = await fixture()
    const copy = await f.owner.mutation(api.cms.publication.duplicatePage, { pageId: f.pageId, locale: "en" } as never) as { pageId: Id<"pages"> }
    const primary = await storedPrimary({ ...f, pageId: copy.pageId ?? copy })
    expect(primary).toMatchObject({ title: "Boat trips", when: "2026-12-28" })
    expect(JSON.stringify(primary)).not.toMatch(/Three hours|coat/)
  })
})

/** The site owner removed the field: one line in `site/removed-fields.json`. */
describe("the words of a removed field are deleted", () => {
  const line = (id: string, path: string) => ({ id, block: "event", path, date: "2026-12-28" })
  const subtitle = line("a1", "primary.subtitle")
  const note = line("a2", "primary.days.note")
  const run = (f: F, ...removals: ReturnType<typeof line>[]) => f.t.action(internal.cms.removedFields.run, { removals })
  /** Every stored row of the backend that holds one of these words. */
  const holding = (f: F, words: RegExp) => f.t.run(async (ctx) => {
    const found: string[] = []
    for (const table of Object.keys(schema.tables) as (keyof typeof schema.tables)[])
      for (const row of await ctx.db.query(table).collect()) if (words.test(JSON.stringify(row))) found.push(table)
    return found
  })
  const restoreVersion = async (f: F, snapshotId: Id<"pagePublishedSnapshots">) =>
    f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, { pageId: f.pageId, locale: "en", snapshotId, ...(await clocks(f)) } as never)

  /** Two published copies and a draft with other words, and a photo that only the removed field shows. */
  async function published() {
    const f = await fixture()
    const photo = await f.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["photo"]))
      const mediaId = await ctx.db.insert("media", { storageId, url: "https://files.example/photo.png", filename: "photo.png", mimeType: "image/png", size: 3, uploadedAt: 1 } as never) as Id<"media">
      return { storageId, mediaId }
    })
    const visible = (primary: StoredFields) => ({ ...primary, days: [{ itemId: "mo", day: "Monday" }, { itemId: "tu", day: "Tuesday" }] })
    const words = (text: string): StoredFields => ({ ...OLD, subtitle: { text, photo: { storageId: photo.storageId, alt: "The boat" } } })
    // The block of before: its Saves and Publishes list the photo as used.
    const { group, image, text } = await import("./lib/blocks/primitives")
    const first = await withFields({ subtitle: group({ text: text(), photo: image() }) }, async () => {
      await saveInEditor(f, visible(words("Three hours, first copy")))
      const copy = (await publish(f)) as { snapshotId: Id<"pagePublishedSnapshots"> }
      await saveInEditor(f, visible(words("Three hours, second copy")))
      await publish(f)
      await saveInEditor(f, visible({ ...words("Three hours, draft"), title: "Boat trips 2027" }))
      return copy
    })
    return { f, first, photo }
  }

  test("in the draft, in every published copy and in its list of images; everything else stays, and every copy can be read and restored", async () => {
    const { f, first, photo } = await published()
    expect([...new Set(await holding(f, /Three hours/))]).toEqual(["pageLocaleDrafts", "pageLocalePublicationCandidates"])
    const { subtitle: words, ...seen } = await publicPrimary(f)
    expect(words).toMatchObject({ text: "Three hours, second copy" })
    const editor = await editorPrimary(f)
    expect(JSON.stringify(await f.owner.mutation(api.cms.media.softDelete, { id: photo.mediaId }).catch((error) => error.data))).toContain("MEDIA_SOFT_DELETE_REFERENCED")
    await run(f, subtitle)
    expect(await holding(f, /Three hours|The boat/)).toEqual([])
    expect([await publicPrimary(f), await editorPrimary(f)]).toEqual([seen, editor])
    // The rows that name a version by its digest name the new one.
    await f.t.run(async (ctx) => {
      const digests = (await ctx.db.query("pageLocalePublicationCandidates").collect()).map(({ digest }) => digest)
      for (const table of ["pagePublishedSnapshots", "pagePublicationMediaReferences", "pagePublicationBlockReferences"] as const)
        for (const row of await ctx.db.query(table).collect())
          if ("candidateDigest" in row) expect(digests).toContain(row.candidateDigest)
    })
    expect(await f.owner.mutation(api.cms.media.softDelete, { id: photo.mediaId })).toBeNull()
    await restoreVersion(f, first.snapshotId)
    expect(await storedPrimary(f)).toEqual({ title: "Boat trips", when: "2026-12-28", days: OLD.days })
    await publish(f)
    expect((await publicPrimary(f)).title).toBe("Boat trips")
  })

  test("a field in the rows of a list goes from each row", async () => {
    const f = await fixture()
    await publish(f)
    await store(f, OLD)
    await run(f, note)
    expect(await holding(f, /Bring a coat|No dogs/)).toEqual([])
    expect(await storedPrimary(f)).toEqual({ ...OLD, days: [{ itemId: "mo", day: "Monday" }, { itemId: "tu", day: "Tuesday" }] })
  })

  test("a line runs once: words that come back later stay", async () => {
    const { f } = await published()
    await run(f, subtitle)
    await store(f, OLD)
    await run(f, subtitle)
    expect(await storedPrimary(f)).toEqual(OLD)
    // A new line for the same field runs again.
    await run(f, subtitle, line("a9", "primary.subtitle"))
    expect(await holding(f, /Three hours/)).toEqual([])
  })

  test("only a line deletes: not a field that a wrong merge loses, and never a field that the block has", async () => {
    const { f } = await published()
    const held = () => Promise.all([holding(f, /Three hours/), holding(f, /Boat trips/)])
    const before = await held()
    await run(f)
    await run(f, line("a3", "primary.title"), { ...line("a4", "primary.title"), block: "gone" }, line("a5", "primary.invented"))
    expect(await held()).toEqual(before)
    // The block had Subtitle when its line came to this backend; a wrong merge loses the field later.
    const { group } = await import("./lib/blocks/primitives")
    await withFields({ subtitle: group({}) }, () => run(f, subtitle))
    await run(f, subtitle)
    expect(await held()).toEqual(before)
  })

  test("a new field with the name of a removed one can be filled and saved", async () => {
    const f = await fixture()
    await run(f, subtitle)
    const { text } = await import("./lib/blocks/primitives")
    await withFields({ subtitle: text() }, async () => {
      await saveInEditor(f, { ...(await editorPrimary(f)), subtitle: "New words" })
      expect((await editorPrimary(f)).subtitle).toBe("New words")
    })
  })

  test.each([["saveEditorDraft", saveInEditor], ["saveLocaleDraft", save]] as const)("words typed after the field came back stay when the code without the field runs again: %s and Restore", async (_name, write) => {
    const f = await fixture()
    await run(f, subtitle)
    const { text } = await import("./lib/blocks/primitives")
    const { snapshotId } = await withFields({ subtitle: text() }, async () => {
      await write(f, { ...(await editorPrimary(f)), subtitle: "New words" })
      return (await publish(f)) as { snapshotId: Id<"pagePublishedSnapshots"> }
    })
    await write(f, { ...(await editorPrimary(f)), title: "Another title" })
    expect(await storedPrimary(f)).toMatchObject({ title: "Another title", subtitle: "New words" })
    // An open tab still sends the field: its words are dropped, the stored ones stay.
    await write(f, { ...(await editorPrimary(f)), subtitle: "From the open tab" })
    expect(await storedPrimary(f)).toMatchObject({ subtitle: "New words" })
    await store(f, { title: "Other", when: "2027-01-05" })
    await restoreVersion(f, snapshotId)
    expect(await storedPrimary(f)).toMatchObject({ title: "Boat trips", subtitle: "New words" })
  })

  test("in a menu, in every language; the other words and the look of the menu stay", async () => {
    const f = await fixture()
    const block = (id: string, primary: StoredFields) => ({ id, type: "event", enabled: true, primary })
    const nav = (primary: StoredFields) => [{ id: "trips", label: { en: "Trips" }, panel: { columns: 2, sections: [], blocks: { en: [block("a", primary)], fr: [block("b", primary)] } } }]
    const menuId = await f.t.run((ctx) => ctx.db.insert("menus", { slug: "primary", nav: nav(OLD) as never, updatedAt: 7 }))
    await run(f, subtitle, note)
    expect(await holding(f, /Three hours|coat|No dogs/)).toEqual([])
    expect(await f.t.run((ctx) => ctx.db.get("menus", menuId))).toMatchObject({
      updatedAt: 7, nav: nav({ title: OLD.title!, when: OLD.when!, days: [{ itemId: "mo", day: "Monday" }, { itemId: "tu", day: "Tuesday" }] }),
    })
  })

  test("a Save during the job does not take the words from the published copy", async () => {
    const f = await fixture()
    await publish(f)
    await f.t.mutation(internal.cms.removedFields.start, { removals: [subtitle] })
    expect(await f.t.mutation(internal.cms.removedFields.step, { table: 0, after: 0 })).toBeNull()
    await saveInEditor(f, { title: "During the job", when: "2026-12-28" })
    expect(await holding(f, /Three hours/)).toEqual(["pageLocalePublicationCandidates"])
  })

  test("a job that stopped starts again, and nothing that a person does during the job brings the words back", async () => {
    const { f, first } = await published()
    await f.t.mutation(internal.cms.removedFields.start, { removals: [subtitle] })
    // The draft is done; the published copies are not.
    const after = (await f.t.mutation(internal.cms.removedFields.step, { table: 0, after: 0 }))!
    expect(await f.t.mutation(internal.cms.removedFields.step, { table: 0, after })).toBeNull()
    expect(await holding(f, /Three hours/)).toContain("pageLocalePublicationCandidates")
    await publish(f)
    await saveInEditor(f, { title: "During the job", when: "2026-12-28" })
    await restoreVersion(f, first.snapshotId)
    expect(await holding(f, /Three hours/)).not.toContain("pageLocaleDrafts")
    await run(f, subtitle)
    expect(await holding(f, /Three hours/)).toEqual([])
    await f.t.mutation(internal.cms.removedFields.finish, {})
  })

  test.each([["saveEditorDraft", saveInEditor], ["saveLocaleDraft", save]] as const)("%s from a tab that was open before drops the field without a message, before and after the job", async (_name, write) => {
    const f = await fixture()
    const open = { title: "New", when: "2026-12-28", subtitle: "Typed in the open tab" }
    await write(f, open)
    expect(await storedPrimary(f)).toMatchObject({ title: "New", subtitle: "Three hours on the water" })
    await run(f, subtitle)
    await write(f, { ...open, title: "Newer" })
    expect(await storedPrimary(f)).toMatchObject({ title: "Newer" })
    expect(await holding(f, /Three hours|Typed in/)).toEqual([])
  })

  test("the backup is made only when a line would delete words now", async () => {
    const f = await fixture()
    const wouldDelete = (...removals: ReturnType<typeof line>[]) => f.t.query(internal.cms.removedFields.pending, { removals })
    expect(await wouldDelete(line("a6", "primary.title"))).toBe(false)
    expect(await wouldDelete(subtitle)).toBe(true)
    await run(f, subtitle)
    expect(await wouldDelete(subtitle)).toBe(false)
  })
})
