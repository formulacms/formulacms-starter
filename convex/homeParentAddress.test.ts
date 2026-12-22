/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import type { Id } from "./_generated/dataModel"
import {
  digestLocalePublicationCandidate,
  reconstructLocalePublicationCandidate,
  serializeLocalePublicationCandidate,
} from "./lib/publishing/localeCandidate"

// B610. The Home page's address is "/". A page whose parent is the Home page
// must get "/about", never "//about". Old code stored "//about" and the page
// could not be reached. The tests cover first publish, a parent change, child
// pages, a second language, the repair of rows that old code left, and the
// address that the editor shows.

const modules = import.meta.glob("./**/*.ts")
const identity = { subject: "home-owner", tokenIdentifier: "home-owner" }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function fixture(locales: readonly string[] = ["en"]) {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: identity,
    publicationAuthority: "missing",
  })
  const owner = t.withIdentity(identity)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string, parentId?: Id<"pages">) =>
    owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug,
      title: slug,
      parentId,
      content: Object.fromEntries(
        locales.map((locale) => [locale, { title: slug, blocks: [] }])
      ),
    })
  const home = await create("home")
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Home parent",
      siteUrl: "",
      defaultLocale: locales[0]!,
      enabledLocales: [...locales],
      homePageId: home,
      updatedAt: 1,
    })
  )
  const clocks = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const publish = async (pageId: Id<"pages">, locale = locales[0]!) => {
    const p = await clocks(pageId)
    const l = p.locales.find((entry) => entry.locale === locale)!
    return owner.mutation(api.cms.publication.publishLocale, {
      pageId,
      locale,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration,
      expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  // A text Save in one language, with the parent page when one is given.
  const save = async (
    pageId: Id<"pages">,
    slug: string,
    extra: { parentId?: Id<"pages">; locale?: string } = {}
  ) => {
    const locale = extra.locale ?? locales[0]!
    const p = await clocks(pageId)
    const l = p.locales.find((entry) => entry.locale === locale)!
    return owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      localized: {
        locale,
        slug,
        expectedGeneration: l.draftGeneration,
        draft: {
          pageType: "page",
          localized: { title: `Edit ${slug} ${p.sharedDraftGeneration}` },
          blocks: [],
        },
      },
      ...(extra.parentId
        ? {
            shared: {
              parentId: extra.parentId,
              expectedGeneration: p.sharedDraftGeneration,
            },
          }
        : {}),
    })
  }
  const state = (pageId: Id<"pages">, locale = locales[0]!) =>
    t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .unique()
    )
  const resolve = (path: string, locale = locales[0]!) =>
    t.query(api.cms.pages.resolveLocalizedPathQuery, {
      locale,
      path,
      languageVersion: 0,
    })
  const history = () =>
    t.run((ctx) => ctx.db.query("pageHistoricalLocaleRoutes").collect())
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers, 200)
  // The paths that the stored current snapshot carries, with the state's path.
  const stored = async (pageId: Id<"pages">, locale = locales[0]!) =>
    t.run(async (ctx) => {
      const row = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .unique())!
      const snapshot = (await ctx.db.get(
        "pagePublishedSnapshots",
        row.currentSnapshotId!
      ))!
      const candidate = (await ctx.db.get(
        "pageLocalePublicationCandidates",
        snapshot.candidateId
      ))!
      const payload = (await reconstructLocalePublicationCandidate(candidate))!
      return {
        statePath: row.currentPath,
        parentPath: row.currentParentPath,
        route:
          payload.route.kind === "routable"
            ? payload.route.canonicalPath
            : null,
        ancestry:
          payload.route.kind === "routable"
            ? payload.route.ancestry.map((item) => item.canonicalPath)
            : [],
      }
    })
  // Put back what old code stored for a page under the Home page: the address
  // with a second slash, in the state row and in the frozen route. `paths`
  // maps the good address to the old one.
  const seedOldAddresses = async (
    pageId: Id<"pages">,
    paths: Record<string, string>,
    locale = locales[0]!
  ) => {
    await t.run(async (ctx) => {
      const row = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .unique())!
      const snapshot = (await ctx.db.get(
        "pagePublishedSnapshots",
        row.currentSnapshotId!
      ))!
      const candidate = (await ctx.db.get(
        "pageLocalePublicationCandidates",
        snapshot.candidateId
      ))!
      const payload = (await reconstructLocalePublicationCandidate(candidate))!
      if (payload.route.kind !== "routable") throw new Error("not routable")
      payload.route.canonicalPath =
        paths[payload.route.canonicalPath] ?? payload.route.canonicalPath
      for (const item of payload.route.ancestry)
        item.canonicalPath = paths[item.canonicalPath] ?? item.canonicalPath
      const { payloadJson, payloadBytes } =
        serializeLocalePublicationCandidate(payload)
      const digest = await digestLocalePublicationCandidate(payloadJson)
      await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, {
        payloadJson,
        payloadBytes,
        digest,
      })
      await ctx.db.patch("pagePublishedSnapshots", snapshot._id, {
        candidateDigest: digest,
      })
      await ctx.db.patch("pageLocalePublicationStates", row._id, {
        currentPath: paths[row.currentPath!] ?? row.currentPath,
        ...(row.currentParentPath
          ? {
              currentParentPath:
                paths[row.currentParentPath] ?? row.currentParentPath,
            }
          : {}),
      })
    })
  }
  return {
    t,
    owner,
    create,
    home,
    publish,
    save,
    state,
    resolve,
    history,
    drain,
    stored,
    seedOldAddresses,
    clocks,
  }
}

describe("a page under the Home page gets a one-slash address", () => {
  test("first publish", async () => {
    const f = await fixture()
    await f.publish(f.home)
    const about = await f.create("about", f.home)
    await f.publish(about)
    expect(await f.stored(about)).toEqual({
      statePath: "/about",
      parentPath: "/",
      route: "/about",
      ancestry: ["/"],
    })
    expect(await f.resolve("/about")).toBe(about)
    expect(await f.resolve("//about")).toBeNull()
  })

  test("a parent change on a published page keeps its address", async () => {
    const f = await fixture()
    await f.publish(f.home)
    const about = await f.create("about")
    await f.publish(about)
    expect((await f.stored(about)).statePath).toBe("/about")
    await f.save(about, "about", { parentId: f.home })
    await f.publish(about)
    expect(await f.stored(about)).toMatchObject({
      statePath: "/about",
      route: "/about",
    })
    // Nothing moved, so nothing was held back as an old address.
    expect(await f.history()).toEqual([])
    expect(await f.resolve("/about")).toBe(about)
  })

  test("child pages follow, also when the parent comes under the Home page later", async () => {
    const f = await fixture()
    await f.publish(f.home)
    const about = await f.create("about")
    await f.publish(about)
    const team = await f.create("team", about)
    await f.publish(team)
    expect((await f.stored(team)).statePath).toBe("/about/team")
    await f.save(about, "about", { parentId: f.home })
    await f.publish(about)
    await f.drain()
    expect((await f.stored(about)).statePath).toBe("/about")
    expect(await f.stored(team)).toMatchObject({
      statePath: "/about/team",
      parentPath: "/about",
      route: "/about/team",
      ancestry: ["/about"],
    })
    expect(await f.history()).toEqual([])

    // A child created under a page that is under the Home page.
    const jobs = await f.create("jobs", about)
    await f.publish(jobs)
    expect(await f.stored(jobs)).toMatchObject({
      statePath: "/about/jobs",
      route: "/about/jobs",
    })
    expect(await f.resolve("/about/jobs")).toBe(jobs)
  })

  test("a second language gets a one-slash address too", async () => {
    const f = await fixture(["en", "fr"])
    await f.publish(f.home, "en")
    await f.publish(f.home, "fr")
    const about = await f.create("about", f.home)
    await f.publish(about, "en")
    await f.publish(about, "fr")
    for (const locale of ["en", "fr"]) {
      expect(await f.stored(about, locale), locale).toMatchObject({
        statePath: "/about",
        route: "/about",
      })
      expect(await f.resolve("/about", locale), locale).toBe(about)
    }
    // A parent change in the second language alone.
    const other = await f.create("jobs")
    await f.publish(other, "en")
    await f.publish(other, "fr")
    await f.save(other, "jobs", { parentId: f.home, locale: "fr" })
    await f.publish(other, "fr")
    expect((await f.stored(other, "fr")).statePath).toBe("/jobs")
    expect((await f.stored(other, "en")).statePath).toBe("/jobs")
  })
})

describe("addresses that old code stored with two slashes", () => {
  async function oldSite() {
    const f = await fixture()
    await f.publish(f.home)
    const about = await f.create("about", f.home)
    await f.publish(about)
    const team = await f.create("team", about)
    await f.publish(team)
    // What old code left, as seen in a first publish under the Home page.
    await f.seedOldAddresses(about, { "/about": "//about" })
    await f.seedOldAddresses(team, {
      "/about": "//about",
      "/about/team": "//about/team",
    })
    return { f, about, team }
  }

  test("the seeded rows are what old code stored", async () => {
    const { f, about, team } = await oldSite()
    expect(await f.stored(about)).toEqual({
      statePath: "//about",
      parentPath: "/",
      route: "//about",
      ancestry: ["/"],
    })
    expect(await f.stored(team)).toEqual({
      statePath: "//about/team",
      parentPath: "//about",
      route: "//about/team",
      ancestry: ["/", "//about"],
    })
    expect(await f.resolve("//about")).toBe(about)
  })

  test("the next Publish repairs the page and its children", async () => {
    const { f, about, team } = await oldSite()
    await f.save(about, "about")
    await f.publish(about)
    await f.drain()
    expect(await f.stored(about)).toEqual({
      statePath: "/about",
      parentPath: "/",
      route: "/about",
      ancestry: ["/"],
    })
    expect(await f.stored(team)).toEqual({
      statePath: "/about/team",
      parentPath: "/about",
      route: "/about/team",
      ancestry: ["/", "/about"],
    })
    // The visitor finds both pages at the new addresses.
    expect(await f.resolve("/about")).toBe(about)
    expect(await f.resolve("/about/team")).toBe(team)
    // The old "//" addresses lead nowhere: no redirect rows exist for them.
    expect(await f.resolve("//about")).toBeNull()
    expect(await f.resolve("//about/team")).toBeNull()
    const redirects = await f.t.run((ctx) => ctx.db.query("redirects").collect())
    expect(redirects).toEqual([])
    // What is recorded for the old addresses: each page holds its old address
    // as history, so that no other page can claim it. Nothing leads from it.
    const held = (await f.history()).map((row) => ({
      pageId: row.pageId,
      fromPath: row.fromPath,
      released: row.releasedAt !== undefined,
    }))
    expect(held).toEqual(
      expect.arrayContaining([
        { pageId: about, fromPath: "//about", released: false },
        { pageId: team, fromPath: "//about/team", released: false },
      ])
    )
  })

  test("publishing the Home page itself still works", async () => {
    const { f, about } = await oldSite()
    await f.save(f.home, "home")
    await expect(f.publish(f.home)).resolves.toBeDefined()
    await f.drain()
    expect(await f.resolve("/")).toBe(f.home)
    // The Home page's own address did not change, so the child is left alone
    // until its own next Publish.
    expect((await f.stored(about)).statePath).toBe("//about")
  })
})

describe("the address that the editor shows is the stored address", () => {
  test("the address check, the editor and the page list agree before and after Publish", async () => {
    const f = await fixture()
    await f.publish(f.home)
    const about = await f.create("about", f.home)
    const listPath = async () =>
      (await f.owner.query(api.cms.pages.listSummaries, {})).find(
        (row) => row._id === about
      )?.path
    const editorPath = async () =>
      (await f.owner.query(api.cms.pages.getForEdit, { id: about }))!
        .publication!.locales.find((entry) => entry.locale === "en")!
    const check = () =>
      f.owner.query(api.cms.publication.addressAvailability, {
        pageId: about,
        locale: "en",
        slug: "about",
        parentId: f.home,
      })
    // Before the first Publish: the address that will be stored.
    expect((await check()).entries[0]!.check).toMatchObject({ path: "/about" })
    expect((await editorPath()).path).toBe("/about")
    expect(await listPath()).toBe("/about")
    await f.publish(about)
    const stored = (await f.stored(about)).statePath
    expect(stored).toBe("/about")
    // After it: the stored address.
    const entry = await editorPath()
    expect(entry.path).toBe(stored)
    expect(entry.livePath).toBe(stored)
    expect(await listPath()).toBe(stored)
    expect((await check()).entries[0]).toMatchObject({
      changed: false,
      check: { path: stored },
    })
  })
})
