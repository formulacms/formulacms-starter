import { ConvexError, v } from "convex/values"
import { customCtx, customQuery } from "convex-helpers/server/customFunctions"
import { mutation, query, type QueryCtx } from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import { requireInstallationOwner, requireOperationAccess } from "../lib/access/policy"
import { readOwnerState } from "../lib/access/owner"
import { pageJobOutputContractSupported } from "../lib/ai/pageJobEligibility"
import { ARCHIVED_BLOCK_TYPES, INSTALLED_BLOCK_TYPES, REGISTERED_BLOCK_TYPES, readBlockDefinition } from "../lib/blocks"
import { isBlockModuleRendered } from "../lib/blocks/identity"
import { isPlaceholderImage } from "../lib/blocks/primitives"
import { requireBlockTypeRetirementPermission } from "../lib/blocks/permissions"
import { switchedOn } from "../lib/menu"
import { itemsWithBlocks } from "../lib/menu/references"
import { readBlockModuleAvailability } from "../lib/modules/state"
import { BLOCK_BACKGROUND_PROOF, BLOCK_DELETE_PROOF, verifyLocalAiAuditProof } from "../lib/localAiAuditProof"
import { readPublicLocales } from "../lib/language/state"
import { readPagePurgeMarker } from "../lib/publishing/pagePurge"
import { readPublicationAuthority } from "../lib/publishing/snapshots"
import {
  readBlockOccurrenceCounter,
  readBlockOccurrenceState,
  BLOCK_OCCURRENCE_EPOCH,
} from "../lib/publishing/staging"
import { occurrencePresentationId } from "../lib/blocks/occurrencePresentation"

const occurrenceOwnerQuery = customQuery(
  query,
  customCtx(async (ctx) => ({ owner: await requireOperationAccess(ctx) }))
)

/** Reads only initialized namespace totals; never walks retained source history. */
export const getBlockPresentationUsageSummary = occurrenceOwnerQuery({
  args: { type: v.string(), presentationIds: v.array(v.string()) },
  returns: v.union(
    v.object({
      status: v.literal("ready"),
      counts: v.record(v.string(), v.number()),
    }),
    v.object({ status: v.literal("unavailable") })
  ),
  handler: async (ctx, { type, presentationIds }) => {
    const unavailable = { status: "unavailable" as const }
    if (
      !(REGISTERED_BLOCK_TYPES as readonly string[]).includes(type) ||
      presentationIds.length > 3 ||
      presentationIds.some((id) => occurrencePresentationId(id) !== id)
    )
      return unavailable
    const state = await readBlockOccurrenceState(ctx)
    if (
      !state ||
      state.status !== "ready" ||
      state.epoch !== BLOCK_OCCURRENCE_EPOCH ||
      state.unknownInvalidSources !== 0 ||
      state.verificationFailed
    )
      return unavailable
    const integrity = await readBlockOccurrenceCounter(ctx, type, "default")
    if (
      !integrity ||
      integrity.epoch !== state.epoch ||
      integrity.invalidSources !== 0
    )
      return unavailable
    const counts: Record<string, number> = {}
    for (const id of new Set(presentationIds)) {
      const counter =
        id === "default"
          ? integrity
          : await readBlockOccurrenceCounter(ctx, type, id)
      if (
        !counter ||
        counter.epoch !== state.epoch ||
        !Number.isSafeInteger(counter.count) ||
        counter.count < 0
      )
        return unavailable
      counts[id] = counter.count
    }
    return { status: "ready" as const, counts }
  },
})

/**
 * Block library authoring: the block-usage report behind retirement. The local
 * developer CLI and excluded block-library tools call it;
 * `getArchivedBlockTypes` stays core in `./blocks` for the editor picker.
 * This module imports `./pages`; `./pages` never imports it.
 */

// ─── Live block usage (LEGACY-REMOVE L5) ────────────────────────────────────
//
// One function decides what holds a Block Type "now". The count, the usage rows,
// the Delete check and the Update check all read it. "Now" means a row that
// Convex validates against the installed blocks, or that the public site or an
// editor can still bring back:
//   - language drafts (`locale_draft` rows);
//   - the current published version (`current_public` rows);
//   - the draft base of a language with no current version (a withdrawn
//     language: its base is the working copy);
//   - AI jobs that wait for review: their copies (typed `aiJobs` / `aiJobUnits`
//     fields) and the sections that they still have to write;
//   - the menus, in every language, also a menu in Trash: it can come back.
// Superseded publishes are stored as JSON text and never block a schema push, so
// they do not count for Delete (ADR-0045 amendment, 2026-11-22). Pages in Trash
// and pages queued for permanent delete still count until the purge removes them.
//
// Supported input (ADR-0045 amendment): 300 pages, 2 languages, a few AI jobs a
// week. Every read below is capped. A read that would pass its cap marks the
// scan incomplete; the Delete check then refuses instead of reporting 0.

/** Cap for each reference or language-state read: 300 pages x 2 languages = 600. */
export const BLOCK_USAGE_SCAN_CAP = 1000
const AI_JOB_SCAN_CAP = 200
const AI_UNIT_SCAN_CAP = 200
const CANDIDATE_REFERENCE_CAP = 256
const MENU_SCAN_CAP = 64
// Cap on how many page rows we return for display; the totals below always
// reflect the FULL scan, so the gate never undercounts.
const BLOCK_USAGE_DETAIL_LIMIT = 100
const AI_COPY_STATES = [
  "running",
  "canceling",
  "done",
  "failed",
  "canceled",
  "capped",
] as const

export const blockUseStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("published_version"),
  v.literal("withdrawn"),
  v.literal("archived"),
  v.literal("in_trash"),
  v.literal("being_erased"),
  v.literal("language_off"),
  v.literal("ai_job_running"),
  v.literal("ai_suggestion"),
  v.literal("ai_section_open")
)
type BlockUseStatus = typeof blockUseStatusValidator.type

type LiveUseKind =
  "draft" | "published" | "withdrawn" | "ai_running" | "ai_copy" | "ai_open"
type LiveUse = {
  pageId: Id<"pages">
  locale: string
  kind: LiveUseKind
  count: number
  /** A draft whose published version has the block too. It stays one use. */
  alsoPublished?: true
}
type PageScan = { uses: LiveUse[]; complete: boolean }
/** One item of a menu that holds the block. */
type MenuUse = {
  menuId: Id<"menus">
  itemId: string
  slug: string
  label: Record<string, string>
  trashed: boolean
  counts: Array<{ locale: string; count: number }>
}
type LiveScan = PageScan & { menus: MenuUse[] }
const isUsed = ({ uses, menus }: LiveScan) => uses.length + menus.length > 0

function safeCount(count: number): number {
  if (!Number.isSafeInteger(count) || count <= 0)
    throw new ConvexError("INVALID_BLOCK_PUBLICATION_USAGE")
  return count
}

function blocksOfType(value: unknown, type: string): number {
  const blocks = (value as { blocks?: unknown } | undefined)?.blocks
  if (!Array.isArray(blocks)) return 0
  return blocks.filter(
    (block) => (block as { type?: unknown } | null)?.type === type
  ).length
}

/**
 * Whether a job can still write its open sections, now or later. Only what can
 * never come back says no: a page that is gone or has a purge request (its
 * restore is refused), another owner after a recovery, an old output contract.
 * An archived page, Trash and a language that is off can come back. A running
 * job goes on without its owner. `expireJob` takes an expired job out of the scan.
 */
async function jobCanGoOn(
  ctx: QueryCtx,
  job: Doc<"aiJobs">
): Promise<boolean> {
  if (!pageJobOutputContractSupported(job)) return false
  const state = await readOwnerState(ctx)
  if (
    job.state !== "running" &&
    state.status === "ready" &&
    state.owner.authId !== job.authId
  )
    return false
  return (
    (await ctx.db.get("pages", job.pageId)) !== null &&
    (await readPagePurgeMarker(ctx, job.pageId)) === null
  )
}

async function scanAiCopies(
  ctx: QueryCtx,
  type: string,
  push: (use: LiveUse) => boolean
): Promise<boolean> {
  let complete = true
  for (const state of AI_COPY_STATES) {
    const jobs = await ctx.db
      .query("aiJobs")
      .withIndex("by_state_and_reviewedAt", (q) =>
        // Accept and Dismiss clear the copies of a job, then set `reviewedAt`.
        q.eq("state", state).eq("reviewedAt", undefined)
      )
      .take(AI_JOB_SCAN_CAP + 1)
    if (jobs.length > AI_JOB_SCAN_CAP) complete = false
    for (const job of jobs.slice(0, AI_JOB_SCAN_CAP)) {
      let count =
        blocksOfType(job.sourcePage, type) +
        blocksOfType(job.suggestion, type) +
        blocksOfType(job.sourcePage?.draft, type) +
        blocksOfType(job.suggestion?.draft, type)
      // No text of this type exists yet, so there is nothing to review.
      let onlyOpen = false
      if (count === 0) {
        const units = await ctx.db
          .query("aiJobUnits")
          .withIndex("by_jobId_and_index", (q) => q.eq("jobId", job._id))
          .take(AI_UNIT_SCAN_CAP + 1)
        if (units.length > AI_UNIT_SCAN_CAP) complete = false
        let open = 0
        for (const unit of units.slice(0, AI_UNIT_SCAN_CAP))
          if (typeof unit.output === "object")
            count += unit.output.type === type ? 1 : 0
          else if (unit.kind === "write" && unit.blockType === type) open++
        // Still to write: a stopped job can be resumed.
        if (open && state !== "done" && (await jobCanGoOn(ctx, job))) {
          onlyOpen = count === 0
          count += open
        }
      }
      if (count === 0) continue
      const stop = push({
        pageId: job.pageId,
        locale: job.locale,
        kind:
          state === "running" || state === "canceling"
            ? "ai_running"
            : onlyOpen
              ? "ai_open"
              : "ai_copy",
        count,
      })
      if (stop) return complete
    }
  }
  return complete
}

async function scanMenus(ctx: QueryCtx, type: string): Promise<{ menus: MenuUse[]; complete: boolean }> {
  const rows = await ctx.db.query("menus").take(MENU_SCAN_CAP + 1)
  const menus = rows.slice(0, MENU_SCAN_CAP).flatMap(({ _id, slug, nav, deletedAt }) =>
    itemsWithBlocks(nav).flatMap(({ item, blocks }) => {
      const counts = Object.entries(blocks)
        .map(([locale, list]) => ({ locale, count: blocksOfType({ blocks: list }, type) }))
        .filter(({ count }) => count > 0)
        .sort((a, b) => a.locale.localeCompare(b.locale))
      return counts.length
        ? [{ menuId: _id, itemId: item.id, slug, label: item.label, trashed: deletedAt !== undefined, counts }]
        : []
    })
  )
  return { menus, complete: rows.length <= MENU_SCAN_CAP }
}

/** The one scan: the pages with their AI jobs, and the menus. */
async function scanLiveBlockUsage(
  ctx: QueryCtx,
  type: string,
  options: { stopAtFirst: boolean }
): Promise<LiveScan> {
  const pages = await scanPages(ctx, type, options)
  if (options.stopAtFirst && pages.uses.length > 0) return { ...pages, menus: [] }
  const { menus, complete } = await scanMenus(ctx, type)
  return { uses: pages.uses, menus, complete: pages.complete && complete }
}

/**
 * The scan of the pages. With `stopAtFirst` it returns as soon as one live use is found
 * (the Delete check); otherwise it returns every use (the summary). Counting
 * never depends on a status lookup: a row whose page or language cannot be
 * read still counts. It does not filter on enabled languages, so a hidden
 * language's version stays counted.
 */
async function scanPages(
  ctx: QueryCtx,
  type: string,
  { stopAtFirst }: { stopAtFirst: boolean }
): Promise<PageScan> {
  const uses = new Map<string, LiveUse>()
  let complete = true
  const add = (key: string, use: LiveUse): boolean => {
    if (!uses.has(key)) uses.set(key, use)
    return stopAtFirst
  }
  const take = (n: number) => (stopAtFirst ? 1 : n + 1)

  // 1. Language drafts.
  const drafts = await ctx.db
    .query("pagePublicationBlockReferences")
    .withIndex("by_blockType_and_sourceKind", (q) =>
      q.eq("blockType", type).eq("sourceKind", "locale_draft")
    )
    .take(take(BLOCK_USAGE_SCAN_CAP))
  if (!stopAtFirst && drafts.length > BLOCK_USAGE_SCAN_CAP) complete = false
  for (const row of drafts.slice(0, BLOCK_USAGE_SCAN_CAP)) {
    if (
      row.sourceKind === "locale_draft" &&
      add(`${row.pageId}|${row.locale}`, {
        pageId: row.pageId,
        locale: row.locale,
        kind: "draft",
        count: safeCount(row.count),
      })
    )
      return { uses: [...uses.values()], complete }
  }

  // 2. The current published version.
  const published = await ctx.db
    .query("pagePublicationBlockReferences")
    .withIndex("by_blockType_and_sourceKind", (q) =>
      q.eq("blockType", type).eq("sourceKind", "current_public")
    )
    .take(take(BLOCK_USAGE_SCAN_CAP))
  if (!stopAtFirst && published.length > BLOCK_USAGE_SCAN_CAP) complete = false
  for (const row of published.slice(0, BLOCK_USAGE_SCAN_CAP)) {
    if (row.sourceKind !== "current_public") continue
    const key = `${row.pageId}|${row.locale}`
    const draft = uses.get(key)
    if (draft) {
      safeCount(row.count)
      draft.alsoPublished = true
      continue
    }
    if (
      add(key, {
        pageId: row.pageId,
        locale: row.locale,
        kind: "published",
        count: safeCount(row.count),
      })
    )
      return { uses: [...uses.values()], complete }
  }

  // 3. The draft base of each language that has no current version.
  const states = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_hasCurrentSnapshot_and_locale", (q) =>
      q.eq("hasCurrentSnapshot", false)
    )
    .take(BLOCK_USAGE_SCAN_CAP + 1)
  if (states.length > BLOCK_USAGE_SCAN_CAP) complete = false
  for (const state of states.slice(0, BLOCK_USAGE_SCAN_CAP)) {
    if (!state.draftBaseSnapshotId) continue
    const key = `${state.pageId}|${state.locale}`
    if (uses.has(key)) continue
    const snapshot = await ctx.db.get(
      "pagePublishedSnapshots",
      state.draftBaseSnapshotId
    )
    if (!snapshot) {
      // A draft base that points at a missing snapshot cannot be read, so it
      // could hide a use: fail closed.
      complete = false
      continue
    }
    const references = await ctx.db
      .query("pagePublicationBlockReferences")
      .withIndex("by_sourceKind_and_sourceId", (q) =>
        q.eq("sourceKind", "candidate").eq("sourceId", snapshot.candidateId)
      )
      .take(CANDIDATE_REFERENCE_CAP + 1)
    if (references.length > CANDIDATE_REFERENCE_CAP) complete = false
    let count = 0
    for (const reference of references.slice(0, CANDIDATE_REFERENCE_CAP))
      if (reference.blockType === type) count += safeCount(reference.count)
    if (
      count > 0 &&
      add(key, {
        pageId: state.pageId,
        locale: state.locale,
        kind: "withdrawn",
        count,
      })
    )
      return { uses: [...uses.values()], complete }
  }

  // 4. AI jobs that wait for review.
  const aiComplete = await scanAiCopies(ctx, type, (use) =>
    add(`ai|${uses.size}|${use.pageId}`, use)
  )
  if (!aiComplete) complete = false
  return { uses: [...uses.values()], complete }
}

/** Returns its scan: it found no use and is complete, so it equals the full scan. */
async function assertRetirementAllowed(
  ctx: QueryCtx,
  type: string
): Promise<LiveScan> {
  await requireBlockTypeRetirementPermission(ctx, type)
  const scan = await scanLiveBlockUsage(ctx, type, { stopAtFirst: true })
  if (isUsed(scan)) {
    throw new ConvexError("BLOCK_TYPE_REFERENCED_BY_PUBLICATION")
  }
  if (!scan.complete) throw new ConvexError("BLOCK_USAGE_CHECK_INCOMPLETE")
  return scan
}

export const assertBlockTypeRetirementAllowed = query({
  args: { type: v.string() },
  returns: v.null(),
  handler: async (ctx, { type }) => {
    await assertRetirementAllowed(ctx, type)
    return null
  },
})

/**
 * What a delete still has to know after its type check, which can outlive the
 * owner's 60-second login. The Next server signed this right for this one delete
 * when it checked the owner. A mutation that only reads: the right has an end,
 * and a query must not read the clock.
 */
export const readBlockDeleteState = mutation({
  args: {
    type: v.string(),
    authId: v.string(),
    deleteId: v.string(),
    auditProofExpiresAt: v.number(),
    auditProofSignature: v.string(),
  },
  returns: v.object({ complete: v.boolean(), used: v.boolean(), installed: v.boolean() }),
  handler: async (ctx, { auditProofExpiresAt, auditProofSignature, ...right }) => {
    const valid = await verifyLocalAiAuditProof(
      { proof: BLOCK_DELETE_PROOF, ...right },
      { auditProofExpiresAt, auditProofSignature }
    )
    const state = valid ? await readOwnerState(ctx) : null
    // One refusal for every reason: it never says which condition failed.
    if (state?.status !== "ready" || state.owner.authId !== right.authId)
      throw new ConvexError("BLOCK_DELETE_RIGHT_REFUSED")
    const scan = await scanLiveBlockUsage(ctx, right.type, { stopAtFirst: true })
    return {
      complete: scan.complete,
      used: isUsed(scan),
      installed: (INSTALLED_BLOCK_TYPES as readonly string[]).includes(right.type),
    }
  },
})

/** Below the read limit of one transaction, with room for the scan itself. */
const PHOTO_SCAN_TEXT_CAP = 6_000_000

/** Whether a page or a menu has a photo of the site owner in the background field of this block: in a draft, the published
 * version or a withdrawn one, of every language, also in Trash. Yes also when not every page or version could be read. An AI job
 * copies the page, so it needs no look. */
async function mayHaveBackgroundPhotos(ctx: QueryCtx, type: string): Promise<boolean> {
  const { uses, menus, complete } = await scanLiveBlockUsage(ctx, type, { stopAtFirst: false })
  if (!complete) return true
  let left = PHOTO_SCAN_TEXT_CAP
  const hasPhoto = (value: unknown): boolean => {
    if (typeof value !== "object" || value === null) return false
    const { type: its, primary } = value as { type?: unknown; primary?: { background?: unknown } }
    const photo = its === type ? primary?.background : undefined
    return (typeof photo === "object" && photo !== null && !isPlaceholderImage(photo)) || Object.values(value).some(hasPhoto)
  }
  const read = (text: string) => {
    left -= text.length
    return hasPhoto(JSON.parse(text))
  }
  for (const id of new Set(menus.map(({ menuId }) => menuId))) {
    const menu = await ctx.db.get("menus", id)
    if (!menu || read(JSON.stringify(menu.nav))) return true
  }
  const places = new Map(uses.filter(({ kind }) => !kind.startsWith("ai_")).map((use) => [`${use.pageId}|${use.locale}`, use]))
  for (const { pageId, locale } of places.values()) {
    if (left <= 0) return true
    const draft = await ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).first()
    if (draft && read(JSON.stringify(draft.content))) return true
    const state = await ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).first()
    for (const id of new Set([state?.currentSnapshotId, state?.draftBaseSnapshotId])) {
      if (!id) continue
      const snapshot = await ctx.db.get("pagePublishedSnapshots", id)
      const candidate = snapshot && await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId)
      if (!candidate || read(candidate.payloadJson)) return true
    }
  }
  return false
}

/**
 * What Save and Undo of a background picture have to know after their type check, which can outlive the owner login:
 * the fields that Convex has now and, when asked, whether a page can have a photo in the field. With a right that the Next server
 * signed, as `readBlockDeleteState`; without one the login counts.
 */
export const readBlockBackgroundState = mutation({
  args: {
    type: v.string(),
    withPhotos: v.boolean(),
    right: v.optional(v.object({
      authId: v.string(),
      changeId: v.string(),
      auditProofExpiresAt: v.number(),
      auditProofSignature: v.string(),
    })),
  },
  returns: v.object({ fields: v.union(v.string(), v.null()), photos: v.boolean() }),
  handler: async (ctx, { type, withPhotos, right }) => {
    if (right) {
      const { auditProofExpiresAt, auditProofSignature, ...its } = right
      const valid = await verifyLocalAiAuditProof(
        { proof: BLOCK_BACKGROUND_PROOF, type, ...its },
        { auditProofExpiresAt, auditProofSignature }
      )
      const state = valid ? await readOwnerState(ctx) : null
      if (state?.status !== "ready" || state.owner.authId !== its.authId)
        throw new ConvexError("BLOCK_BACKGROUND_RIGHT_REFUSED")
    } else await requireInstallationOwner(ctx)
    const definition = readBlockDefinition(type)
    return {
      fields: definition ? JSON.stringify(definition) : null,
      photos: withPhotos && (await mayHaveBackgroundPhotos(ctx, type)),
    }
  },
})

type BlockUsageSummary = {
  archived: boolean
  complete: boolean
  hasHistory: boolean
  pageCount: number
  deletedPageCount: number
  usageCount: number
  pages: Array<{
    pageId: Id<"pages">
    title: string
    slug: string
    locales: string[]
    count: number
    deleted: boolean
    uses: Array<{ locale: string; status: BlockUseStatus; count: number }>
  }>
  menus: Array<{
    menuId: Id<"menus">
    itemId: string
    slug: string
    item: string
    uses: Array<{ locale: string; status: BlockUseStatus; count: number }>
  }>
}

type PageContext = {
  page: Doc<"pages"> | null
  lifecycle: "active" | "archived" | "trashed" | null
  marker: Doc<"pagePurges"> | null
}

async function readPageContext(
  ctx: QueryCtx,
  pageId: Id<"pages">
): Promise<PageContext> {
  const [page, state, marker] = await Promise.all([
    ctx.db.get("pages", pageId),
    ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .first(),
    readPagePurgeMarker(ctx, pageId),
  ])
  return { page, lifecycle: state?.lifecycleState ?? null, marker }
}

async function hasDraftRow(
  ctx: QueryCtx,
  pageId: Id<"pages">,
  locale: string
): Promise<boolean> {
  return (
    (await ctx.db
      .query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .first()) !== null
  )
}

async function statusOf(
  ctx: QueryCtx,
  use: LiveUse,
  context: PageContext,
  enabledLocales: ReadonlySet<string>
): Promise<BlockUseStatus> {
  if (use.kind === "ai_running") return "ai_job_running"
  if (use.kind === "ai_copy") return "ai_suggestion"
  if (use.kind === "ai_open") return "ai_section_open"
  if (context.marker) return "being_erased"
  if (!context.page || context.lifecycle === "trashed") return "in_trash"
  if (context.lifecycle === "archived") return "archived"
  if (!enabledLocales.has(use.locale)) return "language_off"
  if (use.kind === "withdrawn") return "withdrawn"
  if (use.kind === "draft") return use.alsoPublished ? "published" : "draft"
  // The current published version holds the block. With no language draft row
  // the working copy is that version, so the page shows as "Published"; with a
  // draft row that no longer holds the block, only a publish removes it.
  return (await hasDraftRow(ctx, use.pageId, use.locale))
    ? "published_version"
    : "published"
}

function titleFromContent(content: unknown): string {
  const title = (content as { title?: unknown } | null)?.title
  return typeof title === "string" ? title.trim() : ""
}

/** Real page title and address, read for one language at a time and only for the
 * displayed pages: the language draft, else the draft base or current version. */
async function pageTitleAndSlug(
  ctx: QueryCtx,
  pageId: Id<"pages">,
  context: PageContext,
  locales: string[]
): Promise<{ title: string; slug: string }> {
  if (!context.page && !context.marker)
    return { title: "Unavailable Page", slug: "" }
  if (context.marker) {
    const titles = context.marker.localizedTitles
    const title =
      locales.map((locale) => titles[locale]).find(Boolean) ??
      Object.values(titles).find(Boolean) ??
      context.marker.slug
    return { title: title || "Untitled", slug: context.marker.slug }
  }
  const fallbackSlug = context.page?.slug ?? ""
  for (const locale of locales) {
    const draft = await ctx.db
      .query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .first()
    if (draft) {
      const title = titleFromContent(draft.content)
      if (title) return { title, slug: draft.slug }
      continue
    }
    const state = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .first()
    const snapshotId = state?.currentSnapshotId ?? state?.draftBaseSnapshotId
    const snapshot = snapshotId
      ? await ctx.db.get("pagePublishedSnapshots", snapshotId)
      : null
    const candidate = snapshot
      ? await ctx.db.get(
          "pageLocalePublicationCandidates",
          snapshot.candidateId
        )
      : null
    if (!candidate) continue
    try {
      const localized = (
        JSON.parse(candidate.payloadJson) as {
          localized?: { slug?: unknown; content?: unknown }
        }
      ).localized
      const title = titleFromContent(localized?.content)
      if (title)
        return {
          title,
          slug:
            typeof localized?.slug === "string" ? localized.slug : fallbackSlug,
        }
    } catch {
      // An unreadable payload only loses the title; the use still counts.
    }
  }
  return { title: fallbackSlug || "Untitled", slug: fallbackSlug }
}

/** More pages than this are "more than 100". */
const PUBLIC_USE_PAGES = 100
/** Published versions that one answer reads. Each can be large. */
const PUBLIC_USE_READS = 200

/**
 * Where visitors see the block now, for the sentence after Save: pages and menus
 * that are public, without a block, a menu item or a module that is off. Null: not
 * known. Delete never reads it: a hidden block also holds its type (the scan above).
 */
export const getBlockPublicUse = query({
  args: { type: v.string() },
  returns: v.union(v.null(), v.object({ pages: v.number(), inMenu: v.boolean() })),
  handler: async (ctx, { type }) => {
    await requireOperationAccess(ctx)
    const [settings, authority, moduleAvailability, menus] = await Promise.all([
      ctx.db.query("siteSettings").first(),
      readPublicationAuthority(ctx),
      readBlockModuleAvailability(ctx),
      ctx.db.query("menus").take(MENU_SCAN_CAP + 1),
    ])
    if (menus.length > MENU_SCAN_CAP) return null
    if (!isBlockModuleRendered(readBlockDefinition(type), { moduleAvailability })) return { pages: 0, inMenu: false }
    const isShown = (blocks: unknown) => Array.isArray(blocks) &&
      blocks.some((block: { type?: unknown; enabled?: unknown } | null) => block?.type === type && block.enabled !== false)
    const defaultLocale = settings?.defaultLocale
    const publicLocales = new Set(defaultLocale === undefined ? settings?.enabledLocales : await readPublicLocales(
      ctx,
      { enabledLocales: settings?.enabledLocales ?? [defaultLocale], defaultLocale, homePageId: settings?.homePageId },
      authority
    ))
    const inMenu = menus.some(({ nav, deletedAt }) => deletedAt === undefined && itemsWithBlocks(switchedOn(nav)).some(({ blocks }) =>
      Object.entries(blocks).some(([locale, list]) => publicLocales.has(locale) && isShown(list))))
    const pages = new Set<Id<"pages">>()
    let reads = 0
    for await (const row of ctx.db.query("pagePublicationBlockReferences")
      .withIndex("by_blockType_and_sourceKind", (q) => q.eq("blockType", type).eq("sourceKind", "current_public"))) {
      if (row.sourceKind !== "current_public" || !publicLocales.has(row.locale) || pages.has(row.pageId)) continue
      if (pages.size > PUBLIC_USE_PAGES) break
      if (++reads > PUBLIC_USE_READS) return null
      const { page, lifecycle, marker } = await readPageContext(ctx, row.pageId)
      if (!page || marker || lifecycle === "trashed" || lifecycle === "archived") continue
      const snapshot = await ctx.db.get("pagePublishedSnapshots", row.sourceId)
      const candidate = snapshot && await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId)
      if (!candidate) return null
      const { localized } = JSON.parse(candidate.payloadJson) as { localized?: { content?: { blocks?: unknown } } }
      if (isShown(localized?.content?.blocks)) pages.add(row.pageId)
    }
    return { pages: pages.size, inMenu }
  },
})

export const getBlockUsageSummary = query({
  args: {
    type: v.string(),
    // The delete consumer binds this final read to the current retirement
    // authority: the guard runs first and refuses on any live use.
    forRetirement: v.optional(v.literal(true)),
    // Deprecated/ignored: the scan always covers every live use.
    // Kept optional so existing callers compile.
    limit: v.optional(v.number()),
  },
  returns: v.object({
    archived: v.boolean(),
    // False when a read passed its cap: the counts below are then a lower
    // bound and `usageCount` is never 0.
    complete: v.boolean(),
    // Retained publish history still holds this type. It does not block
    // Delete; a breaking Update still reads it (decision U).
    hasHistory: v.boolean(),
    pageCount: v.number(),
    // Pages in Trash, including pages queued for permanent delete.
    deletedPageCount: v.number(),
    usageCount: v.number(),
    pages: v.array(
      v.object({
        pageId: v.id("pages"),
        title: v.string(),
        slug: v.string(),
        locales: v.array(v.string()),
        count: v.number(),
        deleted: v.boolean(),
        uses: v.array(
          v.object({
            locale: v.string(),
            status: blockUseStatusValidator,
            count: v.number(),
          })
        ),
      })
    ),
    // One entry per menu item, with its name in the main language. A menu is
    // live at Save, so its blocks are "published".
    menus: v.array(
      v.object({
        menuId: v.id("menus"),
        itemId: v.string(),
        slug: v.string(),
        item: v.string(),
        uses: v.array(
          v.object({
            locale: v.string(),
            status: blockUseStatusValidator,
            count: v.number(),
          })
        ),
      })
    ),
  }),
  handler: async (ctx, { type, forRetirement }): Promise<BlockUsageSummary> => {
    // Block-usage report is an owner-only settings surface.
    await requireOperationAccess(ctx)
    const retirementScan = forRetirement
      ? await assertRetirementAllowed(ctx, type)
      : undefined
    const [firstUse, scan, settings, history] = await Promise.all([
      ctx.db.query("blockTypeFirstUses").withIndex("by_type", (q) => q.eq("type", type)).unique(),
      retirementScan ?? scanLiveBlockUsage(ctx, type, { stopAtFirst: false }),
      ctx.db.query("siteSettings").first(),
      ctx.db
        .query("pagePublicationBlockReferences")
        .withIndex("by_blockType_and_sourceKind", (q) =>
          q.eq("blockType", type).eq("sourceKind", "candidate")
        )
        .first(),
    ])
    const enabledLocales = new Set(
      settings?.enabledLocales ??
        (settings?.defaultLocale ? [settings.defaultLocale] : [])
    )
    const byPage = new Map<Id<"pages">, LiveUse[]>()
    for (const use of scan.uses) {
      byPage.set(use.pageId, [...(byPage.get(use.pageId) ?? []), use])
    }
    let usageCount = 0
    for (const use of [...scan.uses, ...scan.menus.flatMap(({ counts }) => counts)]) usageCount += use.count
    if (!Number.isSafeInteger(usageCount))
      throw new ConvexError("INVALID_BLOCK_PUBLICATION_USAGE")
    let deletedPageCount = 0
    const pages: BlockUsageSummary["pages"] = []
    for (const [pageId, pageUses] of byPage) {
      const context = await readPageContext(ctx, pageId)
      // Page-level state only: AI copies are never "in Trash" even when their
      // page is. The Trash tile counts every page, the rows only the first 100.
      const deleted =
        (context.marker !== null ||
          !context.page ||
          context.lifecycle === "trashed") &&
        pageUses.some(
          ({ kind }) =>
            kind !== "ai_running" && kind !== "ai_copy" && kind !== "ai_open"
        )
      if (deleted) deletedPageCount++
      if (pages.length >= BLOCK_USAGE_DETAIL_LIMIT) continue
      const rows = await Promise.all(
        pageUses.map(async (use) => ({
          locale: use.locale,
          status: await statusOf(ctx, use, context, enabledLocales),
          count: use.count,
        }))
      )
      const locales = [...new Set(rows.map(({ locale }) => locale))].sort()
      pages.push({
        pageId,
        ...(await pageTitleAndSlug(ctx, pageId, context, locales)),
        locales,
        count: rows.reduce((sum, row) => sum + row.count, 0),
        deleted,
        uses: rows,
      })
    }
    return {
      archived: ARCHIVED_BLOCK_TYPES.includes(type),
      complete: scan.complete,
      hasHistory: history !== null || firstUse !== null,
      pageCount: byPage.size,
      deletedPageCount,
      // An unfinished scan never reports 0.
      usageCount: scan.complete ? usageCount : Math.max(usageCount, 1),
      pages,
      menus: scan.menus.map(({ menuId, itemId, slug, label, trashed, counts }) => ({
        menuId,
        itemId,
        slug,
        item: label[settings?.defaultLocale ?? ""] || Object.values(label).find(Boolean) || "",
        uses: counts.map(({ locale, count }) => ({
          locale,
          status: trashed ? "in_trash" as const : enabledLocales.has(locale) ? "published" as const : "language_off" as const,
          count,
        })),
      })),
    }
  },
})
