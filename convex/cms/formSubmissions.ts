// Public contact form submissions + admin inbox.
//
// ADR-0026 §2 (public-endpoint hardening) + §5 (failure recording):
//   - `submitContact` is a PUBLIC mutation: anyone can call it, but it is
//     defended by a honeypot, RFC-lite input validation, a server-signed IP
//     proof, and the two rate-limit policies declared in
//     `convex/lib/rateLimits.ts` (`contactPerIp` token bucket +
//     `contactGlobal` fixed-window ceiling). Signed callers without a verified
//     address share `contactUnverified`; unsigned callers are refused.
//   - `submitForm` takes the answers of a form with its own inputs behind the
//     same defences, and the owner gets the same email. No webhook.
//   - Rate-limited submissions return a typed refusal and persist nothing.
//   - Email delivery is queued through the private FormulaCMS boundary. Action
//     Retrier receives only an opaque event ID; the shared completion callback
//     patches normalized delivery truth back onto this row.
//   - Admin reads use `submissions:list`; read-state writes use
//     `submissions:update`. The inbox is a PII-bearing data resource, not a
//     projection of general settings authority.

import { ConvexError, getConvexSize, v, type Infer } from "convex/values"
import { paginationOptsValidator, paginationResultValidator } from "convex/server"
import { env, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import { api, internal } from "../_generated/api"
import { eraseContactEmailEvents, getEmailSendBlockReason, queueFormulaCmsEmail } from "../email"
import { emailDeliveryFailureReasonValidator, MAX_TEXT_LENGTH, type QueuedEmailMessage } from "../lib/email/delivery"
import { namedFields } from "../lib/namedFields"
import { requireInstallationOwner } from "../lib/access/policy"
import { CONTACT_UNVERIFIED_ADDRESS, verifyContactIpProof } from "../lib/contactIpProof"
import { limitContactSubmission } from "../lib/rateLimits"
import { readModuleState, resolveOptionalModuleGuardState, requireOwnerAndOptionalModule } from "../lib/modules/state"
import { SCHEMA_VERSION } from "../lib/versions"
import { formatSiteDate, siteClock } from "../../lib/i18n/site-date"
import * as z from "zod"
import { NoOp } from "convex-helpers/server/customFunctions"
import { zCustomMutation, zid } from "convex-helpers/server/zod4"
import {
  contactFormSchema,
  contactFormIdSchema,
  CONTACT_FIELDS,
  contactPayloadSchema,
} from "../../lib/forms/contact"
import { submissionNotifyStatusValidator, type ContactEntry, type FormEntry } from "../lib/formPayloads"
import { pageTitle } from "../lib/publishing/pagePurge"
import { publicPathForPage } from "./menus"
import { readBlock, withUniqueBlockRenderIds } from "../lib/blocks/identity"
import { readBlockDefinition, REGISTERED_BLOCK_TYPES, type Block } from "../lib/blocks"
import type { StoredBlock } from "../lib/blocks/keptFields"
import { panelBlocks } from "../lib/menu"
import { MENU_WITH_BLOCKS } from "../lib/menu/blocks"
import { questionsOf, senderOf } from "../lib/blocks/formInputs"
import { usualLabels } from "../lib/blocks/formTexts"
import { humanize } from "../../lib/humanize"
import { answerText, checkAnswers, formLineValidator, formRefusalValidator, holdsAnswers, readMarks } from "../../lib/forms/answers"
import { CONTACT_RESEND_COOLDOWN_MS } from "../../lib/forms/not-sent-reason"
import { publicPathForSubmission } from "../../lib/pages/url"

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Never cuts an emoji in two: Convex refuses a text with half a character. */
function clamp(input: string, max: number): string {
  return input.length > max ? input.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : input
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

/** A message of the contact form. Every other entry holds the questions and answers of its own form (`lines`). */
const isContactEntry = (row: Doc<"formSubmissions">): row is ContactEntry => "payload" in row

type ContactNotificationCopy = {
  subject: string; from: string; at: string; page: string
  locale: string; message: string; id: string; unknown: string
  formSubject: string; form: string; noAnswer: string; deletedPage: string; menu: string; rest: string
  yes: string; no: string; given: string; notGiven: string
}

// Owners add a language by adding a table. Notifications remain plain text.
const CONTACT_NOTIFICATION_COPY: Readonly<Record<string, ContactNotificationCopy>> = {
  en: {
    subject: "New contact submission from {name}", from: "From:", at: "At:",
    page: "Page:", locale: "Locale:", message: "Message:",
    id: "Submission ID:", unknown: "(unknown)",
    formSubject: "New message: {form}", form: "Form:", noAnswer: "(no answer)", deletedPage: "(deleted page)", menu: "Main navigation",
    yes: "Yes", no: "No", given: "Agreed", notGiven: "Not agreed",
    rest: "The answers are too long for one email. Read the rest in the Inbox.",
  },
  fr: {
    subject: "Nouveau message de {name}", from: "De :", at: "Reçu le :",
    page: "Page :", locale: "Langue :", message: "Message :",
    id: "ID du message :", unknown: "(inconnue)",
    formSubject: "Nouveau message : {form}", form: "Formulaire :", noAnswer: "(sans réponse)", deletedPage: "(page supprimée)", menu: "Navigation principale",
    yes: "Oui", no: "Non", given: "Accepté", notGiven: "Non accepté",
    rest: "Les réponses sont trop longues pour un seul e-mail. Lisez la suite dans la boîte de réception.",
  },
}

/** The page that a form was sent from: its address as visitors open it now, or its name while it is not online. `null`: deleted. */
async function pageOfEntry(ctx: QueryCtx, pageId: Id<"pages">, sourceLocale: string): Promise<string | null> {
  const page = await ctx.db.get("pages", pageId)
  if (!page || page.deletedAt !== undefined) return null
  const { defaultLocale, homePageId } = await ctx.runQuery(api.cms.settings.getSiteConfig, {})
  return await publicPathForPage(ctx, pageId, sourceLocale, defaultLocale, homePageId) ?? await pageTitle(ctx, pageId)
}

/** Rebuild from the stored entry; completed delivery events no longer hold text. */
async function notificationMessage(
  ctx: MutationCtx,
  submission: Doc<"formSubmissions">,
  to: string
): Promise<QueuedEmailMessage> {
  const { defaultLocale, timezone } = await ctx.runQuery(api.cms.settings.getSiteConfig, {})
  const copy = CONTACT_NOTIFICATION_COPY[defaultLocale.toLowerCase()] ?? CONTACT_NOTIFICATION_COPY.en!
  const received = `${copy.at} ${formatSiteDate(new Date(submission.createdAt).toISOString(), { locale: defaultLocale, timeZone: timezone })}`
  if (!isContactEntry(submission)) {
    const { lines, formName, pageId, senderEmail, sourceLocale } = submission
    const answers = lines.map((line) => `${line.label}\n${answerText(line, defaultLocale, copy) || copy.noAnswer}`).join("\n\n")
    const room = MAX_TEXT_LENGTH - 2_000
    return {
      to,
      ...(senderEmail ? { replyTo: senderEmail } : {}),
      subject: clamp(copy.formSubject.replace("{form}", () => formName).replace(/[\r\n]+/g, " "), 200),
      text: [
        answers.length > room ? `${clamp(answers, room)}\n\n${copy.rest}` : answers, "",
        `${copy.form} ${formName}`,
        `${copy.page} ${pageId ? clamp(await pageOfEntry(ctx, pageId, sourceLocale) ?? copy.deletedPage, 500) : copy.menu}`,
        `${copy.locale} ${sourceLocale}`,
        received, "", `— ${copy.id} ${submission._id}`,
      ].join("\n"),
    }
  }
  const { name, email, message } = submission.payload
  const path = publicPathForSubmission(submission.sourcePath, submission.sourceLocale, defaultLocale)
  return {
    to,
    replyTo: email,
    subject: copy.subject.replace("{name}", () => name).replace(/[\r\n]+/g, " "),
    text: [
      `${copy.from} ${name} <${email}>`,
      received,
      `${copy.page} ${path ?? copy.unknown}`,
      `${copy.locale} ${submission.sourceLocale ?? copy.unknown}`,
      "", copy.message, message, "", `— ${copy.id} ${submission._id}`,
    ].join("\n"),
  }
}

/** The email to the owner about an entry that is stored just now, in the same transaction: one entry, one email. */
async function notifyOwner(ctx: MutationCtx, submissionId: Id<"formSubmissions">): Promise<void> {
  // Keep sender and recipient authority separate. Delivery must be active,
  // while the recipient comes from the durable owner's current Better
  // Auth account rather than from the configured sender identity.
  const blocked = await getEmailSendBlockReason(ctx)
  const to = blocked ? null : await ctx.runQuery(internal.email.getDurableOwnerRecipient, {})
  if (!to) {
    await ctx.db.patch("formSubmissions", submissionId, {
      notifyStatus: "failed",
      notifyError: !blocked ? "owner_email_unavailable" : blocked === "not_configured" ? "email_not_configured" : blocked,
    })
    return
  }
  // Queue async delivery through the FormulaCMS-owned boundary. The
  // stable key is derived from the persisted event, and only the private
  // app row retains the full message while delivery is pending.
  await queueFormulaCmsEmail(ctx, {
    consumer: { kind: "contact", submissionId },
    idempotencyKey: `contact:${submissionId}`,
    message: await notificationMessage(ctx, (await ctx.db.get("formSubmissions", submissionId))!, to),
  })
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
/** More forms than a site has. Each one costs the filter of the Inbox one read. */
const FORM_LIMIT = 100

/** Stops at the limit, and sooner after 4 MB: one form may hold 500 KB, and a query reads at most 16 MiB. */
async function countEntries(rows: AsyncIterable<Doc<"formSubmissions">>): Promise<number> {
  let count = 0, size = 0
  for await (const row of rows) {
    count++
    size += getConvexSize(row)
    if (count === COUNT_LIMIT || size > 4_000_000) break
  }
  return count
}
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

    // A visitor whose connection drops before the answer sends the same text
    // again: it is stored once. The newest entries of one hour are enough for that.
    const recent = await ctx.db.query("formSubmissions")
      .withIndex("by_senderEmail", (q) => q.eq("senderEmail", email.toLowerCase()).gt("_creationTime", now - 60 * 60_000))
      .order("desc").take(20)
    const same = recent.find((row) => isContactEntry(row) && row.form === args.form &&
      CONTACT_FIELDS.every((field) => row.payload[field.name] === payload[field.name]))
    if (same) return { ok: true, throttled: false, submissionId: same._id }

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

    // Outbound webhook — accepted (non-throttled)
    // submissions only, independent of whether email notify is configured.

    await notifyOwner(ctx, submissionId)

    return { ok: true, throttled: false, submissionId }
  },
})

// ─── Public: send a form with its own inputs ─────────────────────────────────

type SubmitFormResult = Infer<typeof submitFormResult>
const submitFormResult = v.union(v.null(), formRefusalValidator)

/**
 * Stores what a visitor sent, or says why not (`null`: sent). The caller gives answers and identifiers only: the questions,
 * their rules and their words come from the code of the block and from the page or the main menu as visitors read it now.
 */
export const submitForm = mutation({
  args: {
    formId: v.string(),
    /** Where the block stands: a page, or an item of the main menu. */
    pageId: v.optional(v.string()),
    menu: v.optional(v.string()),
    blockId: v.string(),
    locale: v.string(),
    answers: v.array(v.object({ name: v.string(), value: v.string() })),
    /** Which questions the visitor saw (`writeMarks`). */
    marks: v.string(),
    /** Made once for each opened form. Without JavaScript there is none. */
    key: v.optional(v.string()),
    trap: v.string(),
    ipHash: v.string(),
    ipHashExpiresAt: v.number(),
    ipHashSignature: v.string(),
    userAgent: v.optional(v.string()),
  },
  returns: submitFormResult,
  handler: async (ctx, args): Promise<SubmitFormResult> => {
    const unavailable = { kind: "unavailable" as const }
    if (!(await resolveOptionalModuleGuardState(ctx, "form")).effective) return unavailable
    const address = await verifyContactIpProof({ ipHash: args.ipHash, expiresAt: args.ipHashExpiresAt, signature: args.ipHashSignature })
    if (address === null) return unavailable
    if (args.trap.trim()) return null

    const { enabledLocales, languageVersion, timezone } = await ctx.runQuery(api.cms.settings.getSiteConfig, {})
    const pageId = args.menu === undefined && args.pageId ? ctx.db.normalizeId("pages", args.pageId) ?? undefined : undefined
    let blocks: readonly (Block | StoredBlock)[] = []
    if (pageId) {
      const page = await ctx.runQuery(api.cms.pages.getPublicPageById, { id: pageId, locale: args.locale, languageVersion })
      blocks = (page?.content as Record<string, { blocks?: Block[] }> | undefined)?.[args.locale]?.blocks ?? []
    } else if (args.menu !== undefined && enabledLocales.includes(args.locale)) {
      // The menu keeps the blocks of a language that the site does not have now, so the language is checked here.
      const menu = await ctx.runQuery(api.cms.menus.getWithResolvedLinks, { slug: MENU_WITH_BLOCKS, locale: args.locale, languageVersion })
      blocks = panelBlocks(menu?.nav.find(({ id }) => id === args.menu)?.panel) ?? []
    }
    const block = withUniqueBlockRenderIds(blocks).map((one) => readBlock(one)).find(({ id, enabled }) => id === args.blockId && enabled !== false)
    const definition = block && readBlockDefinition(block.type)
    if (!block || !definition?.inputs || definition.formId !== args.formId) return unavailable

    const answers = new Map<string, string[]>()
    for (const { name, value } of args.answers) answers.set(name, [...answers.get(name) ?? [], value])
    if ([...answers].some(([name, given]) => given.length > 1 && definition.inputs![name]?.kind !== "multipleChoice")) return unavailable

    // The visitor sends again because the answer got lost on its way: it is stored once. Without a key every send is kept:
    // the owner can delete a double entry, and cannot get back a lost one.
    const sendKey = args.key ? [args.menu, block.id, args.key.slice(0, 64)].filter((part) => part !== undefined).join(" ") : undefined
    const earlier = sendKey ? await ctx.db.query("formSubmissions").withIndex("by_sendKey", (q) => q.eq("sendKey", sendKey)).order("desc").take(20) : []
    if (earlier.some((row) => "lines" in row && row.form === args.formId && holdsAnswers(row.lines, answers))) return null

    const questions = questionsOf(definition.inputs, block.primary as Record<string, unknown>)
    const seen = readMarks(args.marks), asked = new Map(questions.map(({ name, mark }) => [name, mark]))
    if ([...new Set([...seen.keys(), ...asked.keys()])].some((name) => seen.get(name) !== asked.get(name))) return {
      kind: "updated" as const,
      problems: Object.fromEntries(questions.filter(({ name, mark }) => seen.has(name) && seen.get(name) !== mark).map(({ name }) => [name, "changed" as const])),
    }
    if ([...answers.keys()].some((name) => !asked.has(name))) return unavailable

    const { lines, refusal } = checkAnswers(questions, answers, siteClock(new Date(Date.now()).toISOString(), timezone).slice(0, 10))
    if (refusal) return refusal
    const ipHash = address === CONTACT_UNVERIFIED_ADDRESS ? undefined : address
    const limit = await limitContactSubmission(ctx, ipHash ?? null)
    if (!limit.ok) return { kind: "throttled" as const, retryAfter: limit.retryAfter }

    const sender = senderOf(definition.inputs)
    const id = await ctx.db.insert("formSubmissions", {
      form: args.formId,
      formName: definition.labels?.en.label ?? humanize(definition.type),
      pageId,
      sourceLocale: args.locale,
      lines,
      senderEmail: lines.flatMap((line) => line.name === sender && "value" in line ? line.value.toLowerCase() : [])[0] || undefined,
      sendKey,
      ipHash,
      userAgent: args.userAgent?.slice(0, 500),
      notifyStatus: "pending",
      notifyAttempts: 0,
      schemaVersion: SCHEMA_VERSION,
      createdAt: Date.now(),
    })
    await notifyOwner(ctx, id)
    return null
  },
})

// ─── Admin: list submissions ─────────────────────────────────────────────────

/** One entry, whichever shape it is stored in. `senderEmail`: where a reply goes. */
const rowValidator = v.object({
  _id: v.id("formSubmissions"),
  _creationTime: v.number(),
  form: v.string(),
  /** See `formNameOf`. */
  formName: v.union(v.string(), v.null()),
  senderEmail: v.optional(v.string()),
  sourceLocale: v.optional(v.string()),
  ipHash: v.optional(v.string()),
  userAgent: v.optional(v.string()),
  notifyStatus: v.optional(submissionNotifyStatusValidator),
  notifyError: v.optional(v.string()),
  notifyAttempts: v.optional(v.number()),
  notifiedAt: v.optional(v.number()),
  notifyRunId: v.optional(v.string()),
  notifyResendCount: v.optional(v.number()),
  readAt: v.optional(v.number()),
  schemaVersion: v.number(),
  createdAt: v.number(),
  /**
   * Only for the Inbox of release 0.6.8 or before: one that is open in the browser during the update, and its pages when
   * the new pages could not be put online. Nothing of this release reads these two. Take them out in the first release
   * that no longer updates a site of 0.6.8.
   */
  payload: v.object({ name: v.string(), email: v.string(), message: v.string() }),
  sourcePath: v.optional(v.string()),
})
/** In the list, a form shows only the start of its answers: all of them can be 500 KB for each entry. */
const listedRowValidator = rowValidator.extend({ start: v.string() })
const openedRowValidator = rowValidator.extend({
  lines: v.array(formLineValidator),
  /** See `pageOfEntry`. Absent: sent from the main menu, or an entry of before release 0.7 without an address. */
  page: v.optional(v.union(v.string(), v.null())),
  fromMenu: v.boolean(),
})

/** The name of a form as its entry holds it. The Contact Form has none here: the Inbox has its name in the language of the admin, also for the messages of before release 0.7. */
const formNameOf = (row: Doc<"formSubmissions">) => row.form === "contact" || isContactEntry(row) ? null : row.formName

/** The questions and answers of an entry. A message of before release 0.7 has three answers and no questions, so each gets its usual label. */
const linesOf = (row: Doc<"formSubmissions">): FormEntry["lines"] => isContactEntry(row)
  ? CONTACT_FIELDS.map(({ name }) => ({ name, label: usualLabels(row.sourceLocale)[name]!, kind: name === "message" ? "longText" as const : name === "email" ? name : "text" as const, value: row.payload[name] }))
  : row.lines

/** An entry as the Inbox of release 0.6.8 reads it, see `rowValidator`. */
function payloadOf(row: Doc<"formSubmissions">): ContactEntry["payload"] {
  if (isContactEntry(row)) return row.payload
  const isNamed = (line: FormEntry["lines"][number], name: string) => line.name === name && "value" in line
  const text = (line: FormEntry["lines"][number]) => answerText(line, row.sourceLocale, CONTACT_NOTIFICATION_COPY[row.sourceLocale] ?? CONTACT_NOTIFICATION_COPY.en!)
  const name = row.lines.find((line) => isNamed(line, "name")), email = row.lines.find((line) => isNamed(line, "email"))
  const rest = row.lines.filter((line) => line !== name && line !== email)
  return {
    name: (name && text(name)) || row.formName,
    email: row.senderEmail ?? "",
    message: rest.length === 1 && isNamed(rest[0]!, "message") ? text(rest[0]!) : rest.map((line) => `${line.label}: ${text(line)}`).join("\n"),
  }
}

const rowOf = (row: Doc<"formSubmissions">) => namedFields(rowValidator, { ...row, formName: formNameOf(row), payload: payloadOf(row) })
function listedRowOf(row: Doc<"formSubmissions">) {
  const listed = rowOf(row)
  return { ...listed, payload: { ...listed.payload, message: clamp(listed.payload.message, 200) }, start: startOf(linesOf(row), row.senderEmail) }
}

/** The first answers, without the address that stands beside them. */
function startOf(lines: FormEntry["lines"], senderEmail: string | undefined): string {
  return clamp(lines.flatMap((line) => "checked" in line ? line.kind === "checkbox" && line.checked ? line.label : [] : "values" in line ? line.values.map(({ text }) => text) : line.kind === "choice" ? line.text : line.value).filter((value) => value && value.toLowerCase() !== senderEmail).join(" · "), 200)
}

const filterArgs = {
  status: v.optional(
    v.union(v.literal("all"), v.literal("unread"), v.literal("failed"))
  ),
  /** The identifier of one form, or "contact". */
  form: v.optional(v.string()),
  /** The whole address of one sender. */
  email: v.optional(v.string()),
}
type Filter = { status?: "all" | "unread" | "failed"; form?: string; email?: string }

/** The entries of one filter, newest first. Each filter has an index, so few hits among many entries stay a small read. */
function entriesOf(ctx: QueryCtx, { status, form, email }: Filter) {
  const rows = ctx.db.query("formSubmissions")
  const address = email?.trim().toLowerCase()
  if (address) return rows.withIndex("by_senderEmail", (q) => q.eq("senderEmail", address)).order("desc")
  if (form !== undefined) return (
    status === "unread" ? rows.withIndex("by_form_and_readAt", (q) => q.eq("form", form).eq("readAt", undefined))
    : status === "failed" ? rows.withIndex("by_form_and_notifyStatus", (q) => q.eq("form", form).eq("notifyStatus", "failed"))
    : rows.withIndex("by_form", (q) => q.eq("form", form))
  ).order("desc")
  return (
    status === "unread" ? rows.withIndex("by_readAt", (q) => q.eq("readAt", undefined))
    : status === "failed" ? rows.withIndex("by_notifyStatus", (q) => q.eq("notifyStatus", "failed"))
    : rows.withIndex("by_createdAt")
  ).order("desc")
}

/** The rest of a filter with an address. Only the entries of this one sender are read, so an index for each mix is not needed. */
const fits = ({ status, form }: Filter) => (row: Doc<"formSubmissions">) =>
  (form === undefined || row.form === form) &&
  (status !== "unread" || row.readAt === undefined) &&
  (status !== "failed" || row.notifyStatus === "failed")

export const listForAdmin = query({
  args: { ...filterArgs, limit: v.optional(v.number()) },
  returns: v.array(listedRowValidator),
  handler: async (ctx, { limit = 50, ...filter }) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const rows = await entriesOf(ctx, filter).take(Math.min(Math.max(limit, 1), 200))
    return rows.filter(fits(filter)).map(listedRowOf)
  },
})

/**
 * Cursor-paginated inbox for `usePaginatedQuery`,
 * newest first. With an address, a page may come back short: the cursor still
 * advances correctly.
 */
export const listForAdminPaginated = query({
  args: { ...filterArgs, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(listedRowValidator),
  handler: async (ctx, { paginationOpts, ...filter }) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const result = await entriesOf(ctx, filter).paginate(paginationOpts)
    const page = result.page.filter(fits(filter)).map(listedRowOf)
    return { ...result, page }
  },
})

/** Each form that has an entry, for the filter of the Inbox. `name`: see `formNameOf`, from its newest entry. */
export const listFormsForAdmin = query({
  args: {},
  returns: v.array(v.object({ form: v.string(), name: v.union(v.string(), v.null()), deleted: v.boolean() })),
  handler: async (ctx) => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const definitions = REGISTERED_BLOCK_TYPES.map((type) => readBlockDefinition(type))
    const forms: { form: string; name: string | null; deleted: boolean }[] = []
    // One read for each form, from the last identifier to the first.
    for (let last: string | undefined; forms.length < FORM_LIMIT;) {
      const rows = ctx.db.query("formSubmissions")
      const newest = await (last === undefined ? rows.withIndex("by_form") : rows.withIndex("by_form", (q) => q.lt("form", last!)))
        .order("desc").first()
      if (!newest) break
      last = newest.form
      // The file of the Contact Form of before release 0.7 has no identifier.
      const isThere = definitions.some(({ type, formId = type === "contact-form" ? "contact" : undefined }) => formId === newest.form)
      forms.push({ form: last, name: formNameOf(newest), deleted: !isThere })
    }
    return forms
  },
})

// ─── Admin: get one submission ──────────────────────────────────────────────

export const getForAdmin = query({
  args: { id: v.id("formSubmissions") },
  returns: v.union(v.null(), openedRowValidator),
  handler: async (ctx, args): Promise<Infer<typeof openedRowValidator> | null> => {
    await requireOwnerAndOptionalModule(ctx, "inbox")
    const row = await ctx.db.get("formSubmissions", args.id)
    if (!row) return null
    const page = !isContactEntry(row) ? row.pageId && await pageOfEntry(ctx, row.pageId, row.sourceLocale)
      : publicPathForSubmission(row.sourcePath, row.sourceLocale, (await ctx.runQuery(api.cms.settings.getSiteConfig, {})).defaultLocale)
    return { ...rowOf(row), lines: linesOf(row), fromMenu: !isContactEntry(row) && !row.pageId, ...(page !== undefined && { page }) }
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
      message: await notificationMessage(ctx, row, to),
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
    const rows = () => ctx.db.query("formSubmissions")
    const [total, unread, failed] = await Promise.all([
      countEntries(rows().withIndex("by_createdAt")),
      countEntries(rows().withIndex("by_readAt", (q) => q.eq("readAt", undefined))),
      countEntries(rows().withIndex("by_notifyStatus", (q) => q.eq("notifyStatus", "failed"))),
    ])
    return { total, unread, failed }
  },
})
