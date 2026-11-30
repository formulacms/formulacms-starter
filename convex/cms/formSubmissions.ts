// Public contact form submissions + admin inbox.
//
// ADR-0026 §2 (public-endpoint hardening) + §5 (failure recording):
//   - `submitContact` is a PUBLIC mutation: anyone can call it, but it is
//     defended by a honeypot, RFC-lite input validation, a server-signed IP
//     proof, and the two rate-limit policies declared in
//     `convex/lib/rateLimits.ts` (`contactPerIp` token bucket +
//     `contactGlobal` fixed-window ceiling). Signed callers without a verified
//     address share `contactUnverified`; unsigned callers are refused.
//   - Rate-limited submissions return a typed refusal and persist nothing.
//   - Email delivery is queued through the private FormulaCMS boundary. Action
//     Retrier receives only an opaque event ID; the shared completion callback
//     patches normalized delivery truth back onto this row.
//   - Admin reads use `submissions:list`; read-state writes use
//     `submissions:update`. The inbox is a PII-bearing data resource, not a
//     projection of general settings authority.

import { ConvexError, v } from "convex/values"
import { paginationOptsValidator } from "convex/server"
import { env, internalMutation, mutation, query, type MutationCtx } from "../_generated/server"
import type { Doc } from "../_generated/dataModel"
import { api, internal } from "../_generated/api"
import { eraseContactEmailEvents, getEmailSendBlockReason, queueFormulaCmsEmail } from "../email"
import { emailDeliveryFailureReasonValidator, type QueuedEmailMessage } from "../lib/email/delivery"
import { requireInstallationOwner } from "../lib/access/policy"
import { CONTACT_UNVERIFIED_ADDRESS, verifyContactIpProof } from "../lib/contactIpProof"
import { limitContactSubmission } from "../lib/rateLimits"
import { readModuleState, resolveOptionalModuleGuardState, requireOwnerAndOptionalModule } from "../lib/modules/state"
import { SCHEMA_VERSION } from "../lib/versions"
import * as z from "zod"
import { NoOp } from "convex-helpers/server/customFunctions"
import { zCustomMutation, zid } from "convex-helpers/server/zod4"
import {
  contactFormSchema,
  contactFormIdSchema,
  contactPayloadSchema,
} from "../../lib/forms/contact"
import { contactPayloadValidator } from "../lib/formPayloads"
import { CONTACT_RESEND_COOLDOWN_MS } from "../../lib/forms/not-sent-reason"
import { publicPathForSubmission } from "../../lib/pages/url"

// ─── Helpers ─────────────────────────────────────────────────────────────────

function clamp(input: string, max: number): string {
  return input.length > max ? input.slice(0, max) : input
}

function normalizeSourcePath(input: string | undefined): string | undefined {
  if (input === undefined) return undefined
  const value = clamp(input.trim(), 500)
  if (value.length === 0) return undefined
  if (!value.startsWith("/") || value.startsWith("//")) return undefined
  return value
}

function normalizeSourceLocale(input: string | undefined): string | undefined {
  if (input === undefined) return undefined
  const value = clamp(input.trim(), 32)
  if (value.length === 0) return undefined
  return /^[a-z]{2,3}(?:-[A-Z0-9]{2,8})?$/.test(value) ? value : undefined
}

type ContactNotification = Pick<Doc<"formSubmissions">,
  "_id" | "payload" | "sourcePath" | "sourceLocale" | "createdAt">

type ContactNotificationCopy = {
  subject: string; from: string; at: string; page: string
  locale: string; message: string; id: string; unknown: string
}

// Owners add a language by adding a table. Notifications remain plain text.
const CONTACT_NOTIFICATION_COPY: Readonly<Record<string, ContactNotificationCopy>> = {
  en: {
    subject: "New contact submission from {name}", from: "From:", at: "At:",
    page: "Page:", locale: "Locale:", message: "Message:",
    id: "Submission ID:", unknown: "(unknown)",
  },
  fr: {
    subject: "Nouveau message de {name}", from: "De :", at: "Reçu le :",
    page: "Page :", locale: "Langue :", message: "Message :",
    id: "ID du message :", unknown: "(inconnue)",
  },
}

/** Rebuild from the stored entry; completed delivery events no longer hold text. */
async function contactNotificationMessage(
  ctx: MutationCtx,
  submission: ContactNotification,
  to: string
): Promise<QueuedEmailMessage> {
  const { defaultLocale } = await ctx.runQuery(api.cms.settings.getSiteConfig, {})
  const copy = CONTACT_NOTIFICATION_COPY[defaultLocale.toLowerCase()] ?? CONTACT_NOTIFICATION_COPY.en!
  const { name, email, message } = submission.payload
  const path = publicPathForSubmission(submission.sourcePath, submission.sourceLocale, defaultLocale)
  return {
    to,
    replyTo: email,
    subject: copy.subject.replace("{name}", () => name).replace(/[\r\n]+/g, " "),
    text: [
      `${copy.from} ${name} <${email}>`,
      `${copy.at} ${new Date(submission.createdAt).toISOString()}`,
      `${copy.page} ${path ?? copy.unknown}`,
      `${copy.locale} ${submission.sourceLocale ?? copy.unknown}`,
      "", copy.message, message, "", `— ${copy.id} ${submission._id}`,
    ].join("\n"),
  }
}

// Bounded badge count. These rows carry the full submission payload (PII), so
// each `.take(COUNT_LIMIT)` is real database I/O — and `getCounts` is
// subscribed by the admin sidebar on every screen, i.e. paid on every admin
// page view. A sidebar badge does not need precision past 99: the badge
// already renders "99+" above that, so a ceiling of 100 is the smallest bound
// that keeps every displayed value truthful.
export const isAvailable = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => (await resolveOptionalModuleGuardState(ctx, "form")).effective,
})

// Setup status is owner/Inbox-only; no public configuration signal.
export const getContactSetupForAdmin = query({
  args: {},
  returns: v.object({ secretMissing: v.boolean() }),
  handler: async (ctx) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    return { secretMissing: !env.CONTACT_IP_PROOF_SECRET }
  },
})

const COUNT_LIMIT = 100
const zodMutation = zCustomMutation(mutation, NoOp)

// ─── Public: submit a contact-form entry ─────────────────────────────────────

export const submitContact = zodMutation({
  args: {
    ...contactFormSchema.shape,
    form: contactFormIdSchema,
    sourcePath: z.string().max(2_000).optional(),
    sourceLocale: z.string().max(32).optional(),
    ipHash: z.string().max(64).optional(),
    ipHashExpiresAt: z.number().optional(),
    ipHashSignature: z.string().max(64).optional(),
    userAgent: z.string().max(500).optional(),
  },
  returns: z.object({
    ok: z.boolean(),
    throttled: z.boolean(),
    submissionId: zid("formSubmissions").optional(),
    kind: z.literal("unavailable").or(z.literal("throttled")).optional(),
    retryAfter: z.number().optional(),
  }),
  handler: async (ctx, args) => {
    if (!(await resolveOptionalModuleGuardState(ctx, "form")).effective) {
      return { ok: false, throttled: false, kind: "unavailable" as const }
    }
    // Only the Server Action signs accepted calls. Missing or invalid proof,
    // including a missing Convex secret, refuses without revealing the check.
    const verifiedAddress = await verifyContactIpProof({
      ipHash: args.ipHash,
      expiresAt: args.ipHashExpiresAt,
      signature: args.ipHashSignature,
    })
    if (verifiedAddress === null) {
      return { ok: false, throttled: false, kind: "unavailable" as const }
    }
    const verifiedIpHash = verifiedAddress === CONTACT_UNVERIFIED_ADDRESS ? null : verifiedAddress

    // 1. Honeypot. Silent success: pretend we accepted it, do not write,
    //    do not consume rate-limit budget.
    if (args.x_f7k2 && args.x_f7k2.trim().length > 0) {
      return { ok: true, throttled: false }
    }

    // 2. Authored fields have already been normalized and validated by the
    //    shared Zod contract through `zCustomMutation`. Re-parse through the
    //    payload schema to build the stored record: this strips the honeypot
    //    and transport metadata, and means a field added to
    //    `contactPayloadSchema` reaches storage without editing this handler.
    const payload = contactPayloadSchema.parse(args)
    const { name, email, message } = payload

    // 3. Truncate userAgent.
    const userAgent =
      args.userAgent !== undefined ? clamp(args.userAgent, 500) : undefined

    const sourcePath = normalizeSourcePath(args.sourcePath)
    const sourceLocale = normalizeSourceLocale(args.sourceLocale)

    const now = Date.now()

    const limit = await limitContactSubmission(ctx, verifiedIpHash)
    if (!limit.ok) {
      return { ok: false, throttled: true, kind: "throttled" as const, retryAfter: limit.retryAfter }
    }

    // 6. Persist as pending.
    const submissionId = await ctx.db.insert("formSubmissions", {
      form: args.form,
      payload,
      senderEmail: email.toLowerCase(),
      senderName: name,
      sourcePath,
      sourceLocale,
      ipHash: verifiedIpHash ?? undefined,
      userAgent,
      notifyStatus: "pending",
      notifyAttempts: 0,
      schemaVersion: SCHEMA_VERSION,
      createdAt: now,
    })

    // Outbound webhook (plan 023 Phase 4 #7) — accepted (non-throttled)
    // submissions only, independent of whether email notify is configured.

    // 7. Keep sender and recipient authority separate. Delivery must be active,
    //    while the recipient comes from the durable owner's current Better
    //    Auth account rather than from the configured sender identity.
    const blocked = await getEmailSendBlockReason(ctx)
    if (blocked) {
      await ctx.db.patch("formSubmissions", submissionId, {
        notifyStatus: "failed",
        notifyError: blocked === "not_configured" ? "email_not_configured" : blocked,
      })
      return { ok: true, throttled: false, submissionId }
    }
    const ownerRecipient = await ctx.runQuery(
      internal.email.getDurableOwnerRecipient,
      {}
    )
    if (!ownerRecipient) {
      await ctx.db.patch("formSubmissions", submissionId, {
        notifyStatus: "failed",
        notifyError: "owner_email_unavailable",
      })
      return { ok: true, throttled: false, submissionId }
    }

    // 8. Queue async delivery through the FormulaCMS-owned boundary. The
    //    stable key is derived from the persisted event, and only the private
    //    app row retains the full message while delivery is pending.
    await queueFormulaCmsEmail(ctx, {
      consumer: { kind: "contact", submissionId },
      idempotencyKey: `contact:${submissionId}`,
      message: await contactNotificationMessage(ctx, {
        _id: submissionId, payload, sourcePath, sourceLocale, createdAt: now,
      }, ownerRecipient),
    })

    return { ok: true, throttled: false, submissionId }
  },
})

// ─── Admin: list submissions ─────────────────────────────────────────────────

const submissionRowValidator = v.object({
  _id: v.id("formSubmissions"),
  _creationTime: v.number(),
  form: v.literal("contact"),
  payload: contactPayloadValidator,
  senderEmail: v.optional(v.string()),
  senderName: v.optional(v.string()),
  sourcePath: v.optional(v.string()),
  sourceLocale: v.optional(v.string()),
  ipHash: v.optional(v.string()),
  userAgent: v.optional(v.string()),
  notifyStatus: v.union(
    v.literal("pending"),
    v.literal("sent"),
    v.literal("failed"),
    v.literal("rate_limited")
  ),
  notifyError: v.optional(v.string()),
  notifyAttempts: v.number(),
  notifiedAt: v.optional(v.number()),
  notifyRunId: v.optional(v.string()),
  notifyResendCount: v.optional(v.number()),
  readAt: v.optional(v.number()),
  schemaVersion: v.number(),
  createdAt: v.number(),
})

export const listForAdmin = query({
  args: {
    status: v.optional(
      v.union(v.literal("all"), v.literal("unread"), v.literal("failed"))
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(submissionRowValidator),
  handler: async (ctx, args) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200)
    const status = args.status ?? "all"

    if (status === "failed") {
      const rows = await ctx.db
        .query("formSubmissions")
        .withIndex("by_notifyStatus", (q) => q.eq("notifyStatus", "failed"))
        .order("desc")
        .take(limit)
      return rows
    }

    const rows = await ctx.db
      .query("formSubmissions")
      .withIndex("by_createdAt")
      .order("desc")
      .take(status === "unread" ? Math.max(limit * 2, limit) : limit)

    const filtered =
      status === "unread"
        ? rows.filter((r) => r.readAt === undefined).slice(0, limit)
        : rows
    return filtered
  },
})

const paginatedSubmissionsValidator = v.object({
  page: v.array(submissionRowValidator),
  isDone: v.boolean(),
  continueCursor: v.string(),
  splitCursor: v.optional(v.union(v.string(), v.null())),
  pageStatus: v.optional(
    v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())
  ),
})

/**
 * Cursor-paginated inbox (plan 023 Phase 4 #2) for `usePaginatedQuery`,
 * newest first. The "unread" filter is applied per page of results (pages
 * may come back short — the cursor still advances correctly).
 */
export const listForAdminPaginated = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(
      v.union(v.literal("all"), v.literal("unread"), v.literal("failed"))
    ),
  },
  returns: paginatedSubmissionsValidator,
  handler: async (ctx, args) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const status = args.status ?? "all"

    if (status === "failed") {
      return await ctx.db
        .query("formSubmissions")
        .withIndex("by_notifyStatus", (q) => q.eq("notifyStatus", "failed"))
        .order("desc")
        .paginate(args.paginationOpts)
    }

    const result = await ctx.db
      .query("formSubmissions")
      .withIndex("by_createdAt")
      .order("desc")
      .paginate(args.paginationOpts)
    return status === "unread"
      ? { ...result, page: result.page.filter((r) => r.readAt === undefined) }
      : result
  },
})

// ─── Admin: get one submission ──────────────────────────────────────────────

export const getForAdmin = query({
  args: { id: v.id("formSubmissions") },
  returns: v.union(v.null(), submissionRowValidator),
  handler: async (ctx, args) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const row = await ctx.db.get("formSubmissions", args.id)
    return row ?? null
  },
})

// ─── Admin: mark read / unread ──────────────────────────────────────────────

export const markRead = mutation({
  args: {
    id: v.id("formSubmissions"),
    read: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const row = await ctx.db.get("formSubmissions", args.id)
    if (!row) throw new ConvexError("not_found")
    await ctx.db.patch("formSubmissions", args.id, {
      readAt: args.read ? Date.now() : undefined,
    })
    return null
  },
})

export const sendAgain = mutation({
  args: { id: v.id("formSubmissions"), expectedResendCount: v.number() },
  returns: v.union(
    v.object({ status: v.literal("queued") }),
    v.object({ status: v.literal("blocked"), reason: v.union(
      emailDeliveryFailureReasonValidator,
      v.literal("owner_email_unavailable"), v.literal("pending"),
      v.literal("stale"), v.literal("already_sent"), v.literal("not_found"),
      v.literal("resend_too_soon")
    ) })
  ),
  handler: async (ctx, { id, expectedResendCount }) => {
    await requireInstallationOwner(ctx)
    // Refuse a disabled Inbox; a still-enabled Inbox may explain an Email-off
    // race to its already-open client without reading the archived message.
    if (!(await readModuleState(ctx)).enabledModuleIds.has("inbox")) {
      throw new ConvexError("CMS_MODULE_DISABLED")
    }
    if (!(await resolveOptionalModuleGuardState(ctx, "email")).effective) {
      return { status: "blocked" as const, reason: "email_off" as const }
    }
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const row = await ctx.db.get("formSubmissions", id)
    if (!row) return { status: "blocked" as const, reason: "not_found" as const }
    const count = row.notifyResendCount ?? 0
    if (!Number.isSafeInteger(expectedResendCount) || expectedResendCount < 0 ||
        !Number.isSafeInteger(count) || count < 0 || count >= Number.MAX_SAFE_INTEGER) {
      return { status: "blocked" as const, reason: "invalid_input" as const }
    }
    if (count !== expectedResendCount) return { status: "blocked" as const, reason: "stale" as const }
    if (row.notifyStatus === "pending") return { status: "blocked" as const, reason: "pending" as const }
    const event = row.notifyRunId
      ? await ctx.db.query("emailDeliveryEvents")
        .withIndex("by_runId", (q) => q.eq("runId", row.notifyRunId)).unique()
      : null
    if (event?.state === "queued") return { status: "blocked" as const, reason: "pending" as const }
    if (row.notifyStatus === "sent") return { status: "blocked" as const, reason: "already_sent" as const }
    // A refreshed client may already see a fast terminal result for the new
    // generation. Fence owner resends by persisted queue time, not callback time.
    if (count > 0 && event && Date.now() - event.createdAt < CONTACT_RESEND_COOLDOWN_MS) {
      return { status: "blocked" as const, reason: "resend_too_soon" as const }
    }
    const reason = await getEmailSendBlockReason(ctx)
    if (reason) return { status: "blocked" as const, reason }
    const to = await ctx.runQuery(internal.email.getDurableOwnerRecipient, {})
    if (!to) return { status: "blocked" as const, reason: "owner_email_unavailable" as const }
    const payload = contactPayloadSchema.safeParse(row.payload)
    if (!payload.success) return { status: "blocked" as const, reason: "invalid_input" as const }

    // The generation compare, increment, status reset and queue share one
    // transaction. The queue-time guard also fences a refreshed second click.
    const next = count + 1
    await ctx.db.patch("formSubmissions", id, {
      notifyResendCount: next, notifyStatus: "pending", notifyError: undefined,
      notifyAttempts: 0, notifiedAt: undefined,
    })
    await queueFormulaCmsEmail(ctx, {
      consumer: { kind: "contact", submissionId: id },
      idempotencyKey: `contact:${id}:again:${next}`,
      message: await contactNotificationMessage(ctx, { ...row, payload: payload.data }, to),
    })
    return { status: "queued" as const }
  },
})

export const remove = mutation({
  args: { id: v.id("formSubmissions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const row = await ctx.db.get("formSubmissions", id)
    if (!row) return null
    await eraseContactEmailEvents(ctx, row)
    await ctx.db.delete("formSubmissions", id)
    return null
  },
})

// ─── Admin: dashboard counters ──────────────────────────────────────────────

export const getCounts = query({
  args: {},
  returns: v.object({
    total: v.number(),
    unread: v.number(),
    failed: v.number(),
  }),
  handler: async (ctx) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    // Sidebar/admin badges only need bounded counts. Keep each read indexed so
    // this stays cheap as the submissions table grows; switch to denormalized
    // aggregate counters if the product later needs exact unbounded totals.
    const [totalRows, unreadRows, failedRows] = await Promise.all([
      ctx.db
        .query("formSubmissions")
        .withIndex("by_createdAt")
        .take(COUNT_LIMIT),
      ctx.db
        .query("formSubmissions")
        .withIndex("by_readAt", (q) => q.eq("readAt", undefined))
        .take(COUNT_LIMIT),
      ctx.db
        .query("formSubmissions")
        .withIndex("by_notifyStatus", (q) => q.eq("notifyStatus", "failed"))
        .take(COUNT_LIMIT),
    ])
    return {
      total: totalRows.length,
      unread: unreadRows.length,
      failed: failedRows.length,
    }
  },
})

// ─── Retention ──────────────────────────────────────────────────────────────

/**
 * 180 days in milliseconds.
 *
 * Longer than the 90-day window on `aiAuditLog` and `webhookDeliveries`
 * because these rows are business correspondence, not telemetry — an operator
 * may legitimately want to look back further than a quarter. Still bounded:
 * this was the only growing table in the schema with no policy at all, and the
 * rows carry submitter PII, so keeping them forever is both a storage cost and
 * a data-minimization problem.
 */
const SUBMISSION_RETENTION_MS = 180 * 24 * 60 * 60 * 1000

/** Rows deleted per transaction — same shape as the other purge crons. */
const SUBMISSION_PURGE_BATCH = 200

/**
 * Daily cron target: delete submissions past the retention boundary.
 *
 * Mirrors `aiAuditLog.purgeExpired` exactly — a full batch self-continues via
 * the scheduler so a backlog drains without any single mutation growing
 * unbounded, and a short batch is the fixpoint (rows older than the cutoff
 * only ever shrink), so the chain always terminates.
 *
 * No auth: this runs from the scheduler, not a user request.
 */
export const purgeExpiredSubmissions = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx): Promise<number> => {
    const cutoff = Date.now() - SUBMISSION_RETENTION_MS
    const expired = await ctx.db
      .query("formSubmissions")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff))
      .take(SUBMISSION_PURGE_BATCH)
    await Promise.all(expired.map(async (row) => {
      await eraseContactEmailEvents(ctx, row)
      await ctx.db.delete("formSubmissions", row._id)
    }))
    if (expired.length === SUBMISSION_PURGE_BATCH) {
      await ctx.scheduler.runAfter(
        0,
        internal.cms.formSubmissions.purgeExpiredSubmissions,
        {}
      )
    }
    return expired.length
  },
})
