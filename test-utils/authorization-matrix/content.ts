import { pageAncestorAvailability, pageLiveMenus, pageMenuMembership, pagePublishedDescendants, pagePublishedReferrers } from "../../lib/admin/menu-membership"
import { expect, vi } from "vitest"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { makeFunctionReference } from "convex/server"
import { api } from "../../convex/_generated/api"
import { finishMediaUsageBackfill } from "../media-usage-backfill"
import { openEveryLanguage } from "../public-languages"
import type { Id } from "../../convex/_generated/dataModel"
import { readBlockPresentationCatalog } from "../../convex/lib/blocks/presentations"
import {
  defineRow,
  MATRIX_STATES,
  OWNER,
  setupSnapshotActiveS4,
  setupModuleLanguageState,
  stateLabel,
  type AuthorizationRow,
  type CallTarget,
  type FunctionKind,
  type MatrixState,
  type Outcome,
  type Site,
} from "./harness"

/**
 * These optional function modules are omitted by the Community projection.
 * Literal references let the same shipped suite compile after projection;
 * the central test independently discovers registrations before selecting rows.
 */
const optional = {
  formSubmissions: {
    isAvailable: makeFunctionReference<"query">(
      "cms/formSubmissions:isAvailable"
    ),
    submitContact: makeFunctionReference<"mutation">(
      "cms/formSubmissions:submitContact"
    ),
    submitForm: makeFunctionReference<"mutation">("cms/formSubmissions:submitForm"),
    listForAdmin: makeFunctionReference<"query">(
      "cms/formSubmissions:listForAdmin"
    ),
    listForAdminPaginated: makeFunctionReference<"query">(
      "cms/formSubmissions:listForAdminPaginated"
    ),
    listFormsForAdmin: makeFunctionReference<"query">("cms/formSubmissions:listFormsForAdmin"),
    getForAdmin: makeFunctionReference<"query">(
      "cms/formSubmissions:getForAdmin"
    ),
    remove: makeFunctionReference<"mutation">("cms/formSubmissions:remove"),
    sendAgain: makeFunctionReference<"mutation">("cms/formSubmissions:sendAgain"),
    markRead: makeFunctionReference<"mutation">("cms/formSubmissions:markRead"),
    getCounts: makeFunctionReference<"query">("cms/formSubmissions:getCounts"),
    getContactSetupForAdmin: makeFunctionReference<"query">("cms/formSubmissions:getContactSetupForAdmin"),
  },
  search: {
    searchPages: makeFunctionReference<"query">("cms/search:searchPages"),
    searchPublishedPages: makeFunctionReference<"query">(
      "cms/search:searchPublishedPages"
    ),
    searchMedia: makeFunctionReference<"query">("cms/search:searchMedia"),
  },
  blockLibrary: {
    assertBlockTypeRetirementAllowed: makeFunctionReference<"query">(
      "cms/blockLibrary:assertBlockTypeRetirementAllowed"
    ),
    getBlockUsageSummary: makeFunctionReference<"query">(
      "cms/blockLibrary:getBlockUsageSummary"
    ),
    getBlockPublicUse: makeFunctionReference<"query">(
      "cms/blockLibrary:getBlockPublicUse"
    ),
    getBlockPresentationUsageSummary: makeFunctionReference<"query">(
      "cms/blockLibrary:getBlockPresentationUsageSummary"
    ),
    readBlockDeleteState: makeFunctionReference<"mutation">(
      "cms/blockLibrary:readBlockDeleteState"
    ),
    readBlockBackgroundState: makeFunctionReference<"mutation">(
      "cms/blockLibrary:readBlockBackgroundState"
    ),
  },
}

type ContentFixture = {
  pageId: Id<"pages">
  mediaId: Id<"media">
  storageId: Id<"_storage">
  menuId: Id<"menus">
  tagId: Id<"tags">
  entryTagId: Id<"cmsTags">
  submissionId: Id<"formSubmissions">
  languageVersion: number
}

async function setupContent(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const { languageVersion } = await setupModuleLanguageState(t, state)
  return seedContentDocuments(
    t,
    languageVersion,
    state.language === "M05" ? ["en", "fr"] : ["en"]
  )
}

/** The same content on a site where visitors can open every language. */
async function setupOpenContent(t: Site, state: MatrixState): Promise<ContentFixture> {
  const fixture = await setupContent(t, state)
  if (state.language === "M05") await t.run(openEveryLanguage)
  return fixture
}

/** One published Page, created and published by the owner commands, so every
 * reader sees the rows a real site holds. */
export async function seedPublishedContentPages(
  t: Site,
  locales: readonly ("en" | "fr")[]
): Promise<{ pageId: Id<"pages"> }> {
  const owner = t.withIdentity(OWNER)
  // Publishing needs the site's Home page. It stays a draft here.
  const homePageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug: "home",
    title: "Home",
    content: { en: { title: "Home", blocks: [] } },
  })
  await t.run(async (ctx) => {
    const settings = await ctx.db.query("siteSettings").unique()
    await ctx.db.patch(settings!._id, { homePageId })
  })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug: "matrix-page",
    title: "Matrix Page",
    content: {
      en: { title: "Matrix Page", blocks: [] },
      ...(locales.includes("fr")
        ? { fr: { title: "Page matrice", blocks: [] } }
        : {}),
    },
  })
  for (const locale of locales) {
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId,
      locale,
      expectedDraftGeneration: 1,
      expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0,
      expectedLifecycleGeneration: 1,
      expectedReleaseGeneration: 0,
    })
  }
  return { pageId }
}

async function seedContentDocuments(
  t: Site,
  languageVersion: number,
  locales: readonly ("en" | "fr")[]
): Promise<ContentFixture> {
  const { pageId } = await seedPublishedContentPages(t, locales)
  const seeded = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob(["matrix image"], { type: "image/png" })
    )
    const mediaId = await ctx.db.insert("media", {
      filename: "matrix.png",
      storageId,
      url: "https://example.test/matrix.png",
      size: 12,
      mimeType: "image/png",
      uploadedAt: 1,
    })
    const menuId = await ctx.db.insert("menus", {
      slug: "main",
      nav: [],
      updatedAt: 1,
    })
    const tagId = await ctx.db.insert("tags", {
      slug: "matrix",
      label: "Matrix",
      createdAt: 1,
    })
    const entryTagId = await ctx.db.insert("cmsTags", {
      firstName: "Cars",
      names: {},
      hidden: false,
      orders: [],
      createdAt: 1,
    })
    const submissionId = await ctx.db.insert("formSubmissions", {
      form: "contact",
      payload: {
        name: "Matrix",
        email: "matrix@example.test",
        message: "Matrix message",
      },
      notifyStatus: "pending",
      notifyAttempts: 0,
      schemaVersion: 1,
      createdAt: 1,
    })
    return { mediaId, storageId, menuId, tagId, entryTagId, submissionId }
  })
  return { pageId, ...seeded, languageVersion }
}

async function setupDeletedMenu(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const fixture = await setupContent(t, state)
  await t.run((ctx) => ctx.db.patch(fixture.menuId, { deletedAt: 2 }))
  return fixture
}

async function setupDeletedMedia(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const fixture = await setupContent(t, state)
  await t.run((ctx) => ctx.db.patch(fixture.mediaId, { deletedAt: 2 }))
  return fixture
}

/** A trashed, unused file with the rich-text usage backfill finished. */
async function setupPurgeableMedia(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const fixture = await setupDeletedMedia(t, state)
  await finishMediaUsageBackfill(t as never)
  return fixture
}

async function setupFolder(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const fixture = await setupContent(t, state)
  await t.run((ctx) =>
    ctx.db.insert("folders", { name: "matrix-folder", createdAt: 1 })
  )
  return fixture
}

async function setupMeasuredMedia(
  t: Site,
  state: MatrixState
): Promise<ContentFixture> {
  const fixture = await setupContent(t, state)
  await t.run((ctx) => ctx.db.patch(fixture.mediaId, { width: 1, height: 1 }))
  return fixture
}

type SuccessorFixture = {
  pageId: Id<"pages">
  sessionToken?: string
  snapshotId?: Id<"pagePublishedSnapshots">
}

async function setupSuccessorPage(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  await setupSnapshotActiveS4(t, redirects)
  const owner = t.withIdentity(OWNER)
  const homePageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug: "home",
    title: "Home",
    content: { en: { title: "Home", blocks: [] } },
  })
  await t.run(async (ctx) => {
    const settings = await ctx.db.query("siteSettings").unique()
    await ctx.db.patch(settings!._id, { homePageId })
  })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug: "snapshot-matrix",
    title: "Snapshot Matrix",
    content: {
      en: { title: "Snapshot Matrix", blocks: [] },
      fr: { title: "Matrice", blocks: [] },
    },
  })
  return { pageId }
}

async function setupSuccessorSession(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  const fixture = await setupSuccessorPage(t, redirects)
  const session = await t
    .withIdentity(OWNER)
    .mutation(api.cms.preview.createPreviewSession, {
      pageId: fixture.pageId,
      locale: "en",
    })
  return { ...fixture, sessionToken: session.sessionToken }
}

async function setupSuccessorPublished(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  const fixture = await setupSuccessorPage(t, redirects)
  const published = await t
    .withIdentity(OWNER)
    .mutation(api.cms.publication.publishLocale, {
      pageId: fixture.pageId,
      locale: "en",
      expectedDraftGeneration: 1,
      expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0,
      expectedLifecycleGeneration: 1,
      expectedReleaseGeneration: 0,
    })
  return { ...fixture, snapshotId: published.snapshotId }
}

async function setupSuccessorArchived(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  const fixture = await setupSuccessorPage(t, redirects)
  await t.withIdentity(OWNER).mutation(api.cms.publication.archivePage, {
    pageId: fixture.pageId,
    expectedLifecycleGeneration: 1,
  })
  return fixture
}

async function setupSuccessorTrashed(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  const fixture = await setupSuccessorPage(t, redirects)
  await t.withIdentity(OWNER).mutation(api.cms.publication.softDeletePage, {
    pageId: fixture.pageId,
    expectedLifecycleGeneration: 1,
  })
  return fixture
}

async function setupSuccessorTrashedDrained(
  t: Site,
  redirects: "off" | "on"
): Promise<SuccessorFixture> {
  const fixture = await setupSuccessorTrashed(t, redirects)
  // The revalidation drain is a cron the matrix does not run.
  await t.run(async (ctx) => {
    for (const row of await ctx.db
      .query("pagePublicationRevalidationIntents")
      .collect())
      await ctx.db.patch("pagePublicationRevalidationIntents", row._id, {
        status: "complete",
        phase: "complete",
      })
  })
  return fixture
}

/** A real failed/canceled move with one still-serving child. */
async function setupChildMove(t: Site, state: MatrixState, proposed = false) {
  await setupModuleLanguageState(t, state)
  const { pageId } = await seedPublishedContentPages(t, ["en"])
  const owner = t.withIdentity(OWNER)
  const childId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "child", title: "Child",
    content: { en: { title: "Child", blocks: [] } },
  })
  await owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId: childId, expectedLifecycleGeneration: 1,
    shared: { expectedGeneration: 1, parentId: pageId },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId: childId, locale: "en", expectedDraftGeneration: 1,
    expectedSharedDraftGeneration: 2, expectedPublicGeneration: 0,
    expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  await owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId, locale: "en", slug: "matrix-renamed", expectedDraftGeneration: 1,
    expectedLifecycleGeneration: 1,
    draft: { pageType: "page", localized: { title: "Matrix Page" }, blocks: [] },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en", expectedDraftGeneration: 2,
    expectedSharedDraftGeneration: 1, expectedPublicGeneration: 1,
    expectedLifecycleGeneration: 1, expectedReleaseGeneration: 1,
  })
  const jobId = await t.run(async (ctx) => {
    const row = await ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique()
    const jobId = row!.childMove!.jobId
    await ctx.scheduler.cancel(jobId)
    return jobId
  })
  if (proposed) await owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId, locale: "en", slug: "matrix-proposed", expectedDraftGeneration: 2,
    expectedLifecycleGeneration: 1,
    draft: { pageType: "page", localized: { title: "Matrix Page" }, blocks: [] },
  })
  return { pageId, childId, jobId }
}

const successorOnly = (
  name: string,
  kind: FunctionKind,
  call: (actor: CallTarget, fixture: SuccessorFixture) => Promise<unknown>,
  owner: Outcome,
  setup: (
    t: Site,
    redirects: "off" | "on"
  ) => Promise<SuccessorFixture> = setupSuccessorPage
): AuthorizationRow =>
  defineRow({
    name,
    kind,
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setup(t, state.redirects),
      call,
      outcomes: {
        owner,
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      readOnly: kind === "query",
    })),
  })

const ownerOnly = (
  name: string,
  kind: FunctionKind,
  call: (actor: CallTarget, fixture: ContentFixture) => Promise<unknown>,
  owner: Outcome,
  setup: (
    t: Site,
    state: MatrixState
  ) => Promise<ContentFixture> = setupContent,
  after?: (t: Site, fixture: ContentFixture) => Promise<void>
): AuthorizationRow =>
  defineRow({
    name,
    kind,
    scenarios: [
      ...MATRIX_STATES.map((state) => ({
        label: stateLabel(state),
        setup: (t: Site) => setup(t, state),
        call,
        outcomes: {
          owner,
          signedOut: { error: "UNAUTHENTICATED" },
          unrelated: { error: "CMS_OWNER_REQUIRED" },
          former: { error: "CMS_OWNER_REQUIRED" },
        },
        after,
      })),
    ],
  })

const allActors = (
  name: string,
  kind: FunctionKind,
  call: (actor: CallTarget, fixture: ContentFixture) => Promise<unknown>,
  outcome: Outcome
): AuthorizationRow =>
  defineRow({
    name,
    kind,
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call,
      outcomes: {
        owner: outcome,
        signedOut: outcome,
        unrelated: outcome,
        former: outcome,
      },
    })),
  })

/** Preserve every owner/capability refusal with Inbox both enabled and off. */
const inboxOwnerOnly = (
  name: string,
  kind: FunctionKind,
  call: (actor: CallTarget, fixture: ContentFixture) => Promise<unknown>,
  owner: Outcome
): AuthorizationRow =>
  defineRow({
    name,
    kind,
    scenarios: MATRIX_STATES.flatMap((state) =>
      [true, false].map((enabled) => ({
        label: enabled ? stateLabel(state) : `${stateLabel(state)}/inbox-off`,
        setup: async (t: Site) => {
          const fixture = await setupContent(t, state)
          if (enabled) {
            await t.run(async (ctx) => {
              const moduleState = await ctx.db.query("cmsModuleState").unique()
              const inbox = { moduleId: "inbox", configVersion: 1 }
              const email = { moduleId: "email", configVersion: 1, enabledAt: 1 }
              if (moduleState) {
                await ctx.db.patch(moduleState._id, {
                  enabledModules: [...moduleState.enabledModules, email, inbox],
                })
              } else {
                await ctx.db.insert("cmsModuleState", {
                  key: "owner",
                  configurationVersion: 1,
                  enabledModules: [email, inbox],
                })
              }
            })
          }
          return fixture
        },
        call,
        outcomes: {
          owner: enabled ? owner : { error: "CMS_MODULE_DISABLED" },
          signedOut: { error: "UNAUTHENTICATED" },
          unrelated: { error: "CMS_OWNER_REQUIRED" },
          former: { error: "CMS_OWNER_REQUIRED" },
        },
      }))
    ),
  })

const publicByState = (
  name: string,
  call: (actor: CallTarget, fixture: ContentFixture) => Promise<unknown>,
  outcome: (state: MatrixState) => Outcome
): AuthorizationRow =>
  defineRow({
    name,
    kind: "query",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupOpenContent(t, state),
      call,
      outcomes: {
        owner: outcome(state),
        signedOut: outcome(state),
        unrelated: outcome(state),
        former: outcome(state),
      },
      readOnly: true,
    })),
  })

/** These historical full-document readers intentionally mask denial as absence. */
const maskedRead = (
  name: string,
  call: (actor: CallTarget, fixture: ContentFixture) => Promise<unknown>,
  owner: Outcome,
  absent: unknown
): AuthorizationRow =>
  defineRow({
    name,
    kind: "query",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call,
      outcomes: {
        owner,
        signedOut: { value: absent },
        unrelated: { value: absent },
        former: { value: absent },
      },
      readOnly: true,
    })),
  })

export const contentRows: AuthorizationRow[] = [
  ownerOnly(
    "cms/menuMembership:isPageInLiveMenu",
    "query",
    (actor, fixture) => actor.query(pageMenuMembership, { pageId: fixture.pageId }),
    { value: false }
  ),
  ownerOnly(
    "cms/menuMembership:listPageLiveMenus",
    "query",
    (actor, fixture) => actor.query(pageLiveMenus, { pageId: fixture.pageId }),
    { value: { slugs: [], truncated: false } }
  ),
  ownerOnly(
    "cms/publication:listPublishedPageReferrers",
    "query",
    (actor, fixture) => actor.query(pagePublishedReferrers, { pageId: fixture.pageId }),
    { value: { pages: [], more: 0 } }
  ),
  defineRow({
    name: "cms/publication:getPageAncestorAvailability",
    kind: "query",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call: (actor: CallTarget, fixture: ContentFixture) =>
        actor.query(pageAncestorAvailability, { pageId: fixture.pageId }),
      outcomes: {
        owner: { value: (state.language === "M05" ? ["en", "fr"] : ["en"])
          .map((locale) => ({ locale, ancestorNotPublic: false })) },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      readOnly: true,
    })),
  }),
  ownerOnly(
    "cms/publication:listPublishedPageDescendants",
    "query",
    (actor, fixture) => actor.query(pagePublishedDescendants, { pageId: fixture.pageId }),
    { value: { pages: [], more: 0, truncated: false } }
  ),
  ownerOnly(
    "cms/blockLibrary:getBlockPresentationUsageSummary",
    "query",
    (actor) =>
      actor.query(optional.blockLibrary.getBlockPresentationUsageSummary, {
        type: "fixture-hero",
        presentationIds: ["centered"],
      }),
    { value: { status: "unavailable" } }
  ),
  successorOnly(
    "cms/publication:listSnapshotHistory",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.publication.listSnapshotHistory, {
        pageId: fixture.pageId,
        locale: "en",
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          expect.objectContaining({
            generation: 1,
            payloadJson: expect.any(String),
            unavailablePaths: [],
          }),
        ]),
    },
    setupSuccessorPublished
  ),
  successorOnly(
    "cms/publication:restoreSnapshotAsDraft",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.restoreSnapshotAsDraft, {
        pageId: fixture.pageId,
        locale: "en",
        snapshotId: fixture.snapshotId!,
        expectedDraftGeneration: 1,
        expectedSharedDraftGeneration: 1,
        expectedLifecycleGeneration: 1,
        expectedPublicGeneration: 1,
        expectedReleaseGeneration: 1,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          locale: "en",
          draftGeneration: 2,
          sharedDraftGeneration: 2,
        }),
    },
    setupSuccessorPublished
  ),
  successorOnly(
    "cms/preview:createPreviewSession",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.preview.createPreviewSession, {
        pageId: fixture.pageId,
        locale: "en",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          requestedLocale: "en",
          sessionToken: expect.any(String),
        }),
    }
  ),
  defineRow({
    name: "cms/preview:getPreviewPage",
    kind: "mutation",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupSuccessorSession(t, state.redirects),
      call: (actor: CallTarget, fixture: SuccessorFixture) =>
        actor.mutation(api.cms.preview.getPreviewPage, {
          pageId: fixture.pageId,
          locale: "en",
          sessionToken: fixture.sessionToken,
        }),
      outcomes: {
        owner: {
          check: (value: unknown) =>
            expect(value).toMatchObject({
              page: { slug: "snapshot-matrix" },
              requestedLocale: "en",
              renderLocale: "en",
              isFallback: false,
            }),
        },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
    })),
  }),
  defineRow({
    name: "cms/preview:resolvePreviewPath",
    kind: "mutation",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupSuccessorSession(t, state.redirects),
      call: (actor: CallTarget, fixture: SuccessorFixture) =>
        actor.mutation(api.cms.preview.resolvePreviewPath, {
          path: "/snapshot-matrix",
          locale: "en",
          sessionToken: fixture.sessionToken,
        }),
      outcomes: (fixture: SuccessorFixture) => ({
        owner: {
          value: {
            pageId: fixture.pageId,
            renderLocale: "en",
            isFallback: false,
          },
        },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      }),
    })),
  }),
  successorOnly(
    "cms/publication:listAdminPages",
    "query",
    (actor) =>
      actor.query(api.cms.publication.listAdminPages, {
        paginationOpts: { numItems: 10, cursor: null },
        scope: "content",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          page: expect.arrayContaining([
            expect.objectContaining({ slug: "snapshot-matrix" }),
          ]),
          isDone: true,
        }),
    },
    setupSuccessorPage
  ),
  defineRow({
    name: "cms/publication:initializeEmptySnapshotAuthority",
    kind: "mutation",
    scenarios: [
      ...MATRIX_STATES.map((state) => ({
        label: stateLabel(state),
        setup: async (t: Site) => {
          await setupModuleLanguageState(t, state)
          await t.run(async (ctx) => {
            const cutover = await ctx.db
              .query("pagePublicationCutover")
              .unique()
            await ctx.db.delete(cutover!._id)
          })
          return {}
        },
        call: (actor: CallTarget) =>
          actor.mutation(
            api.cms.publication.initializeEmptySnapshotAuthority,
            {}
          ),
        outcomes: {
          owner: { value: { phase: "snapshot_active", revision: 1 } },
          signedOut: { error: "UNAUTHENTICATED" },
          unrelated: { error: "CMS_OWNER_REQUIRED" },
          former: { error: "CMS_OWNER_REQUIRED" },
        },
      })),
      ...(["off", "on"] as const).map((redirects) => ({
        label: `snapshot-S4/redirects-${redirects}`,
        setup: (t: Site) => setupSnapshotActiveS4(t, redirects),
        call: (actor: CallTarget) =>
          actor.mutation(
            api.cms.publication.initializeEmptySnapshotAuthority,
            {}
          ),
        outcomes: {
          owner: { value: { phase: "snapshot_active", revision: 2 } },
          signedOut: { error: "UNAUTHENTICATED" },
          unrelated: { error: "CMS_OWNER_REQUIRED" },
          former: { error: "CMS_OWNER_REQUIRED" },
        },
      })),
    ],
  }),
  ...(["previewPublishedDescendantMoves", "getChildMoveFailure", "retryPublishedDescendantMove"] as const).map((name) => defineRow({
    name: `cms/publication:${name}`,
    kind: name === "retryPublishedDescendantMove" ? "mutation" : "query",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupChildMove(t, state, name === "previewPublishedDescendantMoves"),
      call: (actor: CallTarget, fixture: Awaited<ReturnType<typeof setupChildMove>>) => {
        const args = { pageId: fixture.pageId, locale: "en" }
        return name === "retryPublishedDescendantMove"
          ? actor.mutation(api.cms.publication.retryPublishedDescendantMove, args)
          : name === "previewPublishedDescendantMoves"
            ? actor.query(api.cms.publication.previewPublishedDescendantMoves, args)
            : actor.query(api.cms.publication.getChildMoveFailure, args)
      },
      outcomes: (fixture: Awaited<ReturnType<typeof setupChildMove>>) => ({
        owner: { value: name === "retryPublishedDescendantMove" ? null
          : name === "getChildMoveFailure" ? { count: 1, code: "PAGE_ADDRESS_MOVE_ERROR" }
          : { pages: [{ pageId: fixture.childId, title: "Child", oldPath: "/matrix-page/child", newPath: "/matrix-proposed/child" }], total: 1 } },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      }),
      readOnly: name !== "retryPublishedDescendantMove",
      after: async (t: Site, fixture: Awaited<ReturnType<typeof setupChildMove>>) => {
        const row = await t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", fixture.pageId).eq("locale", "en")).unique())
        const job = await t.run((ctx) => ctx.db.system.get(row!.childMove!.jobId))
        if (name === "retryPublishedDescendantMove") {
          expect(row!.childMove!.jobId).not.toBe(fixture.jobId)
          expect(job).toMatchObject({ name: "cms/publication:movePublishedDescendants", state: { kind: "pending" } })
          expect(row!.childMove!.failure).toBeUndefined()
        } else {
          expect(row!.childMove!.jobId).toBe(fixture.jobId)
          expect(job!.state.kind).toBe("canceled")
        }
      },
    })),
  })),
  successorOnly(
    "cms/publication:addressAvailability",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.publication.addressAvailability, {
        pageId: fixture.pageId,
        locale: "en",
        slug: "snapshot-matrix-free",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          parentChanged: false,
          entries: [
            expect.objectContaining({
              locale: "en",
              check: expect.objectContaining({ kind: "free" }),
            }),
          ],
        }),
    },
    setupSuccessorPage
  ),
  successorOnly(
    "cms/publication:duplicatePage",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.duplicatePage, {
        pageId: fixture.pageId,
        locale: "en",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ pageId: expect.any(String), locale: "en" }),
    }
  ),
  successorOnly(
    "cms/publication:saveSharedDraft",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.saveSharedDraft, {
        pageId: fixture.pageId,
        expectedSharedDraftGeneration: 1,
        expectedLifecycleGeneration: 1,
        template: "matrix-template",
      }),
    { check: (value) => expect(value).toMatchObject({ generation: 2 }) }
  ),
  successorOnly(
    "cms/publication:saveLocaleDraft",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.saveLocaleDraft, {
        pageId: fixture.pageId,
        locale: "en",
        slug: "snapshot-matrix-edited",
        draft: {
          pageType: "page",
          localized: { title: "Snapshot Matrix Edited" },
          blocks: [],
        },
        expectedDraftGeneration: 1,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ locale: "en", generation: 2 }),
    }
  ),
  successorOnly(
    "cms/publication:saveEditorDraft",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.saveEditorDraft, {
        pageId: fixture.pageId,
        expectedLifecycleGeneration: 1,
        localized: {
          locale: "en",
          slug: "snapshot-matrix-edited",
          expectedGeneration: 1,
          draft: {
            pageType: "page",
            localized: { title: "Snapshot Matrix Edited" },
            blocks: [],
          },
        },
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ locale: "en", draftGeneration: 2 }),
    }
  ),
  successorOnly(
    "cms/publication:discardLocaleDraft",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.discardLocaleDraft, {
        pageId: fixture.pageId,
        locale: "en",
        expectedDraftGeneration: 1,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ locale: "en", generation: 2 }),
    }
  ),
  successorOnly(
    "cms/publication:deleteLocaleContent",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.deleteLocaleContent, {
        pageId: fixture.pageId,
        locale: "fr",
        expectedDraftGeneration: 1,
        expectedPublicGeneration: 0,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ locale: "fr", generation: 2 }),
    }
  ),
  successorOnly(
    "cms/publication:publishLocale",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.publishLocale, {
        pageId: fixture.pageId,
        locale: "en",
        expectedDraftGeneration: 1,
        expectedSharedDraftGeneration: 1,
        expectedPublicGeneration: 0,
        expectedLifecycleGeneration: 1,
        expectedReleaseGeneration: 0,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          locale: "en",
          publicGeneration: 1,
          snapshotId: expect.any(String),
        }),
    }
  ),
  successorOnly(
    "cms/publication:withdrawLocale",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.withdrawLocale, {
        pageId: fixture.pageId,
        locale: "en",
        expectedSnapshotId: fixture.snapshotId!,
        expectedPublicGeneration: 1,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ locale: "en", publicGeneration: 2 }),
    },
    setupSuccessorPublished
  ),
  successorOnly(
    "cms/publication:archivePage",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.archivePage, {
        pageId: fixture.pageId,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) => expect(value).toMatchObject({ lifecycleGeneration: 2 }),
    }
  ),
  successorOnly(
    "cms/publication:restorePage",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.restorePage, {
        pageId: fixture.pageId,
        expectedLifecycleGeneration: 2,
      }),
    {
      check: (value) => expect(value).toMatchObject({ lifecycleGeneration: 3 }),
    },
    setupSuccessorArchived
  ),
  successorOnly(
    "cms/publication:softDeletePage",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.softDeletePage, {
        pageId: fixture.pageId,
        expectedLifecycleGeneration: 1,
      }),
    {
      check: (value) => expect(value).toMatchObject({ lifecycleGeneration: 2 }),
    },
    setupSuccessorPage
  ),
  successorOnly(
    "cms/publication:restoreSoftDeletedPage",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.restoreSoftDeletedPage, {
        pageId: fixture.pageId,
        expectedLifecycleGeneration: 2,
      }),
    {
      check: (value) => expect(value).toMatchObject({ lifecycleGeneration: 3 }),
    },
    setupSuccessorTrashed
  ),
  successorOnly(
    "cms/publication:pagePurgeImpact",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.publication.pagePurgeImpact, {
        pageIds: [fixture.pageId],
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          { pageId: expect.any(String), canPurge: true, redirects: 0 },
        ]),
    },
    setupSuccessorTrashedDrained
  ),
  successorOnly(
    "cms/publication:purgeTrashedPages",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.publication.purgeTrashedPages, {
        items: [{ pageId: fixture.pageId, expectedLifecycleGeneration: 2 }],
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          { pageId: expect.any(String), status: "started" },
        ]),
    },
    setupSuccessorTrashedDrained
  ),
  ownerOnly(
    "cms/media:backfillImageDimensions",
    "action",
    (actor) => actor.action(api.cms.media.backfillImageDimensions, {}),
    {
      check: (value) =>
        expect(value).toMatchObject({
          scanned: 1,
          measured: 0,
          skipped: 0,
          failures: [],
          isDone: true,
        }),
    },
    setupMeasuredMedia
  ),
  defineRow({
    name: "cms/media:importFromUrl",
    kind: "action",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: async (t: Site) => {
        const fixture = await setupContent(t, state)
        rateLimiterTest.register(t)
        const png = Uint8Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII="
          ),
          (char) => char.charCodeAt(0)
        )
        vi.stubGlobal(
          "fetch",
          vi.fn(
            async () =>
              new Response(png, {
                status: 200,
                headers: {
                  "content-type": "image/png",
                  "content-length": String(png.byteLength),
                },
              })
          )
        )
        return fixture
      },
      call: (actor: CallTarget) =>
        actor.action(api.cms.media.importFromUrl, {
          url: "https://images.example.test/imported.png",
        }),
      outcomes: {
        owner: {
          check: (value: unknown) => expect(value).toEqual(expect.any(String)),
        },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      after: async (t: Site) => {
        expect(await t.run((ctx) => ctx.db.query("media").collect())).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ filename: "imported.png" }),
          ])
        )
      },
      teardown: async () => {
        vi.unstubAllGlobals()
      },
    })),
  }),
  defineRow({
    name: "cms/media:savePastedIcons",
    kind: "action",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call: (actor: CallTarget) =>
        actor.action(api.cms.media.savePastedIcons, {
          files: [
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M2 2h20v20H2z"/></svg>',
          ],
        }),
      outcomes: {
        owner: {
          check: (value: unknown) =>
            expect(value).toEqual([
              expect.objectContaining({ storageId: expect.any(String) }),
            ]),
        },
        signedOut: { error: "UNAUTHENTICATED" },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      after: async (t: Site) => {
        expect(await t.run((ctx) => ctx.db.query("media").collect())).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: "icon", textColour: true }),
          ])
        )
      },
    })),
  }),
  ownerOnly(
    "cms/pages:initializeBoundedPilotEnvelope",
    "mutation",
    (actor) => actor.mutation(api.cms.pages.initializeBoundedPilotEnvelope, {}),
    {
      check: (value) =>
        expect(value).toMatchObject({
          withinEnvelope: true,
          totalPagesBelowCap: true,
          publishedPagesBelowCap: true,
        }),
    }
  ),
  ownerOnly(
    "cms/pages:create",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        title: "New Matrix Page",
        slug: "new-matrix-page",
      }),
    { check: (value) => expect(value).toEqual(expect.any(String)) },
    setupContent,
    async (t) => {
      expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ slug: "new-matrix-page" }),
        ])
      )
    }
  ),
  ownerOnly(
    "cms/pages:touchPagePresence",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.pages.touchPagePresence, {
        pageId: fixture.pageId,
      }),
    { value: null },
    setupContent,
    async (t) => {
      expect(
        await t.run((ctx) => ctx.db.query("pagePresence").collect())
      ).toHaveLength(1)
    }
  ),
  defineRow({
    name: "cms/pages:leavePagePresence",
    kind: "mutation",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call: (actor: CallTarget, fixture: ContentFixture) =>
        actor.mutation(api.cms.pages.leavePagePresence, { pageId: fixture.pageId }),
      outcomes: {
        owner: { value: null },
        // Late editor teardown acknowledges an ended session without writes.
        signedOut: { value: null },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      // This fixture has no leases. Even successful no-ops must preserve all
      // writable tables; the pages seam tests separately prove own-row removal.
      readOnly: true,
    })),
  }),
  ownerOnly(
    "cms/pages:acquirePageEditorLock",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.pages.acquirePageEditorLock, {
        pageId: fixture.pageId,
      }),
    { check: (value) => expect(value).toMatchObject({ status: "acquired" }) }
  ),
  defineRow({
    name: "cms/pages:releasePageEditorLock",
    kind: "mutation",
    scenarios: MATRIX_STATES.map((state) => ({
      label: stateLabel(state),
      setup: (t: Site) => setupContent(t, state),
      call: (actor: CallTarget, fixture: ContentFixture) =>
        actor.mutation(api.cms.pages.releasePageEditorLock, { pageId: fixture.pageId }),
      outcomes: {
        owner: { value: null },
        // Late editor teardown acknowledges an ended session without writes.
        signedOut: { value: null },
        unrelated: { error: "CMS_OWNER_REQUIRED" },
        former: { error: "CMS_OWNER_REQUIRED" },
      },
      // This fixture has no leases. Even successful no-ops must preserve all
      // writable tables; the pages seam tests separately prove own-row removal.
      readOnly: true,
    })),
  }),
  ownerOnly(
    "cms/pages:heartbeatPageEditor",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.pages.heartbeatPageEditor, {
        pageId: fixture.pageId,
      }),
    { check: (value) => expect(value).toMatchObject({ status: "acquired" }) }
  ),
  ownerOnly(
    "cms/media:create",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.create, {
        filename: "created.png",
        storageId: fixture.storageId,
        size: 12,
        mimeType: "image/png",
      }),
    { check: (value) => expect(value).toEqual(expect.any(String)) },
    setupContent,
    async (t) => {
      expect(await t.run((ctx) => ctx.db.query("media").collect())).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ filename: "created.png" }),
        ])
      )
    }
  ),
  ownerOnly(
    "cms/media:update",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.update, {
        id: fixture.mediaId,
        folder: "matrix-folder",
      }),
    { value: null },
    setupContent,
    async (t, fixture) => {
      expect(await t.run((ctx) => ctx.db.get(fixture.mediaId))).toMatchObject({
        folder: "matrix-folder",
      })
    }
  ),
  ownerOnly(
    "cms/media:softDelete",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.softDelete, { id: fixture.mediaId }),
    { value: null },
    setupContent,
    async (t, fixture) => {
      expect(await t.run((ctx) => ctx.db.get(fixture.mediaId))).toMatchObject({
        deletedAt: expect.any(Number),
      })
    }
  ),
  ownerOnly(
    "cms/media:restore",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.restore, { id: fixture.mediaId }),
    { value: null },
    setupDeletedMedia,
    async (t, fixture) => {
      expect(
        await t.run((ctx) => ctx.db.get(fixture.mediaId))
      ).not.toHaveProperty("deletedAt")
    }
  ),
  ownerOnly(
    "cms/media:remove",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.remove, { id: fixture.mediaId }),
    { value: null },
    setupPurgeableMedia,
    async (t, fixture) => {
      expect(await t.run((ctx) => ctx.db.get(fixture.mediaId))).toBeNull()
    }
  ),
  ownerOnly(
    "cms/media:purgeTrashedMedia",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.media.purgeTrashedMedia, {
        ids: [fixture.mediaId],
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          expect.objectContaining({ status: "purged" }),
        ]),
    },
    setupPurgeableMedia,
    async (t, fixture) => {
      expect(await t.run((ctx) => ctx.db.get(fixture.mediaId))).toBeNull()
    }
  ),
  ownerOnly(
    "cms/media:listTrashed",
    "query",
    (actor) =>
      actor.query(api.cms.media.listTrashed, {
        paginationOpts: { numItems: 10, cursor: null },
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          page: [expect.objectContaining({ filename: "matrix.png" })],
        }),
    },
    setupDeletedMedia
  ),
  ownerOnly(
    "cms/media:createFolder",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.media.createFolder, { name: "matrix-folder" }),
    { value: { name: "matrix-folder" } },
    setupContent,
    async (t) => {
      expect(await t.run((ctx) => ctx.db.query("folders").collect())).toEqual([
        expect.objectContaining({ name: "matrix-folder" }),
      ])
    }
  ),
  ownerOnly(
    "cms/media:deleteFolder",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.media.deleteFolder, { name: "matrix-folder" }),
    { value: { success: true, count: 0 } },
    setupFolder,
    async (t) => {
      expect(
        await t.run((ctx) => ctx.db.query("folders").collect())
      ).toHaveLength(0)
    }
  ),
  ownerOnly(
    "cms/menus:restore",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.menus.restore, { id: fixture.menuId }),
    { value: null },
    setupDeletedMenu,
    async (t, fixture) => {
      expect(
        await t.run((ctx) => ctx.db.get(fixture.menuId))
      ).not.toHaveProperty("deletedAt")
    }
  ),
  ownerOnly(
    "cms/blockLibrary:assertBlockTypeRetirementAllowed",
    "query",
    (actor) =>
      actor.query(optional.blockLibrary.assertBlockTypeRetirementAllowed, {
        type: "fixture-hero",
      }),
    { value: null }
  ),
  // A signed right opens it, never a login: also the owner is refused without one.
  allActors(
    "cms/blockLibrary:readBlockDeleteState",
    "mutation",
    (actor) =>
      actor.mutation(optional.blockLibrary.readBlockDeleteState, {
        type: "fixture-hero",
        authId: OWNER.subject,
        deleteId: "matrix",
        auditProofExpiresAt: Date.now() + 60_000,
        auditProofSignature: "0".repeat(64),
      }),
    { error: "BLOCK_DELETE_RIGHT_REFUSED" }
  ),
  ownerOnly(
    "cms/blockLibrary:readBlockBackgroundState",
    "mutation",
    (actor) =>
      actor.mutation(optional.blockLibrary.readBlockBackgroundState, {
        type: "removed-block",
        withPhotos: true,
      }),
    { value: { fields: null, photos: false } }
  ),
  allActors(
    "cms/formSubmissions:isAvailable",
    "query",
    (actor) => actor.query(optional.formSubmissions.isAvailable, {}),
    { value: false }
  ),
  allActors(
    "cms/formSubmissions:submitContact",
    "mutation",
    (actor) =>
      actor.mutation(optional.formSubmissions.submitContact, {
        form: "contact",
        name: "Matrix",
        email: "matrix@example.test",
        message: "Matrix message",
        x_f7k2: "",
      }),
    { value: { ok: false, throttled: false, kind: "unavailable" } }
  ),
  allActors(
    "cms/formSubmissions:submitForm",
    "mutation",
    (actor, fixture) =>
      actor.mutation(optional.formSubmissions.submitForm, {
        formId: "form-matrix",
        pageId: fixture.pageId,
        blockId: "matrix",
        locale: "en",
        answers: [{ name: "message", value: "Matrix message" }],
        marks: "",
        trap: "",
        ipHash: "0".repeat(64),
        ipHashExpiresAt: 1,
        ipHashSignature: "0".repeat(64),
      }),
    { value: { kind: "unavailable" } }
  ),
  allActors(
    "cms/pages:getPublicPageById",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPublicPageById, {
        id: fixture.pageId,
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          pageType: "page",
          content: { en: { title: "Matrix Page" } },
        }),
    }
  ),
  publicByState(
    "cms/pages:getSitemapIndex",
    (actor, fixture) =>
      actor.query(api.cms.pages.getSitemapIndex, {
        languageVersion: fixture.languageVersion,
      }),
    (state) => ({
      value: {
        manifestVersion: 0,
        locales: (state.language === "M05" ? ["en", "fr"] : ["en"]).map(
          (locale) => ({ locale, partitions: 1 })
        ),
      },
    })
  ),
  allActors(
    "cms/pages:getSitemapChild",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getSitemapChild, {
        languageVersion: fixture.languageVersion,
        manifestVersion: 0,
        locale: "en",
        ordinal: 0,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          status: "ok",
          entries: expect.any(Array),
        }),
    }
  ),
  allActors(
    "cms/pages:getBoundedPilotEnvelope",
    "query",
    (actor) => actor.query(api.cms.pages.getBoundedPilotEnvelope, {}),
    {
      check: (value) =>
        expect(value).toMatchObject({
          withinEnvelope: true,
          totalPagesBelowCap: true,
          publishedPagesBelowCap: true,
        }),
    }
  ),
  publicByState(
    "cms/pages:getLocalizedPathsByIds",
    (actor, fixture) =>
      actor.query(api.cms.pages.getLocalizedPathsByIds, {
        ids: [fixture.pageId],
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    () => ({
      check: (value) =>
        expect(Object.values(value as Record<string, string>)).toEqual([
          "/matrix-page",
        ]),
    })
  ),
  allActors(
    "cms/pages:getPublicRelationCardsByIds",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPublicRelationCardsByIds, {
        ids: [fixture.pageId],
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    {
      check: (value) =>
        expect(Object.values(value as Record<string, unknown>)).toEqual([
          expect.objectContaining({
            title: "Matrix Page",
            href: "/matrix-page",
          }),
        ]),
    }
  ),
  allActors(
    "cms/pages:listRecentPublicRelationCards",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.listRecentPublicRelationCards, {
        pageType: "page",
        limit: 5,
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          expect.objectContaining({
            title: "Matrix Page",
            href: "/matrix-page",
          }),
        ]),
    }
  ),
  allActors(
    "cms/pages:getLocalizedBreadcrumb",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getLocalizedBreadcrumb, {
        pageId: fixture.pageId,
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    { value: [{ name: "Matrix Page", url: "/matrix-page" }] }
  ),
  publicByState(
    "cms/pages:getPublicLocaleAlternates",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPublicLocaleAlternates, {
        pageId: fixture.pageId,
        languageVersion: fixture.languageVersion,
      }),
    (state) => ({
      value:
        state.language === "M05"
          ? [
              { locale: "en", url: "/matrix-page", indexable: true },
              { locale: "fr", url: "/fr/matrix-page", indexable: true },
            ]
          : [{ locale: "en", url: "/matrix-page", indexable: true }],
    })
  ),
  allActors(
    "cms/pages:getPublicHomeLocaleAlternates",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPublicHomeLocaleAlternates, {
        languageVersion: fixture.languageVersion,
      }),
    { value: [] }
  ),
  publicByState(
    "cms/pages:getAllLocalizedPageUrls",
    (actor, fixture) =>
      actor.query(api.cms.pages.getAllLocalizedPageUrls, {
        languageVersion: fixture.languageVersion,
      }),
    (state) => ({
      check: (value) => {
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ locale: "en", url: "/matrix-page" }),
          ])
        )
        expect(value).toHaveLength(
          state.language === "M05" ? 2 : 1
        )
      },
    })
  ),
  allActors(
    "cms/pages:resolveHistoricalPublishedPath",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.resolveHistoricalPublishedPath, {
        locale: "en",
        path: "/matrix-page",
        languageVersion: fixture.languageVersion,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          authority: "snapshot_active",
          disposition: "current",
          locale: "en",
        }),
    }
  ),
  allActors(
    "cms/pages:resolveLocalizedPathQuery",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.resolveLocalizedPathQuery, {
        path: "/matrix-page",
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    { check: (value) => expect(value).toEqual(expect.any(String)) }
  ),
  allActors(
    "cms/menus:getWithResolvedLinks",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.menus.getWithResolvedLinks, {
        slug: "main",
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    { value: { slug: "main", nav: [] } }
  ),
  allActors(
    "cms/search:searchPublishedPages",
    "query",
    (actor, fixture) =>
      actor.query(optional.search.searchPublishedPages, {
        query: "Matrix",
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    // The published search reads rows only on the old publication path.
    { value: [] }
  ),
  maskedRead(
    "cms/pages:getForEdit",
    (actor, fixture) =>
      actor.query(api.cms.pages.getForEdit, { id: fixture.pageId }),
    {
      check: (value) =>
        expect(value).toMatchObject({ page: { slug: "matrix-page" } }),
    },
    null
  ),
  ownerOnly(
    "cms/pages:getStagedPreviewById",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getStagedPreviewById, { id: fixture.pageId }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          page: { slug: "matrix-page" },
          hasStaging: false,
        }),
    }
  ),
  ownerOnly(
    "cms/pages:getFirstPublishedAt",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getFirstPublishedAt, { id: fixture.pageId, locale: "en" }),
    { check: (value) => expect(value).toEqual(expect.any(Number)) }
  ),
  ownerOnly(
    "cms/pages:getPrePublishChecklist",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPrePublishChecklist, {
        pageId: fixture.pageId,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          defaultLocale: "en",
          enabledLocales: expect.arrayContaining(["en"]),
          blockers: expect.any(Array),
          warnings: expect.any(Array),
        }),
    }
  ),
  ownerOnly(
    "cms/pages:listActiveEditors",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.listActiveEditors, { pageId: fixture.pageId }),
    { value: [] }
  ),
  ownerOnly(
    "cms/pages:getPageEditorLock",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getPageEditorLock, { pageId: fixture.pageId }),
    { value: { status: "available", lock: null, isMine: false } }
  ),
  ownerOnly(
    "cms/pages:listSummaries",
    "query",
    (actor) => actor.query(api.cms.pages.listSummaries, {}),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ slug: "matrix-page" }),
          ])
        ),
    }
  ),
  ownerOnly(
    "cms/pages:listLinkablePages",
    "query",
    (actor) => actor.query(api.cms.pages.listLinkablePages, { locale: "en" }),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ slug: "matrix-page" }),
          ])
        ),
    }
  ),
  ownerOnly(
    "cms/pages:getLinkablePageSelection",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getLinkablePageSelection, {
        pageId: fixture.pageId,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          status: "available",
          page: { slug: "matrix-page" },
        }),
    }
  ),
  ownerOnly(
    "cms/pages:listRelationCandidates",
    "query",
    (actor) =>
      actor.query(api.cms.pages.listRelationCandidates, {
        pageTypes: ["page"],
      }),
    {
      check: (value) =>
        expect(value).toEqual([
          expect.objectContaining({ slug: "matrix-page" }),
        ]),
    }
  ),
  ownerOnly(
    "cms/pages:getRelationCardsByIds",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.pages.getRelationCardsByIds, {
        ids: [fixture.pageId],
        locale: "en",
      }),
    // This reader resolves cards from the retained Pages rows, which hold no
    // published content on the snapshot path, so the owner's card is null.
    {
      check: (value) =>
        expect(Object.values(value as Record<string, unknown>)).toEqual([null]),
    }
  ),
  ownerOnly(
    "cms/publication:getAdminAuthority",
    "query",
    (actor) => actor.query(api.cms.publication.getAdminAuthority, {}),
    { value: "snapshot_active" }
  ),
  ownerOnly(
    "cms/media:getById",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.media.getById, { id: fixture.mediaId }),
    {
      check: (value) => expect(value).toMatchObject({ filename: "matrix.png" }),
    }
  ),
  ownerOnly(
    "cms/media:iconFileByStorageId",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.media.iconFileByStorageId, { storageId: fixture.storageId }),
    {
      check: (value) => expect(value).toMatchObject({ filename: "matrix.png" }),
    }
  ),
  ownerOnly(
    "cms/media:getByName",
    "query",
    (actor) => actor.query(api.cms.media.getByName, { name: "matrix.png" }),
    {
      check: (value) => expect(value).toMatchObject({ filename: "matrix.png" }),
    }
  ),
  ownerOnly(
    "cms/media:list",
    "query",
    (actor) => actor.query(api.cms.media.list, {}),
    {
      check: (value) =>
        expect(value).toEqual([
          expect.objectContaining({ filename: "matrix.png" }),
        ]),
    }
  ),
  ownerOnly(
    "cms/media:listPaginated",
    "query",
    (actor) =>
      actor.query(api.cms.media.listPaginated, {
        paginationOpts: { numItems: 10, cursor: null },
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          page: [expect.objectContaining({ filename: "matrix.png" })],
        }),
    }
  ),
  ownerOnly(
    "cms/media:listFolders",
    "query",
    (actor) => actor.query(api.cms.media.listFolders, {}),
    { value: [] }
  ),
  ownerOnly(
    "cms/media:usage",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.media.usage, { id: fixture.mediaId }),
    { value: { settings: [], pages: [] } }
  ),
  ownerOnly(
    "cms/media:generateUploadUrl",
    "mutation",
    (actor) => actor.mutation(api.cms.media.generateUploadUrl, {}),
    {
      check: (value) =>
        expect(value).toEqual(expect.stringContaining("upload")),
    }
  ),
  allActors(
    "cms/media:getStorageUrls",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.media.getStorageUrls, {
        storageIds: [fixture.storageId],
      }),
    {
      check: (value) =>
        expect(Object.values(value as Record<string, string>)).toEqual([
          expect.stringContaining("storage"),
        ]),
    }
  ),
  allActors(
    "cms/listRows:postsForList",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.listRows.postsForList, {
        setting: { list: "items", pageType: "page", source: "automatic", show: "newest", count: 3 },
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    { check: (value) => expect(value).toMatchObject({ posts: [] }) }
  ),
  ownerOnly(
    "cms/entryTags:ensure",
    "mutation",
    (actor, fixture) => actor.mutation(api.cms.entryTags.ensure, { names: ["Cars"], locale: "en" }),
    { check: (value) => expect(value).toEqual([expect.any(String)]) }
  ),
  ownerOnly(
    "cms/entryTags:setName",
    "mutation",
    (actor, fixture) => actor.mutation(api.cms.entryTags.setName, { tagId: fixture.entryTagId, locale: "en", name: "Racing" }),
    { value: null }
  ),
  ownerOnly(
    "cms/entryTags:setHidden",
    "mutation",
    (actor, fixture) => actor.mutation(api.cms.entryTags.setHidden, { tagId: fixture.entryTagId, hidden: true }),
    { value: null }
  ),
  ownerOnly(
    "cms/entryTags:featuredOrder",
    "query",
    (actor, fixture) => actor.query(api.cms.entryTags.featuredOrder, { tagId: fixture.entryTagId, pageType: "page", locale: "en" }),
    { value: { version: 0, placed: [], others: [] } }
  ),
  ownerOnly(
    "cms/entryTags:setOrder",
    "mutation",
    (actor, fixture) => actor.mutation(api.cms.entryTags.setOrder, { tagId: fixture.entryTagId, pageType: "page", version: 0, pageIds: [] }),
    { value: 1 }
  ),
  ownerOnly(
    "cms/entryTags:suggest",
    "query",
    (actor, fixture) => actor.query(api.cms.entryTags.suggest, { text: "ca", locale: "en" }),
    { check: (value) => expect(value).toMatchObject([{ name: "Cars", hidden: false }]) }
  ),
  ownerOnly(
    "cms/entryTags:namesInEveryLanguage",
    "query",
    (actor, fixture) => actor.query(api.cms.entryTags.namesInEveryLanguage, { tagIds: [fixture.entryTagId] }),
    { check: (value) => expect(value).toMatchObject([{ firstName: "Cars", names: {}, hidden: false }]) }
  ),
  allActors(
    "cms/entryTags:publicNames",
    "query",
    (actor, fixture) => actor.query(api.cms.entryTags.publicNames, { tagIds: [fixture.entryTagId], locale: "en" }),
    { check: (value) => expect(Object.values(value as object)).toEqual(["Cars"]) }
  ),
  ownerOnly(
    "cms/tags:list",
    "query",
    (actor) => actor.query(api.cms.tags.list, {}),
    {
      check: (value) =>
        expect(value).toEqual([expect.objectContaining({ slug: "matrix" })]),
    }
  ),
  ownerOnly(
    "cms/tags:rename",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.tags.rename, {
        id: fixture.tagId,
        label: "Renamed",
      }),
    { value: null }
  ),
  ownerOnly(
    "cms/contentTypes:getContentTypeUsage",
    "query",
    (actor) => actor.query(api.cms.contentTypes.getContentTypeUsage, {}),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            // The matrix page and the setup Home, both Pages.
            expect.objectContaining({ type: "page", count: 2 }),
          ])
        ),
    }
  ),
  ownerOnly(
    "cms/contentTypes:getArchivedContentTypes",
    "query",
    (actor) => actor.query(api.cms.contentTypes.getArchivedContentTypes, {}),
    { value: [] }
  ),
  ownerOnly(
    "cms/contentTypes:setContentTypeArchived",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.contentTypes.setContentTypeArchived, {
        type: "page",
        archived: true,
      }),
    { value: ["page"] }
  ),
  ownerOnly(
    "cms/contentTypes:getUntranslatedContentTypes",
    "query",
    (actor) =>
      actor.query(api.cms.contentTypes.getUntranslatedContentTypes, {}),
    { value: [] }
  ),
  ownerOnly(
    "cms/contentTypes:setContentTypeTranslation",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.contentTypes.setContentTypeTranslation, {
        pageType: "page",
        translated: true,
      }),
    { value: [] }
  ),
  ownerOnly(
    "cms/contentTypes:getContentTypeTranslationImpact",
    "query",
    (actor) =>
      actor.query(api.cms.contentTypes.getContentTypeTranslationImpact, {
        pageType: "page",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          hiddenVersions: { count: expect.any(Number) },
          linkingPages: { count: expect.any(Number) },
          childPages: { count: expect.any(Number) },
        }),
    }
  ),
  ownerOnly(
    "cms/blocks:getPresentationCatalog",
    "query",
    (actor) => actor.query(api.cms.blocks.getPresentationCatalog, {}),
    {
      check: (value) =>
        expect(value).toMatchObject({
          version: "block-presentations-v1",
          revision: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
          installedTypes: expect.arrayContaining(["fixture-hero"]),
          entries: expect.arrayContaining([
            expect.objectContaining({ type: "fixture-hero", id: "default" }),
          ]),
        }),
    }
  ),
  ownerOnly(
    "cms/blocks:setPresentationArchived",
    "mutation",
    async (actor) =>
      actor.mutation(api.cms.blocks.setPresentationArchived, {
        type: "fixture-hero",
        presentationId: "centered",
        archived: true,
        expectedCatalogRevision: (await readBlockPresentationCatalog())
          .revision,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          revision: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
          entries: expect.arrayContaining([
            expect.objectContaining({
              type: "fixture-hero",
              id: "centered",
              state: "archived",
            }),
          ]),
        }),
    },
    async (t, state) => {
      const fixture = await setupContent(t, state)
      await t.run(async (ctx) => {
        const settings = await ctx.db.query("siteSettings").unique()
        if (!settings) throw new Error("Matrix settings fixture missing")
        await ctx.db.patch(settings._id, { onboardingCompletedAt: 1 })
      })
      return fixture
    },
    async (t) => {
      const membership = await t.run(
        async (ctx) =>
          (await ctx.db.query("siteSettings").unique())
            ?.archivedBlockPresentationsV1
      )
      expect(membership).toEqual([
        { type: "fixture-hero", presentationId: "centered" },
      ])
    }
  ),
  ownerOnly(
    "cms/blocks:getBlockAuthoringState",
    "query",
    (actor) => actor.query(api.cms.blocks.getBlockAuthoringState, {}),
    {
      check: (value) =>
        expect(value).toMatchObject({
          settingsId: expect.any(String),
          contracts: expect.any(String),
          archivedTypes: [],
          registeredTypes: expect.arrayContaining(["fixture-hero"]),
          installedTypes: expect.arrayContaining(["fixture-hero"]),
        }),
    }
  ),
  ownerOnly(
    "cms/blocks:getArchivedBlockTypes",
    "query",
    (actor) => actor.query(api.cms.blocks.getArchivedBlockTypes, {}),
    { value: [] }
  ),
  ownerOnly(
    "cms/blockLibrary:getBlockUsageSummary",
    "query",
    (actor) =>
      actor.query(optional.blockLibrary.getBlockUsageSummary, {
        type: "fixture-hero",
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ pageCount: 0, usageCount: 0 }),
    }
  ),
  ownerOnly(
    "cms/blockLibrary:getBlockPublicUse",
    "query",
    (actor) =>
      actor.query(optional.blockLibrary.getBlockPublicUse, {
        type: "fixture-hero",
      }),
    { value: { pages: 0, inMenu: false } }
  ),
  ownerOnly(
    "cms/relations:searchTargets",
    "query",
    (actor) =>
      actor.query(api.cms.relations.searchTargets, {
        pageTypes: ["page"],
        locale: "en",
      }),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ title: "Matrix Page" }),
          ])
        ),
    }
  ),
  ownerOnly(
    "cms/relations:getReferenceCard",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.relations.getReferenceCard, {
        id: fixture.pageId,
        locale: "en",
      }),
    { check: (value) => expect(value).toMatchObject({ title: "Matrix Page" }) }
  ),
  ownerOnly(
    "cms/search:searchPages",
    "query",
    (actor) => actor.query(optional.search.searchPages, { query: "Matrix" }),
    // The admin search reads rows only on the old publication path.
    { value: [] }
  ),
  ownerOnly(
    "cms/search:searchMedia",
    "query",
    (actor) => actor.query(optional.search.searchMedia, { query: "matrix" }),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ filename: "matrix.png" }),
          ])
        ),
    }
  ),
  ownerOnly(
    "cms/menus:getConfiguredSiteUrl",
    "query",
    (actor) => actor.query(api.cms.menus.getConfiguredSiteUrl, {}),
    { value: "https://example.test" }
  ),
  ownerOnly(
    "cms/menus:getCanonical",
    "query",
    (actor) => actor.query(api.cms.menus.getCanonical, { slug: "main" }),
    { value: { slug: "main", nav: [], updatedAt: 1 } }
  ),
  ownerOnly(
    "cms/menus:getResolvedForEditor",
    "query",
    (actor, fixture) =>
      actor.query(api.cms.menus.getResolvedForEditor, {
        slug: "main",
        locale: "en",
        languageVersion: fixture.languageVersion,
      }),
    { value: { slug: "main", nav: [] } }
  ),
  ownerOnly(
    "cms/menus:countMenuTextMissing",
    "query",
    (actor) =>
      actor.query(api.cms.menus.countMenuTextMissing, { locales: ["en"] }),
    { value: { en: 0 } }
  ),
  ownerOnly(
    "cms/menus:listSlugs",
    "query",
    (actor) => actor.query(api.cms.menus.listSlugs, {}),
    { value: ["main"] }
  ),
  ownerOnly(
    "cms/menus:saveCanonical",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.menus.saveCanonical, {
        slug: "main",
        locale: "en",
        nav: [],
      }),
    {
      check: (value) =>
        expect(value).toEqual({
          id: expect.any(String),
          updatedAt: expect.any(Number),
        }),
    }
  ),
  ownerOnly(
    "cms/menus:createCanonical",
    "mutation",
    (actor) =>
      actor.mutation(api.cms.menus.createCanonical, { slug: "footer" }),
    { check: (value) => expect(value).toEqual(expect.any(String)) }
  ),
  ownerOnly(
    "cms/menus:softDelete",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.menus.softDelete, { id: fixture.menuId }),
    { value: null }
  ),
  ownerOnly(
    "cms/menus:remove",
    "mutation",
    (actor, fixture) =>
      actor.mutation(api.cms.menus.remove, { id: fixture.menuId }),
    { value: null }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:getContactSetupForAdmin",
    "query",
    (actor) => actor.query(optional.formSubmissions.getContactSetupForAdmin, {}),
    { check: (value) => expect(value).toEqual({ secretMissing: expect.any(Boolean) }) }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:listForAdmin",
    "query",
    (actor) => actor.query(optional.formSubmissions.listForAdmin, {}),
    {
      check: (value) =>
        expect(value).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              start: expect.stringContaining("Matrix"),
            }),
          ])
        ),
    }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:listForAdminPaginated",
    "query",
    (actor) =>
      actor.query(optional.formSubmissions.listForAdminPaginated, {
        paginationOpts: { numItems: 10, cursor: null },
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({
          page: [
            expect.objectContaining({
              start: expect.stringContaining("Matrix"),
            }),
          ],
        }),
    }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:listFormsForAdmin",
    "query",
    (actor) => actor.query(optional.formSubmissions.listFormsForAdmin, {}),
    { value: [{ form: "contact", name: null, deleted: false }] }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:getForAdmin",
    "query",
    (actor, fixture) =>
      actor.query(optional.formSubmissions.getForAdmin, {
        id: fixture.submissionId,
      }),
    {
      check: (value) =>
        expect(value).toMatchObject({ lines: [{ name: "name", value: "Matrix" }, { name: "email" }, { name: "message" }] }),
    }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:markRead",
    "mutation",
    (actor, fixture) =>
      actor.mutation(optional.formSubmissions.markRead, {
        id: fixture.submissionId,
        read: true,
      }),
    { value: null }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:sendAgain",
    "mutation",
    (actor, fixture) => actor.mutation(optional.formSubmissions.sendAgain, {
      id: fixture.submissionId, expectedResendCount: 0,
    }),
    { value: { status: "blocked", reason: "pending" } }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:remove",
    "mutation",
    (actor, fixture) => actor.mutation(optional.formSubmissions.remove, { id: fixture.submissionId }),
    { value: null }
  ),
  inboxOwnerOnly(
    "cms/formSubmissions:getCounts",
    "query",
    (actor) => actor.query(optional.formSubmissions.getCounts, {}),
    { value: { total: 1, unread: 1, failed: 0 } }
  ),
]
