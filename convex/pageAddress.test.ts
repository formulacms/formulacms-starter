/// <reference types="vite/client" />
import { currentBlocks } from "./lib/blocks/current"
import { describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import { blockProfile } from "../test-utils/block-profile"
import {
  checkPageAddress,
  PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT,
  allocatePageAddress,
  readLiveAddressRows,
} from "./lib/publishing/snapshots"
import { futurePageAddress, normalizePageSlugForSave } from "./lib/contentTypes/routing"
import * as snapshotReads from "./lib/publishing/snapshots"
import type { Id } from "./_generated/dataModel"

// The address cases for a type with a path prefix or with no address are in
// pageAddress.types.test.ts. Here the site has only Page: a type of the site
// owner can keep an address such as /events for itself.
vi.mock("./lib/contentTypes/registry.generated", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/contentTypes/registry.generated")>()
  return { ...actual, contentTypeDefs: { page: actual.contentTypeDefs.page } }
})
vi.mock("./lib/contentTypes/starterSelection.generated", () => ({ STARTER_CONTENT_TYPES: ["page"] }))

const modules = import.meta.glob("./**/*.ts")
const identity = {
  subject: "address-owner",
  tokenIdentifier: "address-owner",
}
async function fixture() {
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
      content: { en: { title: slug, blocks: [] } },
    })
  const home = await create("home")
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Addresses",
      siteUrl: "",
      defaultLocale: "en",
      enabledLocales: ["en"],
      homePageId: home,
      updatedAt: 1,
    })
  )
  const clocks = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const publish = async (pageId: Id<"pages">, locale = "en") => {
    const p = await clocks(pageId),
      l = p.locales.find((l) => l.locale === locale)!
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
  const save = async (
    pageId: Id<"pages">,
    slug: string,
    extra: {
      parentId?: Id<"pages">
      clearParent?: boolean
      addressIntent?: "typed" | "generated"
      title?: string
    } = {}
  ) => {
    const p = await clocks(pageId),
      l = p.locales.find((l) => l.locale === "en")!
    return owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      localized: {
        locale: "en",
        slug,
        addressIntent: extra.addressIntent,
        expectedGeneration: l.draftGeneration,
        draft: {
          pageType: "page",
          localized: { title: extra.title ?? slug },
          blocks: [],
        },
      },
      ...(extra.parentId || extra.clearParent
        ? {
            shared: {
              expectedGeneration: p.sharedDraftGeneration,
              parentId: extra.parentId,
              clearParent: extra.clearParent,
            },
          }
        : {}),
    })
  }
  const move = async (pageId: Id<"pages">, next: { parentId?: Id<"pages">; clearParent?: boolean }) => {
    const p = await clocks(pageId)
    return owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      shared: { expectedGeneration: p.sharedDraftGeneration, ...next },
    })
  }
  return { t, owner, create, publish, save, move, clocks, home }
}

describe("snapshot-backed recovery address", () => {
  test.each(["restore", "restore_soft_deleted", "withdraw"] as const)(
    "%s keeps snapshot-only EN+FR draft addresses claimed until republish",
    async (operation) => {
      const f = await fixture()
      await f.t.run(async (ctx) => {
        const settings = await ctx.db.query("siteSettings").unique()
        await ctx.db.patch("siteSettings", settings!._id, {
          enabledLocales: ["en", "fr"],
        })
      })
      const createBilingual = () => f.owner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        slug: "about",
        title: "About",
        content: {
          en: { title: "About", blocks: [] },
          fr: { title: "À propos", blocks: [] },
        },
      })
      const a = await createBilingual()
      for (const locale of ["en", "fr"]) await f.publish(a, locale)
      expect(await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", a)).collect()))
        .toEqual([])
      const before = await f.clocks(a)
      if (operation === "withdraw") {
        for (const locale of ["en", "fr"]) {
          const p = await f.clocks(a)
          const l = p.locales.find((entry) => entry.locale === locale)!
          await f.owner.mutation(api.cms.publication.withdrawLocale, {
            pageId: a, locale,
            expectedSnapshotId: l.currentSnapshotId!,
            expectedPublicGeneration: l.publicGeneration,
            expectedLifecycleGeneration: p.lifecycleGeneration,
          })
        }
      } else {
        await f.owner.mutation(operation === "restore"
          ? api.cms.publication.archivePage : api.cms.publication.softDeletePage, {
          pageId: a, expectedLifecycleGeneration: 1,
        })
        await f.owner.mutation(operation === "restore"
          ? api.cms.publication.restorePage : api.cms.publication.restoreSoftDeletedPage, {
          pageId: a, expectedLifecycleGeneration: 2,
        })
      }
      const assertCleanClaim = async () => {
        const edit = await f.owner.query(api.cms.pages.getForEdit, { id: a })
        expect(edit?.hasStaging).toBe(false)
        expect(edit?.page.status).toBe("draft")
        expect(await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
          .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", a)).collect()))
          .toEqual([])
        for (const locale of ["en", "fr"]) {
          const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
            .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", a).eq("locale", locale)).unique())
          const original = before.locales.find((entry) => entry.locale === locale)!
          expect(state?.draftBaseSnapshotId).toBe(original.currentSnapshotId)
          expect(state?.currentSnapshotId).toBeUndefined()
          expect(state?.currentReleaseId).toBeUndefined()
          expect(state?.currentPath).toBeUndefined()
          expect(state?.currentPublishedAt).toBeUndefined()
          expect(state?.hasCurrentSnapshot).toBe(false)
          expect(state?.publicGeneration).toBe(original.publicGeneration + 1)
          expect(edit?.publication?.locales.find((entry) => entry.locale === locale)?.state)
            .toBe("draft")
          const check = await f.t.run((ctx) => checkPageAddress(ctx, {
            pageType: "page", locale, slug: "about",
          }))
          expect(check).toMatchObject({ kind: operation === "withdraw" ? "historical" : "taken", holder: {
            pageId: a, title: locale === "fr" ? "À propos" : "About",
          } })
        }
      }
      await assertCleanClaim()
      for (const locale of ["en", "fr"]) {
        expect((await f.clocks(a)).locales.find((entry) => entry.locale === locale)?.draftGeneration)
          .toBe(before.locales.find((entry) => entry.locale === locale)?.draftGeneration)
        const p = await f.clocks(a)
        const l = p.locales.find((entry) => entry.locale === locale)!
        await f.owner.mutation(api.cms.publication.saveEditorDraft, {
          pageId: a, expectedLifecycleGeneration: p.lifecycleGeneration,
          localized: { locale, slug: "about", expectedGeneration: l.draftGeneration,
            draft: { pageType: "page", localized: { title: "Edited" }, blocks: [] } },
        })
        expect((await f.owner.query(api.cms.pages.getForEdit, { id: a }))?.hasStaging).toBe(true)
        expect(await f.t.run((ctx) => checkPageAddress(ctx, {
          pageType: "page", locale, slug: "about",
        }))).toMatchObject({ kind: operation === "withdraw" ? "historical" : "taken", holder: { pageId: a } })
        const edited = await f.clocks(a)
        await f.owner.mutation(api.cms.publication.discardLocaleDraft, {
          pageId: a, locale, expectedLifecycleGeneration: edited.lifecycleGeneration,
          expectedDraftGeneration: edited.locales.find((entry) => entry.locale === locale)!.draftGeneration,
        })
        await assertCleanClaim()
        const clean = await f.clocks(a)
        await f.owner.mutation(api.cms.publication.discardLocaleDraft, {
          pageId: a, locale, expectedLifecycleGeneration: clean.lifecycleGeneration,
          expectedDraftGeneration: clean.locales.find((entry) => entry.locale === locale)!.draftGeneration,
        })
        await assertCleanClaim()
      }
      const b = await createBilingual()
      for (const locale of ["en", "fr"]) {
        await f.publish(b, locale)
        expect((await f.clocks(b)).locales.find((l) => l.locale === locale)?.path)
          .not.toBe("/about")
        await f.publish(a, locale)
        expect((await f.clocks(a)).locales.find((l) => l.locale === locale)?.path)
          .toBe("/about")
      }
    }
  )
  test("unpublished state lookup refuses at its supported bound instead of reporting free", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const template = await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.home).eq("locale", "en")).unique()
      const { _id, _creationTime, ...row } = template!
      void _id
      void _creationTime
      const home = await ctx.db.get("pages", f.home)
      const { _id: homeId, _creationTime: createdAt, ...page } = home!
      void homeId
      void createdAt
      for (let i = 0; i < PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT; i++) {
        const pageId = await ctx.db.insert("pages", { ...page, slug: `draft-${i}` })
        await ctx.db.insert("pageLocalePublicationStates", { ...row, pageId })
      }
    })
    await expect(f.t.run((ctx) => checkPageAddress(ctx, {
      pageType: "page", locale: "en", slug: "unclaimed",
    }))).rejects.toThrow("PAGE_ADDRESS_LOOKUP_LIMIT")
  })
  test("unarchive refuses a conflicting future address without losing its snapshot draft", async () => {
    const f = await fixture()
    const parent = await f.create("parent")
    await f.publish(parent)
    const pageId = await f.create("child", parent)
    await f.publish(pageId)
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId, expectedLifecycleGeneration: 1,
    })
    await f.create("child")
    await f.t.run(async (ctx) => {
      const draft = await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique()
      if (draft) await ctx.db.delete("pageLocaleDrafts", draft._id)
      const shared = await ctx.db.query("pageSharedDrafts")
        .withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique()
      await ctx.db.patch("pageSharedDrafts", shared!._id, { system: {} })
    })
    const before = await f.clocks(pageId)
    await expect(f.owner.mutation(api.cms.publication.restorePage, {
      pageId, expectedLifecycleGeneration: 2,
    })).rejects.toThrow("PAGE_ADDRESS_TAKEN")
    expect(await f.clocks(pageId)).toEqual(before)
  })
})

describe("review round1 address identity regressions", () => {
  test.each(["retained-current", "former"] as const)(
    "trash restore respects a draft holder of the %s address after its own identifier changes",
    async (kind) => {
      const f = await fixture(),
        a = await f.create("old")
      await f.publish(a)
      if (kind === "former") {
        await f.save(a, "middle")
        await f.publish(a)
      }
      await f.save(a, "new")
      await f.owner.mutation(api.cms.publication.softDeletePage, {
        pageId: a,
        expectedLifecycleGeneration: 1,
      })
      const holder = await f.create("old")
      const restored = await f.owner.mutation(
        api.cms.publication.restoreSoftDeletedPage,
        {
          pageId: a,
          expectedLifecycleGeneration: 2,
        }
      )
      if (kind === "retained-current") {
        expect(restored.addressNotices).toBeUndefined()
        expect((await f.clocks(a)).locales[0]?.state).toBe("draft")
      } else {
        const route = await f.t.run((ctx) =>
          ctx.db
            .query("pageHistoricalLocaleRoutes")
            .withIndex("by_locale_and_fromPath", (q) =>
              q.eq("locale", "en").eq("fromPath", "/old")
            )
            .unique()
        )
        expect(route?.releasedAt).toEqual(expect.any(Number))
      }
      await expect(f.publish(holder)).resolves.toBeDefined()
      expect(
        await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
          locale: "en",
          path: "/old",
          languageVersion: 0,
        })
      ).toBe(holder)
    }
  )
  test.each([
    {
      name: "migration identifier disagreement",
      locale: "en",
      pageType: "page",
      slug: "legacy",
      wanted: "/legacy",
      nested: false,
      home: false,
    },
    {
      name: "nested French locale-relative address",
      locale: "fr",
      pageType: "page",
      slug: "fiche",
      wanted: "/parent/fiche",
      nested: true,
      home: false,
    },
    {
      name: "root home control",
      locale: "en",
      pageType: "page",
      slug: "home",
      wanted: "/",
      nested: false,
      home: true,
    },
  ] as const)(
    "computed then explicit paths share only the matching bucket: $name",
    async (input) => {
      const f = await fixture()
      await f.t.run(async (ctx) => {
        const site = await ctx.db.query("siteSettings").unique()
        await ctx.db.patch("siteSettings", site!._id, {
          enabledLocales: ["en", "fr"],
        })
      })
      const parentId = input.nested
        ? await f.owner.mutation(api.cms.pages.create, {
            pageType: "page",
            status: "draft",
            slug: "parent",
            title: "Parent",
            content: {
              en: { title: "Parent", blocks: [] },
              fr: { title: "Parent", blocks: [] },
            },
          })
        : undefined
      if (parentId) await f.publish(parentId, input.locale)
      const holder = input.home
        ? f.home
        : await f.owner.mutation(api.cms.pages.create, {
            pageType: input.pageType,
            status: "draft",
            slug: input.slug,
            title: input.slug,
            parentId,
            content: { [input.locale]: { title: input.slug, blocks: [] } },
          })
      await f.t.run(async (ctx) => {
        const cache = new Map<string, Promise<unknown>>()
        const args = {
          pageId: input.home ? f.home : undefined,
          pageType: input.pageType,
          locale: input.locale,
          slug: "different-draft",
          parentId,
          homePageId: f.home,
          cache,
        }
        expect((await checkPageAddress(ctx, args)).kind).toBe("free")
        const explicit = await checkPageAddress(ctx, {
          ...args,
          path: input.wanted,
        })
        expect(explicit).toMatchObject(
          input.home
            ? { kind: "free", path: "/" }
            : { kind: "taken", path: input.wanted, holder: { pageId: holder } }
        )
        const computedPath = await futurePageAddress(ctx, args)
        const computedSlugs =
          computedPath === "/"
            ? [args.slug]
            : [...computedPath!.matchAll(/\//g)].map((match) =>
                computedPath!.slice(match.index + 1)
              )
        expect(
          [...cache.keys()].filter((key) => key.startsWith("drafts:")).sort()
        ).toEqual(
          [...new Set([...computedSlugs, ...(input.home ? [] : [input.slug])])]
            .map((slug) => `drafts:${input.locale}:${slug}`)
            .sort()
        )
        const query = vi.spyOn(ctx.db, "query")
        const get = vi.spyOn(ctx.db, "get")
        try {
          await checkPageAddress(ctx, args)
          await checkPageAddress(ctx, { ...args, path: input.wanted })
          expect(query).not.toHaveBeenCalled()
          expect(get).not.toHaveBeenCalled()
        } finally {
          query.mockRestore()
          get.mockRestore()
        }
      })
    }
  )
  test.each(["en", "fr"] as const)(
    "History restore in %s keeps identifier and parent without a notice for the other language's conflict",
    async (locale) => {
      const other = locale === "en" ? "fr" : "en",
        f = await fixture()
      await f.t.run(async (ctx) => {
        const site = await ctx.db.query("siteSettings").unique()
        await ctx.db.patch("siteSettings", site!._id, {
          enabledLocales: ["en", "fr"],
        })
      })
      const create = (slug: string, parentId?: Id<"pages">) =>
        f.owner.mutation(api.cms.pages.create, {
          pageType: "page",
          status: "draft",
          slug,
          title: slug,
          parentId,
          content: {
            en: { title: slug, blocks: [] },
            fr: { title: slug, blocks: [] },
          },
        })
      const p = await create("p"),
        q = await create("q")
      for (const id of [p, q])
        for (const language of ["en", "fr"]) await f.publish(id, language)
      const a = await create("historical", p)
      async function save(
        slug: string,
        language: string,
        parentId?: Id<"pages">
      ) {
        const clocks = await f.clocks(a),
          state = clocks.locales.find((row) => row.locale === language)!
        await f.owner.mutation(api.cms.publication.saveEditorDraft, {
          pageId: a,
          expectedLifecycleGeneration: clocks.lifecycleGeneration,
          localized: {
            locale: language,
            slug,
            expectedGeneration: state.draftGeneration,
            draft: { pageType: "page", localized: { title: slug }, blocks: [] },
          },
          ...(parentId
            ? {
                shared: {
                  expectedGeneration: clocks.sharedDraftGeneration,
                  parentId,
                },
              }
            : {}),
        })
      }
      await save("fiche", other)
      const old = await f.publish(a, locale)
      await save("kept", locale, q)
      const holder = await create("fiche", p)
      await f.publish(holder, other)
      const clocks = await f.clocks(a),
        state = clocks.locales.find((row) => row.locale === locale)!
      const result = await f.owner.mutation(
        api.cms.publication.restoreSnapshotAsDraft,
        {
          pageId: a,
          locale,
          snapshotId: old.snapshotId,
          expectedDraftGeneration: state.draftGeneration,
          expectedSharedDraftGeneration: clocks.sharedDraftGeneration,
          expectedLifecycleGeneration: clocks.lifecycleGeneration,
          expectedPublicGeneration: state.publicGeneration,
          expectedReleaseGeneration: state.releaseGeneration,
        }
      )
      expect(result).not.toHaveProperty("addressNotices")
      const actual = await f.t.run(async (ctx) => ({
        shared: await ctx.db
          .query("pageSharedDrafts")
          .withIndex("by_pageId", (q) => q.eq("pageId", a))
          .unique(),
        draft: await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", a).eq("locale", locale)
          )
          .unique(),
      }))
      expect(actual.shared?.system.parentId).toBe(q)
      expect(actual.draft?.slug).toBe("kept")
    }
  )
})

describe("round4 durable allocation provenance", () => {
  const cases = (["editor", "locale"] as const).flatMap((writer) =>
    (["en", "fr"] as const).flatMap((locale) =>
      (
        [
          "typed unchanged",
          "generated unchanged",
          "omitted unchanged",
          "changed identifier",
          "changed away and back",
          "mismatched allocation",
        ] as const
      ).map((mode) => ({ writer, locale, mode }))
    )
  )
  async function allocatedFixture() {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const site = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", site._id, {
        enabledLocales: ["en", "fr"],
      })
    })
    const create = (slug: string, parentId?: Id<"pages">) =>
      f.owner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        slug,
        parentId,
        title: "Contact",
        content: {
          en: { title: "Contact", blocks: [] },
          fr: { title: "Contact", blocks: [] },
        },
      })
    const holder = await create("contact"),
      id = await create("contact")
    const rows = () =>
      f.t.run((ctx) =>
        ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", id))
          .take(3)
      )
    const save = async (
      writer: "editor" | "locale",
      locale: string,
      slug: string,
      addressIntent?: "typed" | "generated",
      parentId?: Id<"pages">
    ) => {
      const clocks = await f.clocks(id),
        state = clocks.locales.find((l) => l.locale === locale)!
      const draft = {
        pageType: "page" as const,
        localized: { title: "Contact", metaDescription: "Content-only update" },
        blocks: [],
      }
      return writer === "locale"
        ? f.owner.mutation(api.cms.publication.saveLocaleDraft, {
            pageId: id,
            locale,
            slug,
            addressIntent,
            draft,
            expectedDraftGeneration: state.draftGeneration,
            expectedLifecycleGeneration: clocks.lifecycleGeneration,
          })
        : f.owner.mutation(api.cms.publication.saveEditorDraft, {
            pageId: id,
            expectedLifecycleGeneration: clocks.lifecycleGeneration,
            localized: {
              locale,
              slug,
              addressIntent,
              draft,
              expectedGeneration: state.draftGeneration,
            },
            ...(parentId
              ? {
                  shared: {
                    parentId,
                    expectedGeneration: clocks.sharedDraftGeneration,
                  },
                }
              : {}),
          })
    }
    const reloaded = async (locale: string, slug: string, kept: boolean) => {
      const edit = await f.owner.query(api.cms.pages.getForEdit, { id })
      expect(edit?.page._id).toBe(id)
      const row = (await rows()).find((d) => d.locale === locale)!
      expect(row.slug).toBe(slug)
      const availability = await f.owner.query(
        api.cms.publication.addressAvailability,
        { pageId: id, locale }
      )
      const allocation = availability.entries.find(
        (e) => e.locale === locale
      )?.allocation
      if (kept) {
        expect(row.addressAllocation).toEqual({
          wantedSlug: "contact",
          allocatedSlug: "contact-2",
        })
        expect(allocation).toMatchObject({
          wantedSlug: "contact",
          allocatedSlug: "contact-2",
        })
      } else {
        expect(row.addressAllocation).toBeUndefined()
        expect(allocation).toBeUndefined()
      }
      return allocation
    }
    return { ...f, id, holder, create, rows, write: save, reloaded }
  }
  test.each(cases)(
    "$writer $locale $mode",
    async ({ writer, locale, mode }) => {
      const f = await allocatedFixture(),
        other = locale === "en" ? "fr" : "en"
      const untouched = (await f.rows()).find((d) => d.locale === other)
      if (mode === "mismatched allocation") {
        const row = (await f.rows()).find((d) => d.locale === locale)!
        await f.t.run((ctx) =>
          ctx.db.patch("pageLocaleDrafts", row._id, {
            addressAllocation: {
              wantedSlug: "contact",
              allocatedSlug: "stale-2",
            },
          })
        )
      }
      const changed =
        mode === "changed identifier" || mode === "changed away and back"
      const slug = changed ? "support" : "contact-2"
      const intent =
        mode === "generated unchanged"
          ? "generated"
          : mode === "omitted unchanged"
            ? undefined
            : "typed"
      await f.write(writer, locale, slug, intent)
      await f.reloaded(
        locale,
        slug,
        !changed && mode !== "mismatched allocation"
      )
      if (mode === "changed away and back") {
        await f.write(writer, locale, "contact-2", "typed")
        await f.reloaded(locale, "contact-2", false)
      }
      expect((await f.rows()).find((d) => d.locale === other)).toEqual(
        untouched
      )
      await f.reloaded(other, "contact-2", true)
    }
  )
  test.each(["en", "fr"] as const)(
    "target %s forced typed preserves unchanged allocation",
    async (locale) => {
      const f = await allocatedFixture(),
        source = locale === "en" ? "fr" : "en"
      await f.t.run(async (ctx) => {
        const site = (await ctx.db.query("siteSettings").unique())!
        await ctx.db.patch("siteSettings", site._id, {
          defaultLocale: source,
          enabledLocales: [source],
        })
        const owner = (await ctx.db
          .query("cmsOwner")
          .withIndex("by_key", (q) => q.eq("key", "owner"))
          .unique())!
        const transition = await ctx.db.insert("siteLanguageTransitions", {
          mode: "replace_content",
          sourceLocale: source,
          targetLocale: locale,
          phase: "preparing",
          generation: 1,
          startAuthorityVersion: 1,
          startSettingsUpdatedAt: 1,
          shortPath: false,
          sourcePublicSetVersion: 0,
          preparedSetVersion: 0,
          pageCount: 1,
          targetCount: 1,
          withdrawCount: 0,
          redirectCount: 0,
          unresolvedCount: 0,
          blockedCount: 0,
          targetDrafts: "retained",
          attribution: {
            kind: "owner",
            ownerId: owner._id,
            authId: owner.authId,
            tokenIdentifier: owner.tokenIdentifier,
          },
          createdAt: 1,
          updatedAt: 1,
        })
        await ctx.db.insert("siteLanguageAuthority", {
          key: "site-language-v1",
          currentLocale: source,
          version: 1,
          activeTransitionId: transition,
          updatedAt: 1,
        })
      })
      const before = (await f.rows()).find((d) => d.locale === source)
      await f.write("locale", locale, "contact-2", "generated")
      await f.reloaded(locale, "contact-2", true)
      expect((await f.rows()).find((d) => d.locale === source)).toEqual(before)
      await f.reloaded(source, "contact-2", true)
    }
  )
  test.each(
    (["en", "fr"] as const).flatMap((locale) =>
      [false, true].map((collision) => ({ locale, collision }))
    )
  )(
    "parent change $locale collision=$collision retains existing refusal and clear rules",
    async ({ locale, collision }) => {
      const f = await allocatedFixture(),
        parent = await f.create("folder")
      await f.publish(parent, "en")
      await f.publish(parent, "fr")
      if (collision) await f.create("contact-2", parent)
      const before = await f.rows()
      if (collision) {
        await expect(
          f.write("editor", locale, "contact-2", "typed", parent)
        ).rejects.toThrow("PAGE_PARENT_ADDRESS_TAKEN")
        expect(await f.rows()).toEqual(before)
      } else await f.write("editor", locale, "contact-2", "typed", parent)
      await f.reloaded(locale, "contact-2", collision)
      await f.reloaded(locale === "en" ? "fr" : "en", "contact-2", true)
    }
  )
})

describe("unique page address: transactional policies", () => {
  test("a conflicting shared-only parent move refuses before changing clocks", async () => {
    const f = await fixture(), parent = await f.create("p")
    await f.publish(parent)
    const b = await f.create("a", parent), a = await f.create("a")
    await f.publish(b)
    await f.publish(a)
    const before = await f.clocks(a)
    const warning = await f.owner.query(api.cms.publication.addressAvailability, {
      pageId: a, locale: "en", parentId: parent,
    })
    expect(warning.entries[0]?.check).toMatchObject({ kind: "taken", holder: { pageId: b } })
    await expect(f.move(a, { parentId: parent })).rejects.toThrow("PAGE_PARENT_ADDRESS_TAKEN")
    expect(await f.clocks(a)).toEqual(before)
  })

  test("number create, retain allocation provenance, refuse typed, generate linked", async () => {
    const f = await fixture(),
      first = await f.create("contact"),
      second = await f.create("contact")
    const projected = await f.owner.query(api.cms.pages.getForEdit, {
      id: second,
    })
    expect(projected?.page.slug).toBe("contact-2")
    const notice = await f.owner.query(
      api.cms.publication.addressAvailability,
      { pageId: second, locale: "en" }
    )
    expect(notice.entries[0]?.allocation).toMatchObject({
      wantedSlug: "contact",
      allocatedSlug: "contact-2",
      check: { holder: { pageId: first } },
    })
    await expect(f.save(second, "contact")).rejects.toThrow(
      "PAGE_ADDRESS_TAKEN"
    )
    await f.save(second, "contact", { addressIntent: "generated" })
    expect(
      (await f.owner.query(api.cms.pages.getForEdit, { id: second }))?.page.slug
    ).toBe("contact-2")
    await f.save(second, "support", { addressIntent: "typed" })
    expect(
      (
        await f.owner.query(api.cms.publication.addressAvailability, {
          pageId: second,
          locale: "en",
        })
      ).entries[0]?.allocation
    ).toBeUndefined()
  })
  test("live and saved draft paths both block, own paths never conflict", async () => {
    const f = await fixture(),
      a = await f.create("old")
    await f.publish(a)
    await f.save(a, "next")
    expect(
      (
        await f.owner.query(api.cms.pages.getForEdit, {
          id: await f.create("old"),
        })
      )?.page.slug
    ).toBe("old-2")
    expect(
      (
        await f.owner.query(api.cms.pages.getForEdit, {
          id: await f.create("next"),
        })
      )?.page.slug
    ).toBe("next-2")
    await f.save(a, "old")
  })
  test("same identifier is allowed under different published parents; shared move refuses atomically", async () => {
    const f = await fixture(),
      p = await f.create("p"),
      q = await f.create("q")
    await f.publish(p)
    await f.publish(q)
    await f.create("contact", p)
    const b = await f.create("contact", q)
    const before = await f.owner.query(api.cms.pages.getForEdit, { id: b })
    await expect(
      f.save(b, "contact", { parentId: p, title: "not saved" })
    ).rejects.toThrow("PAGE_PARENT_ADDRESS_TAKEN")
    expect(await f.owner.query(api.cms.pages.getForEdit, { id: b })).toEqual(
      before
    )
  })
  test("legacy duplicate does not block unrelated content save but Publish refuses", async () => {
    const f = await fixture(),
      a = await f.create("a"),
      b = await f.create("b")
    await f.t.run(async (ctx) => {
      const row = await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", b).eq("locale", "en")
        )
        .unique()
      await ctx.db.patch("pageLocaleDrafts", row!._id, { slug: "a" })
    })
    await f.save(b, "a", { title: "title-only edit" })
    await expect(f.publish(b)).rejects.toThrow("PUBLISHED_LOCALE_ROUTE_TAKEN")
    expect(
      (await f.owner.query(api.cms.pages.getForEdit, { id: a }))?.page.slug
    ).toBe("a")
  })
  test("archives hold, trash frees, conflicting restore is unpublished and numbered", async () => {
    const f = await fixture(),
      a = await f.create("events")
    await f.publish(a)
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const b = await f.create("events")
    expect(
      (await f.owner.query(api.cms.pages.getForEdit, { id: b }))?.page.slug
    ).toBe("events-2")
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 2,
    })
    const c = await f.create("events")
    await f.publish(c)
    expect(
      await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        locale: "en",
        path: "/events",
        languageVersion: 0,
      })
    ).toBe(c)
    const restored = await f.owner.mutation(
      api.cms.publication.restoreSoftDeletedPage,
      { pageId: a, expectedLifecycleGeneration: 3 }
    )
    expect(restored.addressNotices?.[0]).toMatchObject({
      oldPath: "/events",
      newPath: "/events-3",
    })
    expect((await f.clocks(a)).locales[0]?.state).toBe("draft")
  })
  test("archived holder reports the verified French frozen title without a locale draft", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const site = await ctx.db.query("siteSettings").unique()
      await ctx.db.patch("siteSettings", site!._id, {
        enabledLocales: ["en", "fr"],
      })
    })
    const a = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "localized-holder",
      title: "English title",
      content: {
        en: { title: "English title", blocks: [] },
        fr: { title: "Titre français conservé", blocks: [] },
      },
    })
    await f.publish(a, "fr")
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const check = await f.t.run((ctx) =>
      checkPageAddress(ctx, {
        pageType: "page",
        locale: "fr",
        slug: "localized-holder",
      })
    )
    expect(check).toMatchObject({
      kind: "archived",
      holder: { pageId: a, title: "Titre français conservé" },
    })
    expect(
      await f.t.run((ctx) =>
        ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", a).eq("locale", "fr")
          )
          .take(2)
      )
    ).toEqual([])
  })
  test("parent republish checks published direct children before any selection", async () => {
    const f = await fixture(),
      p = await f.create("products")
    await f.publish(p)
    const child = await f.create("cards", p)
    await f.publish(child)
    // A legacy route holder represents an already live cross-type/path conflict.
    const holder = await f.create("holder")
    await f.publish(holder)
    await f.t.run(async (ctx) => {
      const row = await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", holder).eq("locale", "en")
        )
        .unique()
      await ctx.db.patch("pageLocalePublicationStates", row!._id, {
        currentPath: "/shop/cards",
      })
    })
    await f.save(p, "shop")
    const before = await f.clocks(p)
    await expect(f.publish(p)).rejects.toThrow("PUBLISHED_CHILD_ROUTE_TAKEN")
    expect(await f.clocks(p)).toEqual(before)
  })
  test("query authenticates before returning holder details", async () => {
    const f = await fixture(),
      a = await f.create("a")
    await expect(
      f.t.query(api.cms.publication.addressAvailability, {
        pageId: a,
        locale: "en",
        slug: "home",
      })
    ).rejects.toThrow("UNAUTHENTICATED")
  })
  // The word of a type is open: see pageAtTypeAddress.types.test.ts.
  test.each(["admin", "setup", "sign-in", "api", "fr"])(
    "reserved first segment %s numbers on create and refuses typed",
    async (slug) => {
      const f = await fixture(),
        a = await f.create(slug)
      expect(
        (await f.owner.query(api.cms.pages.getForEdit, { id: a }))?.page.slug
      ).toBe(`${slug}-2`)
      await expect(f.save(a, slug)).rejects.toThrow(
        slug === "fr"
          ? "LANGUAGE_LOCALE_PREFIX_RESERVED"
          : "PAGE_ADDRESS_SYSTEM_RESERVED"
      )
    }
  )
  test("100-row bucket/route caps fail closed, including filtered trash", async () => {
    const f = await fixture(),
      a = await f.create("taken")
    await f.t.run(async (ctx) => {
      const row = await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", a).eq("locale", "en")
        )
        .unique()
      for (let i = 0; i < 100; i++) {
        const { _id, _creationTime, ...copy } = row!
        void _id
        void _creationTime
        await ctx.db.insert("pageLocaleDrafts", copy)
      }
    })
    await expect(f.create("taken")).rejects.toThrow("PAGE_ADDRESS_LOOKUP_LIMIT")
    await f.t.run(async (ctx) => {
      for (let i = 0; i < 101; i++)
        await ctx.db.insert("pageLocalePublicationStates", {
          pageId: a,
          locale: "en",
          currentPath: "/overflow",
          draftGeneration: 1,
          publicGeneration: 0,
          releaseGeneration: 0,
          hasCurrentSnapshot: false,
          updatedAt: 1,
        })
      expect(await readLiveAddressRows(ctx, "en", "/overflow")).toBeNull()
    })
  })
  test("numbering exhausts at -50, does not loop", async () => {
    const f = await fixture()
    for (let i = 1; i <= 50; i++) await f.create(i === 1 ? "x" : `x-${i}`)
    await expect(
      f.t.run((ctx) =>
        allocatePageAddress(ctx, { pageType: "page", locale: "en", slug: "x" })
      )
    ).rejects.toThrow("PAGE_ADDRESS_LOOKUP_LIMIT")
  })
  test("all routable types without a prefix share one comparison", async () => {
    const f = await fixture(),
      p = await f.create("parent")
    await f.publish(p)
    await f.t.run(async (ctx) => {
      for (const type of ["page"])
        expect(
          await futurePageAddress(ctx, {
            pageType: type,
            locale: "en",
            slug: "same",
            parentId: p,
          })
        ).toBe("/parent/same")
    })
  })
  test("stale availability never authorizes a Save after another writer claims it", async () => {
    const f = await fixture(),
      b = await f.create("b")
    expect(
      (
        await f.owner.query(api.cms.publication.addressAvailability, {
          pageId: b,
          locale: "en",
          slug: "new",
        })
      ).entries[0]?.check.kind
    ).toBe("free")
    await f.create("new")
    const before = await f.owner.query(api.cms.pages.getForEdit, { id: b })
    await expect(f.save(b, "new", { title: "unsaved title" })).rejects.toThrow(
      "PAGE_ADDRESS_TAKEN"
    )
    expect(await f.owner.query(api.cms.pages.getForEdit, { id: b })).toEqual(
      before
    )
  })
  test("released former claims stay released; history retains current parent and identifier", async () => {
    const f = await fixture(),
      parent = await f.create("services")
    await f.publish(parent)
    const a = await f.create("contact"),
      first = await f.publish(a)
    await f.save(a, "contact", { parentId: parent })
    await f.publish(a)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const other = await f.create("contact")
    await f.publish(other)
    await f.owner.mutation(api.cms.publication.restoreSoftDeletedPage, {
      pageId: a,
      expectedLifecycleGeneration: 2,
    })
    const released = await f.t.run((ctx) =>
      ctx.db
        .query("pageHistoricalLocaleRoutes")
        .withIndex("by_locale_and_fromPath", (q) =>
          q.eq("locale", "en").eq("fromPath", "/contact")
        )
        .take(2)
    )
    expect(released.find((row) => row.pageId === a)?.releasedAt).toEqual(
      expect.any(Number)
    )
    const p = await f.clocks(a),
      l = p.locales[0]!
    const result = await f.owner.mutation(
      api.cms.publication.restoreSnapshotAsDraft,
      {
        pageId: a,
        locale: "en",
        snapshotId: first.snapshotId,
        expectedDraftGeneration: l.draftGeneration,
        expectedSharedDraftGeneration: p.sharedDraftGeneration,
        expectedLifecycleGeneration: p.lifecycleGeneration,
        expectedPublicGeneration: l.publicGeneration,
        expectedReleaseGeneration: l.releaseGeneration,
      }
    )
    expect(result.addressNotices).toBeUndefined()
    expect(
      (await f.owner.query(api.cms.pages.getForEdit, { id: a }))?.page.parentId
    ).toBe(parent)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: other,
      expectedLifecycleGeneration: 1,
    })
    expect(
      (
        await f.owner.query(api.cms.pages.getForEdit, {
          id: await f.create("contact"),
        })
      )?.page.slug
    ).toBe("contact")
  })
  test("trash restore withdraws both languages even when only one address was reused", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const site = await ctx.db.query("siteSettings").unique()
      await ctx.db.patch("siteSettings", site!._id, {
        enabledLocales: ["en", "fr"],
      })
    })
    const a = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "events",
      title: "Events",
      content: {
        en: { title: "Events", blocks: [] },
        fr: { title: "Événements", blocks: [] },
      },
    })
    await f.publish(a)
    await f.publish(a, "fr")
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const other = await f.create("events")
    await f.publish(other)
    const before = await f.t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", a).eq("locale", "fr")
        )
        .unique()
    )
    await f.owner.mutation(api.cms.publication.restoreSoftDeletedPage, {
      pageId: a,
      expectedLifecycleGeneration: 2,
    })
    const after = await f.clocks(a)
    expect(after.locales.find((l) => l.locale === "en")?.state).toBe("draft")
    const afterFr = await f.t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", a).eq("locale", "fr")
        )
        .unique()
    )
    expect(afterFr?.hasCurrentSnapshot).toBe(false)
    expect(afterFr?.publicGeneration).toBe(before!.publicGeneration + 1)
    expect(afterFr?.draftBaseSnapshotId).toBe(before!.draftBaseSnapshotId)
  })
  test("trash restore withdraws publication when only its draft address is reused", async () => {
    const f = await fixture()
    const a = await f.create("events")
    await f.publish(a)
    await f.save(a, "agenda")
    const stateOf = (locale: string) =>
      f.t.run((ctx) =>
        ctx.db
          .query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", a).eq("locale", locale)
          )
          .unique()
      )
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const before = (await stateOf("en"))!
    expect(before.hasCurrentSnapshot).toBe(true)
    const other = await f.create("agenda")
    const restored = await f.owner.mutation(
      api.cms.publication.restoreSoftDeletedPage,
      { pageId: a, expectedLifecycleGeneration: 2 }
    )
    expect(
      await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        locale: "en",
        path: "/events",
        languageVersion: 0,
      })
    ).toBeNull()
    const after = (await stateOf("en"))!
    expect(after.hasCurrentSnapshot).toBe(false)
    expect(after.currentSnapshotId).toBeUndefined()
    expect(after.currentPath).toBeUndefined()
    expect(after.publicGeneration).toBe(before.publicGeneration + 1)
    expect(after.draftGeneration).toBeGreaterThan(before.draftGeneration)
    expect(restored.addressNotices).toHaveLength(1)
    expect(restored.addressNotices?.[0]).toMatchObject({
      locale: "en",
      oldPath: "/agenda",
      newPath: "/agenda-2",
      check: { holder: { pageId: other } },
    })
    const draft = await f.t.run((ctx) =>
      ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", a).eq("locale", "en")
        )
        .unique()
    )
    expect(draft?.slug).toBe("agenda-2")
  })
  test("archived trash restore returns an active draft when its live address is free", async () => {
    const f = await fixture()
    const a = await f.create("events")
    await f.publish(a)
    await f.save(a, "agenda")
    const stateOf = (locale: string) =>
      f.t.run((ctx) =>
        ctx.db
          .query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", a).eq("locale", locale)
          )
          .unique()
      )
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 2,
    })
    const before = (await stateOf("en"))!
    expect(before.hasCurrentSnapshot).toBe(true)
    await f.create("agenda")
    const restored = await f.owner.mutation(
      api.cms.publication.restoreSoftDeletedPage,
      { pageId: a, expectedLifecycleGeneration: 3 }
    )
    const pageState = await f.t.run((ctx) =>
      ctx.db
        .query("pagePublicationPageStates")
        .withIndex("by_pageId", (q) => q.eq("pageId", a))
        .unique()
    )
    expect(pageState?.lifecycleState).toBe("active")
    expect(restored.addressNotices).toHaveLength(1)
    expect(restored.addressNotices?.[0]).toMatchObject({
      locale: "en",
      oldPath: "/agenda",
    })
    const after = (await stateOf("en"))!
    expect(after.hasCurrentSnapshot).toBe(false)
    expect(after.currentSnapshotId).toBeUndefined()
    expect(after.currentPath).toBeUndefined()
    expect(after.publicGeneration).toBe(before.publicGeneration + 1)
    const draft = await f.t.run((ctx) =>
      ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", a).eq("locale", "en")
        )
        .unique()
    )
    expect(draft?.slug).toBe("agenda-2")
    const resolveEvents = () =>
      f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        locale: "en",
        path: "/events",
        languageVersion: 0,
      })
    expect(await resolveEvents()).toBeNull()
    await f.publish(a)
    expect(await resolveEvents()).toBeNull()
  })
  test("archived trash restore releases the old live address", async () => {
    const f = await fixture()
    const a = await f.create("events")
    await f.publish(a)
    await f.save(a, "agenda")
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 2,
    })
    await f.create("agenda")
    const restored = await f.owner.mutation(
      api.cms.publication.restoreSoftDeletedPage,
      { pageId: a, expectedLifecycleGeneration: 3 }
    )
    expect(restored.lifecycleGeneration).toBe(4)
    const third = await f.create("events")
    expect(
      (await f.owner.query(api.cms.pages.getForEdit, { id: third }))?.page.slug
    ).toBe("events")
    await f.publish(third)
    expect(
      await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        locale: "en", path: "/events", languageVersion: 0,
      })
    ).toBe(third)
  })
  test("trash restore withdraws both languages with draft and live address conflicts", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const site = await ctx.db.query("siteSettings").unique()
      await ctx.db.patch("siteSettings", site!._id, {
        enabledLocales: ["en", "fr"],
      })
    })
    const a = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "events",
      title: "Events",
      content: {
        en: { title: "Events", blocks: [] },
        fr: { title: "Événements", blocks: [] },
      },
    })
    await f.publish(a)
    await f.publish(a, "fr")
    await f.save(a, "agenda")
    const stateOf = (locale: string) =>
      f.t.run((ctx) =>
        ctx.db
          .query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", a).eq("locale", locale)
          )
          .unique()
      )
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: a,
      expectedLifecycleGeneration: 1,
    })
    const beforeEn = (await stateOf("en"))!
    // The other page: en address /agenda (reuses A's draft address) and
    // fr address /events published (reuses A's live French address).
    const other = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "agenda",
      title: "Agenda",
      content: {
        en: { title: "Agenda", blocks: [] },
        fr: { title: "Agenda", blocks: [] },
      },
    })
    const op = await f.clocks(other)
    const ofr = op.locales.find((l) => l.locale === "fr")!
    await f.owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId: other,
      expectedLifecycleGeneration: op.lifecycleGeneration,
      localized: {
        locale: "fr",
        slug: "events",
        expectedGeneration: ofr.draftGeneration,
        draft: {
          pageType: "page",
          localized: { title: "Agenda" },
          blocks: [],
        },
      },
    })
    await f.publish(other, "fr")
    const restored = await f.owner.mutation(
      api.cms.publication.restoreSoftDeletedPage,
      { pageId: a, expectedLifecycleGeneration: 2 }
    )
    const afterEn = (await stateOf("en"))!
    expect(afterEn.hasCurrentSnapshot).toBe(false)
    expect(afterEn.currentSnapshotId).toBeUndefined()
    expect(afterEn.publicGeneration).toBe(beforeEn.publicGeneration + 1)
    const afterFr = (await stateOf("fr"))!
    expect(afterFr.hasCurrentSnapshot).toBe(false)
    const en = restored.addressNotices?.find((n) => n.locale === "en")
    const fr = restored.addressNotices?.find((n) => n.locale === "fr")
    expect(en).toMatchObject({ oldPath: "/agenda" })
    expect(fr).toBeDefined()
    expect(fr).not.toHaveProperty("kept")
  })
  test.each([
    "loose text beside blocks",
    "nested lists and trailing words",
    "Word paragraph with bold text",
    "Google Docs paragraph and link",
    "first paragraph",
    "last paragraph",
    "nonbreaking space: A\u00a0B",
    'plain JSON {"page":true} and Markdown **text**',
  ])(
    "round trip preserves every word and mark: %s",
    blockProfile(["rich-text"]),
    async (words) => {
      const f = await fixture(),
        a = await f.create("round-trip")
      async function write(href: string) {
        const p = await f.clocks(a),
          l = p.locales[0]!
        return f.owner.mutation(api.cms.publication.saveEditorDraft, {
          pageId: a,
          expectedLifecycleGeneration: p.lifecycleGeneration,
          localized: {
            locale: "en",
            slug: "round-trip",
            expectedGeneration: l.draftGeneration,
            draft: {
              pageType: "page",
              localized: { title: "Round trip" },
              blocks: [
                {
                  id: "body-1",
                  type: "rich-text",
                  enabled: true,
                  primary: {
                    body: JSON.stringify({
                      type: "doc",
                      content: [
                        {
                          type: "paragraph",
                          content: [
                            {
                              type: "text",
                              text: words,
                              marks: [
                                { type: "bold" },
                                { type: "link", attrs: { href } },
                              ],
                            },
                          ],
                        },
                        { type: "paragraph" },
                      ],
                    }),
                  },
                },
              ],
            },
          },
        })
      }
      await write("/first")
      const before = (await f.owner.query(api.cms.pages.getForEdit, { id: a }))!
        .page.content
      await write("/first")
      expect(
        (await f.owner.query(api.cms.pages.getForEdit, { id: a }))!.page.content
      ).toEqual(before)
      await write("/changed")
      const after = JSON.stringify(
        (await f.owner.query(api.cms.pages.getForEdit, { id: a }))!.page.content
      )
      expect(after).toContain("/changed")
      expect(after).toContain("bold")
      expect(after).toContain("body-1")
      const localized = (await f.owner.query(api.cms.pages.getForEdit, {
        id: a,
      }))!.page.content!.en!
      if (!("blocks" in localized))
        throw new Error("Expected the page block body")
      const loaded = currentBlocks(localized.blocks, "en")
      const body = JSON.parse(
        (loaded[0] as { primary: { body: string } }).primary.body
      ) as { content: Array<{ content?: Array<{ text: string }> }> }
      expect(
        body.content
          .flatMap((p) => p.content ?? [])
          .map((t) => t.text)
          .join(" ")
      ).toBe(words)
    }
  )
})

type LiteralSplit = {
  slug: string
  parent?: string
  type?: "page"
}
type LiteralSplitCase = {
  name: string
  locale: "en" | "fr"
  paths: readonly [string, string]
  shapes: readonly [LiteralSplit, LiteralSplit]
  control?: "home" | "different" | "override"
}
const literalSplitCases: LiteralSplitCase[] = [
  {
    name: "root vs parent",
    locale: "en",
    paths: ["/section/item", "/section/item"],
    shapes: [{ slug: "section/item" }, { slug: "item", parent: "/section" }],
  },
  {
    name: "depth two",
    locale: "en",
    paths: ["/a/b/c", "/a/b/c"],
    shapes: [
      { slug: "b/c", parent: "/a" },
      { slug: "c", parent: "/a/b" },
    ],
  },
  {
    name: "French locale-relative",
    locale: "fr",
    paths: ["/section/fiche", "/section/fiche"],
    shapes: [{ slug: "section/fiche" }, { slug: "fiche", parent: "/section" }],
  },
  {
    // A page under the Home page is "/item", never "//item", so the
    // literal "//item" now needs the leading slash in both identifiers.
    name: "leading slash",
    locale: "en",
    paths: ["//item", "//item"],
    shapes: [{ slug: "/item" }, { slug: "/item", parent: "/" }],
  },
  {
    name: "home parent and root",
    locale: "en",
    paths: ["/item", "/item"],
    shapes: [{ slug: "item" }, { slug: "item", parent: "/" }],
  },
  {
    name: "trailing slash",
    locale: "en",
    paths: ["/section/item/", "/section/item/"],
    shapes: [{ slug: "section/item/" }, { slug: "item/", parent: "/section" }],
  },
  {
    name: "doubled slash",
    locale: "en",
    paths: ["/a//b/", "/a//b/"],
    shapes: [{ slug: "a//b/" }, { slug: "/b/", parent: "/a" }],
  },
  {
    name: "parent republish override",
    locale: "en",
    paths: ["/proposed/item", "/proposed/item"],
    shapes: [{ slug: "proposed/item" }, { slug: "item", parent: "/before" }],
    control: "override",
  },
  {
    name: "identifier exceeds parent depth",
    locale: "en",
    paths: [
      "/one/two/three/four/five/six/seven/item",
      "/one/two/three/four/five/six/seven/item",
    ],
    shapes: [
      { slug: "one/two/three/four/five/six/seven/item" },
      { slug: "two/three/four/five/six/seven/item", parent: "/one" },
    ],
  },
  {
    name: "home identity and self",
    locale: "en",
    paths: ["/", "/"],
    shapes: [{ slug: "home" }, { slug: "home/next" }],
    control: "home",
  },
  {
    name: "same suffix different full path",
    locale: "en",
    paths: ["/one/item", "/two/item"],
    shapes: [
      { slug: "item", parent: "/one" },
      { slug: "item", parent: "/two" },
    ],
    control: "different",
  },
]
async function literalSplitFixture(locale: "en" | "fr") {
  const f = await fixture()
  if (locale === "fr")
    await f.t.run(async (ctx) => {
      const settings = await ctx.db.query("siteSettings").unique()
      await ctx.db.patch("siteSettings", settings!._id, {
        enabledLocales: ["en", "fr"],
      })
    })
  const parents = new Map<string, Id<"pages">>()
  async function parent(path?: string): Promise<Id<"pages"> | undefined> {
    if (!path) return undefined
    if (parents.has(path)) return parents.get(path)!
    if (path === "/") {
      await f.publish(f.home, locale)
      parents.set(path, f.home)
      return f.home
    }
    const split = path.lastIndexOf("/")
    const parentId = split > 0 ? await parent(path.slice(0, split)) : undefined
    const id = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: path.slice(split + 1),
      title: "Parent",
      parentId,
      content: { [locale]: { title: "Parent", blocks: [] } },
    })
    await f.publish(id, locale)
    parents.set(path, id)
    return id
  }
  async function create(shape: LiteralSplit, slug = shape.slug) {
    return f.owner.mutation(api.cms.pages.create, {
      pageType: shape.type ?? "page",
      status: "draft",
      slug,
      title: "Split page",
      parentId: await parent(shape.parent),
      content: { [locale]: { title: "Split page", blocks: [] } },
    })
  }
  async function save(id: Id<"pages">, shape: LiteralSplit, slug = shape.slug) {
    const p = await f.clocks(id),
      state = p.locales.find((row) => row.locale === locale)!
    return f.owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId: id,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      localized: {
        locale,
        slug,
        addressIntent: "typed",
        expectedGeneration: state.draftGeneration,
        draft: {
          pageType: shape.type ?? "page",
          localized: { title: "Split page" },
          blocks: [],
        },
      },
    })
  }
  const availability = (id: Id<"pages">, slug: string) =>
    f.owner.query(api.cms.publication.addressAvailability, {
      pageId: id,
      locale,
      slug,
    })
  const state = (id: Id<"pages">) =>
    f.t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", id).eq("locale", locale)
        )
        .unique()
    )
  return {
    ...f,
    parent,
    createShape: create,
    saveShape: save,
    availability,
    localeState: state,
  }
}

describe("review round2 literal address split class", () => {
  test.each(
    literalSplitCases.flatMap((input) =>
      ([0, 1] as const).map((first) => ({ ...input, first }))
    )
  )(
    "$name preserves holder side $first through availability, Save and explicit restore",
    async (input) => {
      const first = input.shapes[input.first],
        secondIndex = input.first === 0 ? 1 : 0,
        second = input.shapes[secondIndex]
      const f = await literalSplitFixture(input.locale)
      if (input.control === "home") {
        await f.create("home")
        expect(
          (await f.availability(f.home, second.slug)).entries[0]?.check
        ).toMatchObject({ kind: "free", path: "/" })
        await f.saveShape(f.home, second)
        await f.t.run(async (ctx) => {
          expect(
            await checkPageAddress(ctx, {
              pageId: f.home,
              pageType: "page",
              locale: input.locale,
              slug: second.slug,
              homePageId: f.home,
              path: "/",
            })
          ).toMatchObject({ kind: "free", path: "/" })
        })
        return
      }
      if (input.control === "override") {
        const parentId = await f.parent(
          input.first === 0 ? "/before" : "/proposed"
        )
        const child = await f.createShape({
          slug: "item",
          parent: input.first === 0 ? "/before" : "/proposed",
        })
        await f.publish(child)
        if (input.first === 0) {
          const holder = await f.createShape(first)
          expect(
            (await f.availability(parentId!, "proposed")).entries[0]?.check.kind
          ).toBe("free")
          await f.saveShape(parentId!, { slug: "proposed" })
          await f.t.run(async (ctx) => {
            expect(
              await checkPageAddress(ctx, {
                pageId: child,
                pageType: "page",
                locale: "en",
                slug: "item",
                parentId,
                parentPathOverride: { pageId: parentId!, path: "/proposed" },
                homePageId: f.home,
              })
            ).toMatchObject({
              kind: "taken",
              path: "/proposed/item",
              holder: { pageId: holder },
            })
          })
          await expect(f.publish(parentId!)).rejects.toThrow(
            "PUBLISHED_CHILD_ROUTE_TAKEN"
          )
          expect((await f.localeState(parentId!))?.currentPath).toBe("/before")
          await f.publish(holder)
        } else {
          const candidate = await f.createShape({ slug: "neutral" })
          expect(
            (await f.availability(candidate, "proposed/item")).entries[0]?.check
          ).toMatchObject({ kind: "taken", holder: { pageId: child } })
          // Save cleans the newly typed value; the literal old route stays held.
          await expect(
            f.saveShape(candidate, { slug: "proposed/item" })
          ).resolves.toHaveProperty("slug", "proposeditem")
          await f.publish(parentId!)
          expect((await f.localeState(child))?.currentPath).toBe(
            "/proposed/item"
          )
        }
        return
      }
      await f.parent(first.parent)
      await f.parent(second.parent)
      const wantedPath = input.paths[secondIndex]
      const cache = new Map<string, Promise<unknown>>()
      await f.t.run(async (ctx) => {
        expect(
          (
            await checkPageAddress(ctx, {
              pageType: second.type ?? "page",
              locale: input.locale,
              slug: "unrelated",
              homePageId: f.home,
              path: wantedPath,
              cache,
            })
          ).kind
        ).toBe("free")
      })
      const holder = await f.createShape(first),
        neutral = "neutral-candidate",
        candidate = await f.createShape(second, neutral)
      const collision = input.control !== "different"
      expect(
        (await f.availability(candidate, second.slug)).entries[0]?.check
      ).toMatchObject(
        collision
          ? { kind: "taken", path: wantedPath, holder: { pageId: holder } }
          : { kind: "free", path: wantedPath }
      )
      await f.t.run(async (ctx) => {
        expect(
          await checkPageAddress(ctx, {
            pageId: candidate,
            pageType: second.type ?? "page",
            locale: input.locale,
            slug: "unrelated",
            homePageId: f.home,
            path: wantedPath,
          })
        ).toMatchObject(
          collision
            ? { kind: "taken", holder: { pageId: holder } }
            : { kind: "free" }
        )
      })
      const savedSlug = normalizePageSlugForSave(second.slug, "typed", neutral)
      const savedParent = await f.parent(second.parent)
      const savedPath = await f.t.run((ctx) => futurePageAddress(ctx, {
        pageId: candidate,
        pageType: second.type ?? "page",
        locale: input.locale,
        slug: savedSlug,
        parentId: savedParent,
        homePageId: f.home,
      }))
      if (collision && savedPath === wantedPath) {
        await expect(f.saveShape(candidate, second)).rejects.toThrow(
          "PAGE_ADDRESS_TAKEN"
        )
        const draft = await f.t.run((ctx) =>
          ctx.db
            .query("pageLocaleDrafts")
            .withIndex("by_pageId_and_locale", (q) =>
              q.eq("pageId", candidate).eq("locale", input.locale)
            )
            .unique()
        )
        expect(draft?.slug).toBe(neutral)
      } else {
        await f.saveShape(candidate, second)
        const draft = await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", candidate).eq("locale", input.locale))
          .unique())
        expect(draft?.slug).toBe(savedSlug)
      }
      await f.publish(holder, input.locale)
      expect((await f.localeState(holder))?.currentPath).toBe(
        input.paths[input.first]
      )
      if (!collision) await f.publish(candidate, input.locale)

      for (const kind of ["retained-current", "former"] as const) {
        const r = await literalSplitFixture(input.locale)
        await r.parent(first.parent)
        await r.parent(second.parent)
        const restored = await r.createShape(second)
        await r.publish(restored, input.locale)
        await r.saveShape(restored, second, "new-draft")
        if (kind === "former") await r.publish(restored, input.locale)
        await r.owner.mutation(api.cms.publication.softDeletePage, {
          pageId: restored,
          expectedLifecycleGeneration: 1,
        })
        const existing = await r.createShape(first)
        const result = await r.owner.mutation(
          api.cms.publication.restoreSoftDeletedPage,
          { pageId: restored, expectedLifecycleGeneration: 2 }
        )
        if (collision && kind === "retained-current") {
          // The conflicting old live path is withdrawn, not reclaimed.
          expect(result.addressNotices).toBeUndefined()
          expect((await r.localeState(restored))?.hasCurrentSnapshot).toBe(
            false
          )
        } else if (kind === "former") {
          const former = await r.t.run((ctx) =>
            ctx.db
              .query("pageHistoricalLocaleRoutes")
              .withIndex("by_pageId_and_locale", (q) =>
                q.eq("pageId", restored).eq("locale", input.locale)
              )
              .unique()
          )
          expect(former?.fromPath).toBe(wantedPath)
          if (collision) expect(former?.releasedAt).toEqual(expect.any(Number))
          else expect(former?.releasedAt).toBeUndefined()
        } else {
          expect(result.addressNotices).toBeUndefined()
          expect((await r.localeState(restored))?.hasCurrentSnapshot).toBe(false)
        }
        await r.publish(existing, input.locale)
        expect((await r.localeState(existing))?.currentPath).toBe(
          input.paths[input.first]
        )
      }
      expect(
        [...cache.keys()].filter((key) => key.startsWith("drafts:")).sort()
      ).toEqual(
        [...wantedPath.matchAll(/\//g)]
          .map(
            (match) =>
              `drafts:${input.locale}:${wantedPath.slice(match.index + 1)}`
          )
          .sort()
      )
    }
  )
})

describe("old reference rows must not block address change or withdraw", () => {
  // Copies one real ancestry row targeting `target`, N times, as `sourceKind`.
  async function inflate(
    f: Awaited<ReturnType<typeof fixture>>,
    target: Id<"pages">,
    sourceKind: "candidate" | "current_public",
    count: number
  ) {
    await f.t.run(async (ctx) => {
      const rows = await ctx.db
        .query("pagePublicationDocumentReferences")
        .withIndex("by_targetId_and_sourceKind_and_locale", (q) => q.eq("targetId", target))
        .take(50)
      const { _id, _creationTime, ...row } = rows.find(
        (r) => r.referenceKind === "ancestry" && r.sourceKind === sourceKind
      )!
      void _id
      void _creationTime
      for (let i = 0; i < count; i++)
        await ctx.db.insert("pagePublicationDocumentReferences", {
          ...row,
          // Another source page, so clearing the child's own rows stays small.
          pageId: f.home,
        })
    })
  }

  test("parent address change ignores 520 old candidate rows", async () => {
    const f = await fixture(),
      p = await f.create("products")
    await f.publish(p)
    const child = await f.create("cards", p)
    await f.publish(child)
    await inflate(f, p, "candidate", 520)
    await f.save(p, "shop")
    await expect(f.publish(p)).resolves.toBeDefined()
  })

  test("parent address change still refuses above 512 current rows", async () => {
    const f = await fixture(),
      p = await f.create("products")
    await f.publish(p)
    const child = await f.create("cards", p)
    await f.publish(child)
    await inflate(f, p, "current_public", 520)
    await f.save(p, "shop")
    await expect(f.publish(p)).rejects.toThrow("PAGE_ANCESTRY_REFERENCE_LIMIT")
  })

  async function withdrawParent(
    current: boolean
  ): Promise<{ run: () => Promise<unknown> }> {
    const f = await fixture(),
      p = await f.create("products")
    await f.publish(p)
    const child = await f.create("cards", p)
    const childPub = await f.publish(child)
    await inflate(f, p, current ? "current_public" : "candidate", 520)
    // The child is the only current ancestry holder and is withdrawn first.
    await f.owner.mutation(api.cms.publication.withdrawLocale, {
      pageId: child,
      locale: "en",
      expectedSnapshotId: childPub.snapshotId,
      expectedPublicGeneration: childPub.publicGeneration,
      expectedLifecycleGeneration: (await f.clocks(child)).lifecycleGeneration,
    })
    const pubGeneration = (await f.clocks(p)).locales.find(
      (l) => l.locale === "en"
    )!.publicGeneration
    const snapshotId = await f.t.run(async (ctx) => {
      const s = await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", p).eq("locale", "en")
        )
        .unique()
      return s!.currentSnapshotId!
    })
    return {
      run: async () =>
        f.owner.mutation(api.cms.publication.withdrawLocale, {
          pageId: p,
          locale: "en",
          expectedSnapshotId: snapshotId,
          expectedPublicGeneration: pubGeneration,
          expectedLifecycleGeneration: (await f.clocks(p))
            .lifecycleGeneration,
        }),
    }
  }

  test("withdraw ignores 520 old candidate rows", async () => {
    const w = await withdrawParent(false)
    await expect(w.run()).resolves.toBeDefined()
  })

  test("withdraw still refuses above 512 current rows", async () => {
    const w = await withdrawParent(true)
    await expect(w.run()).rejects.toThrow("PAGE_ANCESTRY_REFERENCE_LIMIT")
  })
})

describe("PR1 Save and History identity", () => {
  async function bilingual() {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en", "fr"] })
    })
    const create = (slug: string, parentId?: Id<"pages">) => f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug, parentId, title: slug,
      content: { en: { title: slug, blocks: [] }, fr: { title: slug, blocks: [] } },
    })
    const save = async (writer: "editor" | "locale", pageId: Id<"pages">, locale: string, slug: string, addressIntent?: "typed" | "generated", perLanguage?: { seo?: { noIndex: boolean }; cardExcerpt?: string }) => {
      const p = await f.clocks(pageId), l = p.locales.find((row) => row.locale === locale)!
      const draft = { pageType: "page" as const, localized: { title: "Changed content" }, blocks: [], ...perLanguage }
      return writer === "locale" ? f.owner.mutation(api.cms.publication.saveLocaleDraft, {
        pageId, locale, slug, addressIntent, draft,
        expectedDraftGeneration: l.draftGeneration, expectedLifecycleGeneration: p.lifecycleGeneration,
      }) : f.owner.mutation(api.cms.publication.saveEditorDraft, {
        pageId, expectedLifecycleGeneration: p.lifecycleGeneration,
        localized: { locale, slug, addressIntent, draft, expectedGeneration: l.draftGeneration },
      })
    }
    const drafts = (pageId: Id<"pages">) => f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId)).collect())
    return { ...f, create, directSave: save, drafts }
  }
  const cases = (["editor", "locale"] as const).flatMap((writer) => ["en", "fr"].map((locale) => ({ writer, locale })))
  test.each(cases)("$writer Save in $locale normalizes accents and trailing dashes, preserves typed non-Latin", async ({ writer, locale }) => {
    const f = await bilingual(), id = await f.create("initial")
    const peer = (await f.drafts(id)).find((d) => d.locale !== locale)
    const result = await f.directSave(writer, id, locale, "À propos!", "typed")
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe("a-propos")
    if (writer === "editor") expect(result).toHaveProperty("slug", "a-propos")
    await f.directSave(writer, id, locale, "about-", "typed")
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe("about")
    for (const [input, expected] of [[" Привет Мир ", "привет-мир"], [" مرحبا عالم ", "مرحبا-عالم"]]) {
      await f.directSave(writer, id, locale, input, "typed")
      expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe(expected)
    }
    expect((await f.drafts(id)).find((d) => d.locale !== locale)).toEqual(peer)
  })
  test.each(cases)("$writer Save in $locale checks the normalized collision before any write", async ({ writer, locale }) => {
    const f = await bilingual()
    await f.create("about-us")
    const id = await f.create("initial")
    const before = await f.owner.query(api.cms.pages.getForEdit, { id })
    await expect(f.directSave(writer, id, locale, "About Us!", "typed")).rejects.toThrow("PAGE_ADDRESS_TAKEN")
    expect(await f.owner.query(api.cms.pages.getForEdit, { id })).toEqual(before)
  })
  test.each(cases.flatMap((c) => (["never", "published", "withdrawn"] as const).map((phase) => ({ ...c, phase }))))(
    "$writer generated Save in $locale obeys publication history ($phase)", async ({ writer, locale, phase }) => {
      const f = await bilingual()
      await f.create("about-us")
      const id = await f.create("initial")
      if (phase !== "never") {
        const published = await f.publish(id, locale)
        if (phase === "withdrawn") await f.owner.mutation(api.cms.publication.withdrawLocale, {
          pageId: id, locale, expectedSnapshotId: published.snapshotId,
          expectedPublicGeneration: 1, expectedLifecycleGeneration: 1,
        })
      }
      const before = await f.owner.query(api.cms.pages.getForEdit, { id })
      if (phase === "never") {
        await f.directSave(writer, id, locale, "About Us!", "generated")
        expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe("about-us-2")
      } else {
        await expect(f.directSave(writer, id, locale, "About Us!", "generated")).rejects.toThrow("PAGE_ADDRESS_TAKEN")
        expect(await f.owner.query(api.cms.pages.getForEdit, { id })).toEqual(before)
      }
    }
  )
  test.each(cases)("$writer content Save in $locale preserves unchanged legacy draft and snapshot identifiers", async ({ writer, locale }) => {
    const f = await bilingual(), id = await f.create("Legacy_À-")
    const stored = "Legacy_À-"
    // Creation itself has its own allocation policy. Model an existing legacy row.
    await f.t.run(async (ctx) => {
      const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", id).eq("locale", locale)).unique())!
      await ctx.db.patch("pageLocaleDrafts", draft._id, { slug: stored })
    })
    await f.directSave(writer, id, locale, stored)
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe(stored)
    await f.publish(id, locale)
    expect((await f.drafts(id)).find((d) => d.locale === locale)).toBeUndefined()
    await f.directSave(writer, id, locale, stored, "generated")
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe(stored)
    const parent = await f.create("parent")
    await f.publish(parent, locale)
    await f.move(id, { parentId: parent })
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe(stored)
  })
  test.each((["en", "fr"] as const).flatMap((locale) =>
    (["same", "different", "working-draft"] as const).map((base) => ({ locale, base }))
  ))("History Restore in $locale reuses only a matching current base ($base)", async ({ locale, base }) => {
    const f = await bilingual()
    const oldParent = await f.create("old-parent"), currentParent = await f.create("current-parent")
    for (const parent of [oldParent, currentParent])
      for (const language of ["en", "fr"]) await f.publish(parent, language)
    const id = await f.create("historical", oldParent)
    const historical = await f.publish(id, locale)
    let currentSnapshotId = historical.snapshotId
    if (base === "different") {
      await f.directSave("editor", id, locale, "current", "typed")
      await f.move(id, { parentId: currentParent })
      currentSnapshotId = (await f.publish(id, locale)).snapshotId
    } else {
      if (base === "working-draft")
        await f.directSave("editor", id, locale, "working", "typed")
      await f.move(id, { parentId: currentParent })
    }
    expect((await f.drafts(id)).some((draft) => draft.locale === locale)).toBe(base === "working-draft")
    const p = await f.clocks(id), state = p.locales.find((row) => row.locale === locale)!
    const read = vi.spyOn(snapshotReads, "readFrozenSnapshotProjection")
    try {
      await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
        pageId: id, locale, snapshotId: historical.snapshotId,
        expectedDraftGeneration: state.draftGeneration, expectedSharedDraftGeneration: p.sharedDraftGeneration,
        expectedLifecycleGeneration: p.lifecycleGeneration, expectedPublicGeneration: state.publicGeneration,
        expectedReleaseGeneration: state.releaseGeneration,
      })
      const ids = read.mock.calls.filter(([, , pageId, language]) => pageId === id && language === locale)
        .map(([, snapshotId]) => snapshotId)
      // Restore reuses its verified historical/base projection for presentation,
      // slug selection and a matching current-summary hint, without rereading it.
      expect(ids.filter((snapshotId) => snapshotId === historical.snapshotId)).toHaveLength(1)
      if (base === "different")
        expect(ids.filter((snapshotId) => snapshotId === currentSnapshotId)).toHaveLength(1)
    } finally {
      read.mockRestore()
    }
    expect((await f.drafts(id)).find((draft) => draft.locale === locale)?.slug).toBe(
      base === "different" ? "current" : base === "working-draft" ? "working" : "historical"
    )
    expect((await f.owner.query(api.cms.pages.getForEdit, { id }))?.page.parentId).toBe(currentParent)
  })
  test("History Restore ignores a deleted historical parent and keeps current EN/FR identifiers and parent or root", async () => {
    const f = await bilingual()
    const oldParent = await f.create("deleted-parent"), currentParent = await f.create("current-parent")
    for (const parent of [oldParent, currentParent])
      for (const locale of ["en", "fr"]) await f.publish(parent, locale)
    const id = await f.create("historical", oldParent)
    const historical = [
      { locale: "en", snapshotId: (await f.publish(id, "en")).snapshotId },
      { locale: "fr", snapshotId: (await f.publish(id, "fr")).snapshotId },
    ]
    const immutable = await f.t.run((ctx) => Promise.all(historical.map(async ({ snapshotId }) => {
      const snapshot = (await ctx.db.get("pagePublishedSnapshots", snapshotId))!
      return { snapshot, candidate: await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId) }
    })))
    for (const { locale } of historical)
      await f.directSave("editor", id, locale, `current-${locale}`, "typed")
    await f.move(id, { parentId: currentParent })
    for (const { locale } of historical) await f.publish(id, locale)
    expect(await f.drafts(id)).toEqual([])
    // Model a physically missing historical parent without invoking a cleanup writer.
    await f.t.run((ctx) => ctx.db.delete("pages", oldParent))
    expect(await f.t.run((ctx) => ctx.db.get("pages", oldParent))).toBeNull()
    for (const atRoot of [false, true]) {
      if (atRoot) await f.move(id, { clearParent: true })
      for (const { locale, snapshotId } of historical) {
        const p = await f.clocks(id), state = p.locales.find((row) => row.locale === locale)!
        await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
          pageId: id, locale, snapshotId,
          expectedDraftGeneration: state.draftGeneration, expectedSharedDraftGeneration: p.sharedDraftGeneration,
          expectedLifecycleGeneration: p.lifecycleGeneration, expectedPublicGeneration: state.publicGeneration,
          expectedReleaseGeneration: state.releaseGeneration,
        })
        const shared = await f.t.run((ctx) => ctx.db.query("pageSharedDrafts")
          .withIndex("by_pageId", (q) => q.eq("pageId", id)).unique())
        const drafts = await f.drafts(id)
        expect(shared?.system.parentId).toBe(atRoot ? undefined : currentParent)
        expect(drafts.find((draft) => draft.locale === locale)?.slug).toBe(`current-${locale}`)
        expect(JSON.stringify({ shared, drafts })).not.toContain(oldParent)
      }
    }
    expect(await f.t.run((ctx) => Promise.all(historical.map(async ({ snapshotId }) => {
      const snapshot = (await ctx.db.get("pagePublishedSnapshots", snapshotId))!
      return { snapshot, candidate: await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId) }
    })))).toEqual(immutable)
    for (const { locale, snapshotId } of historical) {
      const frozen = await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(ctx, snapshotId, id, locale))
      expect(frozen?.payload.shared.system.parentId).toBe(oldParent)
    }
  })
  test.each(["en", "fr"])("History Restore in %s keeps current identifier and parent even when the historical address is free", async (locale) => {
    const f = await bilingual(), oldParent = await f.create("old-parent"), currentParent = await f.create("current-parent")
    for (const id of [oldParent, currentParent]) for (const lang of ["en", "fr"]) await f.publish(id, lang)
    const id = await f.create("historical", oldParent)
    await f.owner.mutation(api.cms.publication.saveSharedDraft, {
      pageId: id, expectedSharedDraftGeneration: 1, expectedLifecycleGeneration: 1,
      template: "old-template", siblingOrder: 7, showOnHomepage: true, displayMode: "card", seo: { noIndex: true },
    })
    await f.directSave("locale", id, locale, "historical", "typed", {
      seo: { noIndex: true }, cardExcerpt: "historical card",
    })
    const old = await f.publish(id, locale)
    await f.owner.mutation(api.cms.publication.saveSharedDraft, {
      pageId: id, expectedSharedDraftGeneration: (await f.clocks(id)).sharedDraftGeneration,
      expectedLifecycleGeneration: 1, template: "new-template", siblingOrder: 12,
      showOnHomepage: false, displayMode: "full",
    })
    await f.directSave("editor", id, locale, "current", "typed", { seo: { noIndex: false }, cardExcerpt: "new card" })
    await f.move(id, { parentId: currentParent })
    const restore = async () => {
      const p = await f.clocks(id), l = p.locales.find((l) => l.locale === locale)!
      return f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
        pageId: id, locale, snapshotId: old.snapshotId,
        expectedDraftGeneration: l.draftGeneration, expectedSharedDraftGeneration: p.sharedDraftGeneration,
        expectedLifecycleGeneration: p.lifecycleGeneration, expectedPublicGeneration: l.publicGeneration, expectedReleaseGeneration: l.releaseGeneration,
      })
    }
    const beforePeer = (await f.drafts(id)).find((d) => d.locale !== locale)
    await restore()
    const edit = (await f.owner.query(api.cms.pages.getForEdit, { id }))!
    expect(edit.page.parentId).toBe(currentParent)
    expect((await f.drafts(id)).find((d) => d.locale === locale)).toMatchObject({ slug: "current", content: { title: "Changed content", seo: { noIndex: true }, cardExcerpt: "historical card" } })
    const shared = await f.t.run((ctx) => ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", id)).unique())
    expect(shared?.system).toMatchObject({ parentId: currentParent, template: "old-template", siblingOrder: 7, showOnHomepage: true, displayMode: "card" })
    expect((await f.drafts(id)).find((d) => d.locale !== locale)).toEqual(beforePeer)
    await f.move(id, { clearParent: true })
    await restore()
    expect((await f.owner.query(api.cms.pages.getForEdit, { id }))?.page.parentId).toBeUndefined()
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe("current")
    await f.publish(id, locale)
    expect((await f.drafts(id)).find((d) => d.locale === locale)).toBeUndefined()
    await restore()
    expect((await f.drafts(id)).find((d) => d.locale === locale)?.slug).toBe("current")
    expect((await f.owner.query(api.cms.pages.getForEdit, { id }))?.page.parentId).toBeUndefined()
  })
})
