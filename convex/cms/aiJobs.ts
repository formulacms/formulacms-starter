import type { StoredBlock } from "../lib/blocks/keptFields"
import { currentBlocks, currentContent } from "../lib/blocks/current"
import { readAiValue } from "../../lib/ai/saved-values"
/** AI1 U1b: owner-started durable jobs. No catalog entry is added here. */
import { ConvexError, v, type Infer } from "convex/values"
import type { FunctionReturnType } from "convex/server"
import { vOnCompleteValidator, type WorkId } from "@convex-dev/workpool"
import { api, internal } from "../_generated/api"
import {
  query,
  mutation,
  internalMutation,
  type QueryCtx,
  type MutationCtx,
} from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import schema, { aiPageJobStateValidator, aiJobRepairValidator } from "../schema"
import {
  readBlockModuleAvailability,
  requireOwnerAndOptionalModule,
  resolveOptionalModuleGuardState,
  readModuleState,
} from "../lib/modules/state"
import { namedFields } from "../lib/namedFields"
import {
  assistantInstructionsForProfile,
  JOB_ASSISTANT,
  ASSISTANT_AGENT,
  resolveAssistantInstructions,
} from "../../lib/ai/task-profiles"
import { catalogFromEntries } from "../../lib/ai/model-catalog"
import { readSiteFacts } from "../../lib/site-facts"
import {
  catalogModelEntryValidator,
  loadCatalogModels,
  type CatalogModelEntry,
} from "../lib/aiCatalog"
import { enforceAiRateLimit } from "../lib/aiRateLimit"
import {
  assertAssistantNotOnLocalTool,
  resolveAssistantRuntimeTuple,
  selectionRefusal,
  requireAiTranslationModule,
  readRuntimeProviderConnection,
} from "../lib/ai"
import { localStopDetailValidator } from "../lib/aiValidators"
import { savedRuntimeSelection } from "../lib/aiConfig"
import { readContentGenerationConfig } from "../agents/contentWriter"
import { readTranslationConfig } from "../agents/localizer"
import {
  AGENTS,
  languageName,
  buildTranslationSystemPrompt,
  renderTemplate,
} from "../lib/agents/registry"
import {
  assertBlockType,
  buildPageFillGenerationInput,
  writableRequiredGaps,
  pageCreatorBlockTypes,
  pageCreatorEstimateGapFields,
  withinWriterListLevels,
} from "../lib/agents/contentWriterContract"
import {
  flattenBlockText,
  pushDescriptorText,
  SIBLING_TEXT_CAP,
} from "../lib/agents/pageContext"
import {
  activeBlockTypes,
  ARCHIVED_BLOCK_TYPES,
  installedBlockValidator,
  isConsentSentence,
  isEditorialTextPrimitive,
  isTranslatableTextPrimitive,
  readBlockDefinition,
  type Primitive,
  type Block,
} from "../lib/blocks"
import { richTextToPlainText } from "../lib/richtext/pmText"
import { blockIdsIn, isBlockModuleAvailable, readBlock } from "../lib/blocks/identity"
import { archivedBlockCounts } from "../lib/blocks/permissions"
import { readFrozenSnapshotProjection } from "../lib/publishing/snapshots"
import { assertSnapshotPageDismissAllowed } from "./publication"
import { pageTypeValidator } from "../lib/pages/types"
import { fieldPath } from "../lib/blocks/requiredFields"
import { contentTypeDefs } from "../lib/contentTypes"
import { isPrimitiveValueEmpty, isRemovedValue } from "../lib/blocks/primitives"
import { collectTranslatableLeaves } from "../../components/admin/page-editor/lib/descriptor-values"
import {
  parseFieldPath,
  setValueAtFieldPath,
} from "../../components/admin/page-editor/lib/field-path"
import { slugify } from "../lib/contentTypes/routing"
import { readEffectiveBlockPresentationCatalog } from "../lib/blocks/presentations"
import {
  copyBlockWithAvailablePresentation,
  hasExplicitBlockPresentations,
} from "../lib/blocks/presentationMutations"
import { assertOrdinaryLocale } from "../lib/language/state"
import {
  assertPageJobEligible,
  isPageJobEligibilityRefusal,
  pageJobOutputContractSupported,
} from "../lib/ai/pageJobEligibility"
import {
  expired,
  jobListed,
  lifecycleFor,
  PAGE_JOB_LIST_LIMIT,
  pageActive,
  resultReviewable,
  unreviewedJobs,
} from "../lib/ai/pageJobReview"
import { assertPageTypeTranslatedIn } from "../lib/publishing/translationSwitch"
import {
  enumerateSegments,
  assembleTranslation,
  TranslationLimitError,
  type PageTranslationContent,
} from "../lib/agents/translationWorkflow"
import {
  cancelLeaseCheck,
  endJob,
  expire,
  pageJobPool,
  releasePageJobReservation,
  stop,
  unitsFor,
} from "../lib/ai/pageJobLifecycle"
import {
  currentMonth,
  pricing,
  reservePageJob,
  settleAttempt,
} from "./ai"
import { inputTokenEstimate, moneyInteger } from "../../lib/ai/price-quote"
import {
  PER_LANGUAGE_ROBOTS_KEYS,
  draftInputFromContent,
  perLanguageDraftFields,
  readLocalizedSeo,
  type PerLanguageSeo,
} from "../lib/contentTypes/perLanguageFields"
import { maxOutputTokensFor } from "../../lib/ai/task-profiles"
import type {
  GenerationRequest,
  ApiModelTuple,
} from "../../lib/ai/execution-contract"

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000
/**
 * A local job's runner must call in at least this often (it heartbeats every
 * 20 s). A scheduled check turns a silent runner into a stopped job.
 */
export const LEASE_MS = 90_000
// Write jobs keep the two shipped languages. A translation job takes any
// language code; `prepare` checks both are languages of this site.
const localeValidator = v.union(v.literal("en"), v.literal("fr"))
export const pageJobInputValidator = v.union(
  v.object({
    kind: v.literal("write"),
    pageType: pageTypeValidator,
    brief: v.string(),
    locale: localeValidator,
    meta: v.object({
      title: v.string(),
      slug: v.string(),
      metaTitle: v.optional(v.string()),
      metaDescription: v.optional(v.string()),
    }),
    rows: v.array(v.object({ blockType: v.string(), purpose: v.string() })),
  }),
  v.object({
    kind: v.literal("translation"),
    pageId: v.id("pages"),
    sourceLocale: v.string(),
    targetLocale: v.string(),
  })
)
type Input = Infer<typeof pageJobInputValidator>
export type Job = Doc<"aiJobs">
export type Unit = Doc<"aiJobUnits">
type LocalRoute = NonNullable<Job["localRoute"]>
/** How a job runs: on an API key through the Workpool, or on the owner's local tool. */
export type JobRoute =
  | { kind: "api" }
  | { kind: "local"; localRoute: LocalRoute; runnerSecretHash: string }
type UnitWork = Pick<
  Unit,
  "index" | "blockType" | "purpose" | "input" | "state" | "output" | "repair"
>
type Ctx = QueryCtx | MutationCtx
const unitStateValidator = v.union(
  v.literal("waiting"),
  v.literal("inProgress"),
  v.literal("saved"),
  v.literal("failed")
)
const monthValidator = v.object({
  spentMicros: v.number(),
  reservedMicros: v.number(),
  capMicros: v.number(),
  status: v.union(
    v.literal("below"),
    v.literal("warn80"),
    v.literal("reached")
  ),
})
async function unitHasOpenAttempt(ctx: Ctx, unit: Unit): Promise<boolean> {
  for (const key of unit.attemptKeys) {
    const attempt = await ctx.db
      .query("aiSpendingAttempts")
      .withIndex("by_attemptKey", (q) => q.eq("attemptKey", key))
      .unique()
    if (
      !attempt ||
      attempt.state !== "settled" ||
      attempt.chargedMicros === undefined
    )
      return true
  }
  return false
}
async function jobIsStillSettling(
  ctx: Ctx,
  units: readonly Unit[]
): Promise<boolean> {
  for (const unit of units)
    if (
      unit.state === "inProgress" ||
      unit.workId ||
      (await unitHasOpenAttempt(ctx, unit))
    )
      return true
  return false
}
// cms/aiLocalJobs imports `expired` from here.
export { expired }
export const active = (job: Job) =>
  job.state === "running" || job.state === "canceling"

/**
 * The tuple of an API job. A local job has none, so every reader that needs a
 * provider, model or price goes through here and never reaches API spending.
 */
export function apiTupleOf(job: Pick<Job, "tuple">): NonNullable<Job["tuple"]> {
  if (!job.tuple) throw new ConvexError("AI_JOB_IS_LOCAL")
  return job.tuple
}

/**
 * Owner, AI module on and, unless `requireReady` is false, the AI module's
 * readiness (today an API connection). For calls that may reach a provider:
 * Start and Resume. A local job needs no connection, so it passes false. A
 * translation also needs the Multilingual gate.
 */
export async function taskGate(
  ctx: Ctx,
  kind: Job["kind"],
  requireReady = true
): Promise<string> {
  const owner = await requireOwnerAndOptionalModule(
    ctx,
    "ai",
    requireReady ? undefined : { requireReady: false }
  )
  if (kind === "translation") {
    await requireAiTranslationModule(ctx)
  }
  return owner.authId
}
/** Frozen jobs check their own connection, not a later assistant selection. */
async function requireJobProvider(ctx: Ctx, job: Job): Promise<void> {
  const connection = await readRuntimeProviderConnection(
    ctx,
    apiTupleOf(job).provider
  )
  if (connection.state === "missing" || connection.state === "refused")
    throw new ConvexError("AI_JOB_PROVIDER_UNAVAILABLE")
}
/**
 * The owner's job, with the AI module on; no API connection needed, local or
 * API job alike. For calls that reach no provider: Cancel and Dismiss (which
 * also work while Multilingual is off), and the base of every other gate.
 */
export async function ownedJobNoTaskGate(
  ctx: Ctx,
  id: Id<"aiJobs">
): Promise<Job> {
  const owner = await requireOwnerAndOptionalModule(ctx, "ai", {
    requireReady: false,
  })
  const job = await ctx.db.get("aiJobs", id)
  if (!job || job.authId !== owner.authId)
    throw new ConvexError("AI_JOB_NOT_FOUND")
  return job
}
/**
 * Review and Accept: `ownedJobNoTaskGate` plus the Multilingual gate for a
 * translation. No API connection needed, so a done job stays reviewable and
 * acceptable while the AI key is gone.
 */
async function ownedJobForReview(ctx: Ctx, id: Id<"aiJobs">): Promise<Job> {
  const job = await ownedJobNoTaskGate(ctx, id)
  if (job.kind === "translation") await requireAiTranslationModule(ctx)
  return job
}
/** `ownedJobNoTaskGate` plus `taskGate`: Resume, which may reach a provider. */
export async function ownedJob(ctx: Ctx, id: Id<"aiJobs">): Promise<Job> {
  const job = await ownedJobNoTaskGate(ctx, id)
  await taskGate(ctx, job.kind, !job.localRoute)
  return job
}
async function monthBlock(ctx: Ctx, job?: Job) {
  const month = await currentMonth(ctx, Date.now())
  const reservation = job?.reservationKey
    ? await ctx.db
        .query("aiSpendingJobReservations")
        .withIndex("by_reservationKey", (q) =>
          q.eq("reservationKey", job.reservationKey!)
        )
        .unique()
    : null
  const row = reservation
    ? await ctx.db.get("aiSpendingMonths", reservation.monthId)
    : month.row
  const spentMicros = row?.spentMicros ?? 0,
    reservedMicros = row?.reservedMicros ?? 0
  const total = BigInt(spentMicros) + BigInt(reservedMicros),
    cap = BigInt(month.capMicros)
  return {
    spentMicros,
    reservedMicros,
    capMicros: month.capMicros,
    status:
      total >= cap
        ? ("reached" as const)
        : total * 5n >= cap * 4n
          ? ("warn80" as const)
          : ("below" as const),
  }
}
function fits(month: Infer<typeof monthValidator>, estimate: number): boolean {
  return (
    BigInt(month.spentMicros) +
      BigInt(month.reservedMicros) +
      BigInt(estimate) <=
    BigInt(month.capMicros)
  )
}

/** Pinned selection and templates: estimates and workers build the same input. */
export function jobGenerationProfile(job: Pick<Job, "kind" | "outputContract">): "brand-translation" | "page-creation" | "editorial-copy" {
  return job.kind === "translation" ? "brand-translation" : job.outputContract === "page-creator" ? "page-creation" : "editorial-copy"
}

export function jobGenerationInput(
  job: Pick<
    Job,
    | "kind"
    | "outputContract"
    | "brief"
    | "locale"
    | "title"
    | "systemPrompt"
    | "userPromptTemplate"
    | "brandVoice"
    | "siteFacts"
    | "sourceLocale"
    | "targetLocale"
  >,
  unit: Pick<Unit, "index" | "blockType" | "purpose" | "input" | "repair">,
  units: readonly UnitWork[],
  estimating = false
) {
  if (job.kind === "translation")
    return {
      instructions: buildTranslationSystemPrompt(
        job.sourceLocale!,
        job.targetLocale!,
        false
      ),
      prompt: renderTemplate(
        readAiValue(job.userPromptTemplate, ""),
        { text: unit.input! }
      ),
    }
  const agent = job.outputContract === "page-creator" ? AGENTS["page-creator"] : AGENTS.content
  return buildPageFillGenerationInput({
    outputContract: job.outputContract,
    systemTemplate: job.systemPrompt ?? agent.defaultSystemPrompt,
    userTemplate:
      readAiValue(job.userPromptTemplate, ""),
    language: languageName(job.locale),
    blockType: assertBlockType(unit.blockType!),
    pageBrief: job.brief!,
    purpose: unit.purpose!,
    missingFields: unit.repair?.gaps.map((gap) => gap.field),
    site: job,
    context: {
      pageTitle: job.title,
      siblings: units
        .filter((row) => row.index < unit.index)
        .map((row) => ({
          type: row.blockType!,
          text:
            row.state === "saved" && typeof row.output === "object"
              ? flattenBlockText(currentBlocks([row.output], job.locale)[0])
              : estimating
                ? "é".repeat(SIBLING_TEXT_CAP + 1)
                : "",
        })),
    },
  })
}
/**
 * True while every outstanding write unit's block type still fits the
 * writer's list levels. A type edited deeper after Start is never resumed
 * or prompted (the estimate guard covers API jobs only).
 */
export function outstandingUnitsWritable(
  job: { kind: string },
  units: readonly { state: string; blockType?: string }[]
): boolean {
  if (job.kind !== "write") return true
  return units.every((unit) => {
    if (unit.state === "saved" || !unit.blockType) return true
    const def = readBlockDefinition(unit.blockType)
    return !def || withinWriterListLevels(def)
  })
}
async function estimateUnits(
  ctx: Ctx,
  job: Parameters<typeof jobGenerationInput>[0] & {
    tuple: ApiModelTuple
    assistantInstructions?: string
  },
  units: readonly UnitWork[]
): Promise<number> {
  let total = 0
  for (const unit of units) {
    if (unit.state === "saved") continue
    // Bounded by the writer's own 24-row and list-level limits; a block type
    // edited deeper than the writer supports is refused, never estimated.
    const gapFields = job.outputContract === "page-creator"
      ? pageCreatorEstimateGapFields(readBlockDefinition(assertBlockType(unit.blockType!)))
      : []
    if (!gapFields) throw new ConvexError("AI_JOB_INPUT_INVALID")
    const estimateUnit = job.outputContract === "page-creator" ? {
      ...unit,
      repair: { attempt: unit.repair?.attempt ?? 0, gaps: [
        ...gapFields.map((field) => ({ code: "parse_gap" as const, field })),
        { code: "parse_gap" as const, field: "output" },
      ] },
    } : unit
    const generation = jobGenerationInput(job, estimateUnit, units, true)
    const profile = jobGenerationProfile(job)
    const phase =
      job.kind === "write" ? ("page-fill" as const) : ("translation" as const)
    const request = {
      target: { lane: "runtime", provider: job.tuple.provider },
      tuple: job.tuple,
      profile,
      phase,
      ...generation,
      instructions: assistantInstructionsForProfile(
        profile,
        job.assistantInstructions,
        generation.instructions
      ),
      input: { prompt: generation.prompt },
      requirements: { inputModalities: ["text"], structuredOutput: job.outputContract === "page-creator" },
      output: { kind: "text" },
    } as GenerationRequest<string>
    const priced = await pricing(
      ctx,
      {
        attemptKey: "page-job-estimate",
        provider: job.tuple.provider,
        modelId: job.tuple.model,
        lane: "runtime",
        profile,
        phase,
        inputTokens: inputTokenEstimate(request),
        imageTokens: 0,
        maxOutputTokens: maxOutputTokensFor(request),
      },
      Date.now()
    )
    total = moneyInteger(total + priced.estimateMicros * (job.outputContract === "page-creator" && (unit.repair?.attempt ?? 0) < 1 ? 2 : 1))
  }
  return total
}
/**
 * Whole-page translation fills an empty body, including a version whose title
 * was saved first. Pure-form types keep their existing all-content protection.
 * The effective draft/snapshot and its generation use the editor's reader.
 */
async function targetLocaleStatus(
  ctx: Ctx,
  page: Doc<"pages">,
  locale: string
): Promise<{ hasContent: boolean; draftGeneration: number }> {
  const states = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", page._id).eq("locale", locale)
    )
    .take(2)
  if (states.length > 1) throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  const state = states[0]
  if (!state) return { hasContent: false, draftGeneration: 0 }
  const draftGeneration = state.draftGeneration
  const source = await currentLocaleSource(ctx, page, state)
  return {
    hasContent: source
      ? !contentTypeDefs[page.pageType].capabilities.blockBody ||
        ((source.content.blocks as unknown[] | undefined)?.length ?? 0) > 0
      : state.currentSnapshotId !== undefined || state.hasCurrentSnapshot,
    draftGeneration,
  }
}
type TypedDraft = NonNullable<NonNullable<Job["sourcePage"]>["draft"]>
/**
 * The source language's draft as the typed save input: only the descriptor's
 * localized fields (absent keys stay absent, empty values stay), plus the
 * blocks when the content type has a block body.
 */
function pinnedSourceDraft(
  pageType: Doc<"pages">["pageType"],
  content: Record<string, unknown>,
  locale: string
): TypedDraft {
  // The robots choices travel to the translated draft; the language-bound
  // text values (social text, structured data, keywords) never do, and the
  // card excerpt is added by `translatedDraft`. That choice is the AI
  // translation list, kept apart from how a draft is serialized.
  return draftInputOf(pageType, content, locale, {
    seoKeys: PER_LANGUAGE_ROBOTS_KEYS,
    cardExcerpt: false,
  }) as unknown as TypedDraft
}
/**
 * The one adapter from stored content to the typed draft save input (the
 * descriptor's declared localized keys, the common per-language fields and the
 * blocks of a block-body type). Every AI accept arm uses it.
 */
function draftInputOf(
  pageType: Doc<"pages">["pageType"],
  content: Record<string, unknown>,
  locale: string,
  options: {
    blocks?: readonly unknown[]
    seoKeys?: readonly (keyof PerLanguageSeo)[]
    cardExcerpt?: boolean
  } = {}
): Record<string, unknown> {
  const def = contentTypeDefs[pageType]
  return draftInputFromContent({
    pageType,
    localizedKeys: Object.keys(def.localizedFields),
    blockBody: def.capabilities.blockBody,
    content: currentContent(content, locale),
    ...options,
  })
}
/** The pinned draft with the translation applied: nothing is read from the live source. */
export function translatedDraft(
  pinned: TypedDraft,
  translated: NonNullable<Job["suggestion"]>
): TypedDraft {
  let localized = structuredClone(pinned.localized) as Record<string, unknown>
  for (const leaf of translated.translatables)
    localized = setValueAtFieldPath(
      localized,
      parseFieldPath(leaf.path),
      leaf.value
    ) as Record<string, unknown>
  localized.title = translated.title
  if (translated.heading !== undefined) localized.heading = translated.heading
  // Absent stays absent: assembly returns a meta field only if the source had it.
  if (translated.metaTitle !== undefined)
    localized.metaTitle = translated.metaTitle
  if (translated.metaDescription !== undefined)
    localized.metaDescription = translated.metaDescription
  // ADR-0037 amendment (2026-11-17): the social text and card excerpt are
  // translated; structured data never is.
  const seo: Record<string, unknown> = {
    ...((pinned as { seo?: Record<string, unknown> }).seo ?? {}),
  }
  if (translated.ogTitle !== undefined) seo.ogTitle = translated.ogTitle
  if (translated.ogDescription !== undefined)
    seo.ogDescription = translated.ogDescription
  return {
    pageType: pinned.pageType,
    localized,
    ...(Object.keys(seo).length > 0 ? { seo } : {}),
    ...(translated.cardExcerpt !== undefined
      ? { cardExcerpt: translated.cardExcerpt }
      : {}),
    ...("blocks" in pinned ? { blocks: translated.blocks } : {}),
  } as unknown as TypedDraft
}
/**
 * What a local job freezes in place of an API tuple: the owner's Instructions
 * and prompt templates. Read without any API-connection check, which only API
 * routes need (same source as `localGeneration.prepare`).
 */
async function readLocalJobConfig(ctx: Ctx, kind: Input["kind"]) {
  const assistantId = JOB_ASSISTANT[kind]
  const agent = ASSISTANT_AGENT[assistantId]
  const [settings, agentConfig] = await Promise.all([
    ctx.db.query("siteSettings").first(),
    ctx.db
      .query("agentConfigs")
      .withIndex("by_agent", (q) => q.eq("agent", agent))
      .unique(),
  ])
  const def = AGENTS[agent]
  return {
    assistantInstructions: resolveAssistantInstructions(
      assistantId,
      settings?.aiRuntime?.assistants?.[assistantId]?.instructions
    ),
    userPromptTemplate:
      readAiValue(agentConfig?.userPromptTemplate, ""),
    // The system prompt is the registry default (write only); brand voice too.
    systemPrompt: kind === "write" ? def.defaultSystemPrompt : undefined,
    brandVoice:
      kind === "write" ? (settings?.brandVoice ?? undefined) : undefined,
    siteFacts:
      kind === "write" ? readSiteFacts(settings) || undefined : undefined,
  }
}
async function prepare(
  ctx: Ctx,
  authId: string,
  input: Input,
  route: JobRoute = { kind: "api" }
) {
  if (route.kind === "api") {
    // First: an assistant the owner moved to a local tool takes no API run.
    await assertAssistantNotOnLocalTool(
      ctx,
      JOB_ASSISTANT[input.kind]
    )
  }
  if (input.kind === "write") {
    if (
      !input.brief.trim() ||
      input.brief.length > 2000 ||
      !input.meta.title.trim() ||
      input.rows.length < 1 ||
      input.rows.length > 8
    )
      throw new ConvexError("AI_JOB_INPUT_INVALID")
    // The server authority for the list the planner offers: an archived
    // block, or one whose required fields the writer cannot complete, is
    // refused before any paid writing (API and local Start share this).
    const active: readonly string[] = activeBlockTypes(ARCHIVED_BLOCK_TYPES)
    const availability = await readBlockModuleAvailability(ctx)
    const offered: readonly string[] = pageCreatorBlockTypes(
      ARCHIVED_BLOCK_TYPES,
      availability
    )
    for (const row of input.rows) {
      const blockType = assertBlockType(row.blockType)
      if (!active.includes(blockType))
        throw new ConvexError("BLOCK_TYPE_ARCHIVED")
      // A stale tab may still list a block whose module was turned off.
      if (!isBlockModuleAvailable(readBlockDefinition(blockType), availability))
        throw new ConvexError("AI_JOB_BLOCK_MODULE_OFF")
      if (!offered.includes(blockType))
        throw new ConvexError("AI_JOB_INPUT_INVALID")
      if (!row.purpose.trim() || row.purpose.length > 500)
        throw new ConvexError("AI_JOB_INPUT_INVALID")
    }
    // A language of this site (LOCALE_NOT_ENABLED otherwise), before the
    // page, the job and the reservation: a stale tab may offer a removed one.
    await assertOrdinaryLocale(ctx, input.locale)
  } else {
    if (input.sourceLocale === input.targetLocale)
      throw new ConvexError("AI_JOB_INPUT_INVALID")
    // Both must be languages of this site (LOCALE_NOT_ENABLED otherwise).
    await assertOrdinaryLocale(ctx, input.sourceLocale)
    await assertOrdinaryLocale(ctx, input.targetLocale)
  }
  const profile =
    input.kind === "write" ? "page-creation" : "brand-translation"
  const phase = input.kind === "write" ? "page-fill" : "translation"
  let common
  if (route.kind === "local") {
    const config = await readLocalJobConfig(ctx, input.kind)
    common = {
      kind: input.kind,
      tuple: undefined,
      localRoute: route.localRoute,
      ...config,
    }
  } else {
    const contentConfig =
      input.kind === "write"
        ? await readContentGenerationConfig(ctx, authId, "page-creator")
        : undefined
    const cfg = contentConfig ?? (await readTranslationConfig(ctx, authId))
    const options = {
      providerDefaults: cfg.providerDefaults ?? undefined,
      taskDefaults: cfg.taskDefaults ?? undefined,
      modelOverrides: cfg.modelOverrides ?? undefined,
    }
    let tuple
    try {
      tuple = resolveAssistantRuntimeTuple(cfg.assistant, {
        profile,
        phase,
        legacyModelId: cfg.modelId ?? undefined,
        ...options,
        catalog: catalogFromEntries(cfg.catalog),
      })
    } catch (error) {
      if (error instanceof ConvexError) throw error
      // An inherited saved selection the catalog no longer accepts (for
      // example its row was removed): Start refuses it with
      // the same plain refusal as a saved assistant model, not a bare error.
      const saved = savedRuntimeSelection({ provider: cfg.assistant.provider, profile, ...options })
      if (!saved) throw error
      throw selectionRefusal(saved.tuple.provider, saved.tuple.model, phase)
    }
    common = {
      kind: input.kind,
      tuple,
      localRoute: undefined,
      assistantInstructions: cfg.assistant.instructions,
      userPromptTemplate: cfg.userPromptTemplate,
      systemPrompt: contentConfig?.systemPrompt,
      brandVoice: contentConfig?.brandVoice ?? undefined,
      siteFacts: contentConfig?.siteFacts ?? undefined,
    }
  }
  if (input.kind === "write")
    return {
      ...common,
      kind: "write" as const,
      title: input.meta.title,
      locale: input.locale,
      brief: input.brief,
      sourceLocale: undefined,
      targetLocale: undefined,
      sourcePage: undefined,
      draftGeneration: 0,
      targetDraftGeneration: undefined,
      units: input.rows.map((row, index) => ({
        ...row,
        index,
        kind: "write" as const,
        state: "waiting" as const,
        reused: false,
        costMicros: 0,
        attemptKeys: [] as string[],
      })),
    }
  // Reuse the editor's source projection and descriptor collector, with no live reads in workers.
  const result: FunctionReturnType<typeof api.cms.pages.getForEdit> =
    await ctx.runQuery(api.cms.pages.getForEdit, { id: input.pageId })
  const page = result?.page
  const state = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", input.pageId).eq("locale", input.sourceLocale)
    )
    .unique()
  const content = page?.content?.[input.sourceLocale] as
    Record<string, unknown> | undefined
  if (!page || !state || !content || typeof content.title !== "string")
    throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  // ADR-0037 amendment (2026-11-17): no translation into a language where
  // the content type is switched off.
  await assertPageTypeTranslatedIn(
    ctx,
    { pageId: page._id, pageType: page.pageType },
    input.targetLocale
  )
  const sourcePage: PageTranslationContent & {
    blocks: Block[]
    translatables: NonNullable<PageTranslationContent["translatables"]>
  } = {
    title: content.title,
    ...(typeof content.heading === "string" ? { heading: content.heading } : {}),
    ...(typeof content.metaTitle === "string"
      ? { metaTitle: content.metaTitle }
      : {}),
    ...(typeof content.metaDescription === "string"
      ? { metaDescription: content.metaDescription }
      : {}),
    ...(typeof readLocalizedSeo(content).ogTitle === "string"
      ? { ogTitle: readLocalizedSeo(content).ogTitle as string }
      : {}),
    ...(typeof readLocalizedSeo(content).ogDescription === "string"
      ? { ogDescription: readLocalizedSeo(content).ogDescription as string }
      : {}),
    ...(typeof content.cardExcerpt === "string"
      ? { cardExcerpt: content.cardExcerpt }
      : {}),
    blocks: currentBlocks((content.blocks ?? []) as StoredBlock[], input.sourceLocale),
    translatables: collectTranslatableLeaves(
      contentTypeDefs[page.pageType].localizedFields,
      content
    ),
  }
  // The complete typed draft of this one generation, pinned with the segments.
  const sourceDraft = pinnedSourceDraft(page.pageType, content, input.sourceLocale)
  const target = await targetLocaleStatus(ctx, page, input.targetLocale)
  if (target.hasContent) throw new ConvexError("AI_JOB_TARGET_HAS_CONTENT")
  let segments: Awaited<ReturnType<typeof enumerateSegments>>
  try {
    segments = await enumerateSegments(sourcePage)
  } catch (error) {
    // Over the supported size (60 segments, 5,000 characters of plain text,
    // 200,000 of rich text): refused here, before any reservation.
    if (error instanceof TranslationLimitError)
      throw new ConvexError("AI_JOB_SOURCE_TOO_LARGE")
    throw error
  }
  return {
    ...common,
    kind: "translation" as const,
    title: sourcePage.title,
    locale: input.targetLocale,
    brief: undefined,
    sourceLocale: input.sourceLocale,
    targetLocale: input.targetLocale,
    sourcePage: { ...sourcePage, draft: sourceDraft },
    draftGeneration: state.draftGeneration,
    targetDraftGeneration: target.draftGeneration,
    units: segments.map((segment) => ({
      index: segment.index,
      kind: "translation" as const,
      address: segment.address,
      segmentKind: segment.kind,
      input: segment.text,
      state: "waiting" as const,
      reused: false,
      costMicros: 0,
      attemptKeys: [] as string[],
    })),
  }
}

/** The prepared job of an API route, typed with its tuple. */
function withApiTuple<P extends { tuple: Job["tuple"] }>(
  prepared: P
): P & { tuple: NonNullable<Job["tuple"]> } {
  return { ...prepared, tuple: apiTupleOf(prepared) }
}
export async function noOtherActive(
  ctx: MutationCtx,
  authId: string,
  except?: Id<"aiJobs">
): Promise<void> {
  for (const state of ["running", "canceling"] as const) {
    const rows = await ctx.db
      .query("aiJobs")
      .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
        q.eq("authId", authId).eq("state", state)
      )
      .take(2)
    for (const row of rows) {
      if (row._id === except) continue
      if (expired(row)) await expire(ctx, row)
      else throw new ConvexError("AI_JOB_ALREADY_ACTIVE")
    }
  }
}
async function readStartGenerations(ctx: MutationCtx, pageId: Id<"pages">) {
  const life = await ctx.db
    .query("pagePublicationPageStates")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
    .take(2)
  const shared = await ctx.db
    .query("pageSharedDrafts")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
    .take(2)
  if (life.length !== 1 || shared.length !== 1)
    throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  return {
    startLifecycleGeneration: life[0]!.lifecycleGeneration,
    startSharedDraftGeneration: shared[0]!.generation,
  }
}
/**
 * The one place a job starts, for both routes: owner and rate checks, the
 * draft Page of a write job, the start generations, the job and its units.
 * An API job is priced and reserved, and its first units are enqueued. A local
 * job is neither: it has no price, no reservation and no Workpool work; its
 * units wait for the runner, and a lease check is scheduled.
 */
export async function startJobCore(
  ctx: MutationCtx,
  input: Input,
  route: JobRoute
): Promise<Id<"aiJobs">> {
  const authId = await taskGate(ctx, input.kind, route.kind === "api")
  if (input.kind === "write" && !contentTypeDefs[input.pageType].capabilities.aiPageCreation)
    throw new ConvexError({ code: "AI_PAGE_TYPE_UNSUPPORTED", pageType: input.pageType })
  await enforceAiRateLimit(ctx, { pageOp: true })
  await noOtherActive(ctx, authId)
  const prepared = {
    ...await prepare(ctx, authId, input, route),
    ...(input.kind === "write" ? { outputContract: "page-creator" as const } : {}),
  }
  const estimateMicros =
    route.kind === "api"
      ? await estimateUnits(ctx, withApiTuple(prepared), prepared.units)
      : 0
  const pageId: Id<"pages"> =
    input.kind === "translation"
      ? input.pageId
      : await ctx.runMutation(api.cms.pages.create, {
          pageType: input.pageType,
          status: "draft",
          slug: input.meta.slug,
          title: input.meta.title,
          defaultLocale: input.locale,
          content: {
            [input.locale]: {
              title: input.meta.title,
              blocks: [],
              ...(input.meta.metaTitle !== undefined
                ? { metaTitle: input.meta.metaTitle }
                : {}),
              ...(input.meta.metaDescription !== undefined
                ? { metaDescription: input.meta.metaDescription }
                : {}),
            },
          },
        })
  const state = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", pageId).eq("locale", prepared.locale)
    )
    .unique()
  if (input.kind === "write" && !state)
    throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  // Dismiss trashes the new page only while these still hold.
  const startGenerations =
    input.kind === "write" ? await readStartGenerations(ctx, pageId) : {}
  const { units, ...fields } = prepared
  // Exactly one route is set on every job.
  if ((fields.tuple === undefined) === (fields.localRoute === undefined))
    throw new Error("A job has exactly one of an API tuple and a local route.")
  const now = Date.now()
  const jobId = await ctx.db.insert("aiJobs", {
    ...fields,
    sourcePage: fields.sourcePage
      ? {
          ...fields.sourcePage,
          translatables: [...fields.sourcePage.translatables],
        }
      : undefined,
    authId,
    pageId,
    draftGeneration:
      input.kind === "write" ? state!.draftGeneration : prepared.draftGeneration,
    ...startGenerations,
    state: "running",
    estimateMicros,
    costMicros: 0,
    createdAt: now,
    expiresAt: now + SEVEN_DAYS,
  })
  if (route.kind === "api") {
    const reservationKey = await reservePageJob(
      ctx,
      authId,
      jobId,
      estimateMicros
    )
    await ctx.db.patch("aiJobs", jobId, { reservationKey })
  }
  for (const unit of units)
    await ctx.db.insert("aiJobUnits", { ...unit, authId, jobId })
  await ctx.scheduler.runAt(now + SEVEN_DAYS, internal.cms.aiJobs.expireJob, {
    jobId,
  })
  if (route.kind === "local")
    await renewRunnerLease(
      ctx,
      (await ctx.db.get("aiJobs", jobId))!,
      route.runnerSecretHash
    )
  await advance(ctx, (await ctx.db.get("aiJobs", jobId))!)
  return jobId
}
export const startPageJob = mutation({
  args: { input: pageJobInputValidator },
  returns: v.id("aiJobs"),
  handler: async (ctx, { input }): Promise<Id<"aiJobs">> =>
    startJobCore(ctx, input, { kind: "api" }),
})

/**
 * Moves a local job's lease forward and reschedules its check: the previous
 * check is canceled, so one is pending at a time. A hash replaces the runner
 * (Resume); without one the current runner stays.
 */
export async function renewRunnerLease(
  ctx: MutationCtx,
  job: Job,
  secretHash?: string
): Promise<void> {
  const hash = secretHash ?? job.runner?.secretHash
  if (!hash) throw new Error("A local job has a runner.")
  if (job.runner?.checkId) await ctx.scheduler.cancel(job.runner.checkId)
  const leaseExpiresAt = Date.now() + LEASE_MS
  const checkId = await ctx.scheduler.runAt(
    leaseExpiresAt,
    internal.cms.aiLocalJobs.checkLocalRunner,
    { jobId: job._id }
  )
  await ctx.db.patch("aiJobs", job._id, {
    runner: { secretHash: hash, leaseExpiresAt, checkId },
  })
}
export async function finish(
  ctx: MutationCtx,
  job: Job,
  state: "done" | "canceled" | "failed" | "capped"
): Promise<void> {
  const units = await unitsFor(ctx, job._id)
  let suggestion: Job["suggestion"]
  if (state === "done" && job.kind === "translation") {
    if (!job.sourcePage) throw new Error("Missing pinned translation source.")
    suggestion = await assembleTranslation(
      currentContent(job.sourcePage, job.sourceLocale!),
      units.map((unit) => {
        if (!unit.address || typeof unit.output !== "string")
          throw new Error("Missing translation unit output.")
        return { address: unit.address, text: unit.output }
      })
    )
    // Before `sourcePage` is cleared below: the complete translated draft.
    if (job.sourcePage.draft)
      suggestion = {
        ...suggestion,
        draft: translatedDraft(currentContent(job.sourcePage.draft, job.sourceLocale!), suggestion),
      }
  }
  await endJob(
    ctx,
    job,
    state,
    state === "done"
      ? {
          brief: undefined,
          sourcePage: undefined,
          systemPrompt: undefined,
          assistantInstructions: undefined,
          userPromptTemplate: undefined,
          brandVoice: undefined,
          siteFacts: undefined,
          suggestion,
        }
      : {}
  )
  if (state === "done")
    for (const unit of units)
      await ctx.db.patch("aiJobUnits", unit._id, { input: undefined })
}
export async function advance(ctx: MutationCtx, job: Job): Promise<void> {
  if (expired(job)) return expire(ctx, job)
  if (!active(job)) return
  const units = await unitsFor(ctx, job._id)
  if (
    units.every((unit) => unit.state === "saved") &&
    !units.some((unit) => unit.workId)
  )
    return finish(ctx, job, "done")
  if (job.state === "canceling") {
    if (!units.some((unit) => unit.workId || unit.state === "inProgress"))
      await finish(ctx, job, job.stopReason ?? "canceled")
    return
  }
  // Settle existing results/cancellation above, but never queue another old unit.
  if (!pageJobOutputContractSupported(job)) return
  try {
    await assertPageJobEligible(ctx, job)
  } catch (error) {
    if (!isPageJobEligibilityRefusal(error)) throw error
    await stop(ctx, job, "canceled")
    return advance(ctx, { ...job, state: "canceling", stopReason: "canceled" })
  }
  // A local runner claims its own units; a local job is never priced or capped.
  if (job.localRoute) return
  const month = await monthBlock(ctx, job)
  if (!fits(month, 0)) {
    await stop(ctx, job, "capped")
    return advance(ctx, { ...job, state: "canceling", stopReason: "capped" })
  }
  const available =
    (job.kind === "write" ? 1 : 6) - units.filter((unit) => unit.workId).length
  for (const unit of units
    .filter((unit) => unit.state === "waiting" && !unit.workId)
    .slice(0, available)) {
    const workId: WorkId = await pageJobPool.enqueueAction(
      ctx,
      internal.agents.pageJobWorker.runUnit,
      { jobId: job._id, unitId: unit._id },
      {
        retry: false,
        onComplete: internal.cms.aiJobs.onComplete,
        context: { jobId: job._id, unitId: unit._id },
      }
    )
    await ctx.db.patch("aiJobUnits", unit._id, { workId })
  }
}
export const cancelPageJob = mutation({
  args: { jobId: v.id("aiJobs") },
  returns: v.null(),
  handler: async (ctx, { jobId }): Promise<null> => {
    const job = await ownedJobNoTaskGate(ctx, jobId)
    if (expired(job)) await expire(ctx, job)
    else if (active(job)) {
      await stop(ctx, job, "canceled")
      await advance(ctx, { ...job, state: "canceling", stopReason: "canceled" })
    }
    return null
  },
})
export const resumePageJob = mutation({
  args: { jobId: v.id("aiJobs") },
  returns: v.null(),
  handler: async (ctx, { jobId }): Promise<null> => {
    // A local job resumes through `aiLocalJobs.resumeLocalPageJob`, which
    // brings its own runner secret.
    const owned = await ownedJobNoTaskGate(ctx, jobId)
    if (!pageJobOutputContractSupported(owned))
      throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
    if (owned.localRoute)
      throw new ConvexError("AI_JOB_RESUME_LOCAL")
    const job = await ownedJob(ctx, jobId)
    if (
      job.reviewedAt !== undefined ||
      expired(job) ||
      !["canceled", "failed", "capped"].includes(job.state)
    )
      throw new ConvexError("AI_JOB_NOT_RESUMABLE")
    // Before reservation or resets: the live target must still allow work.
    await assertPageJobEligible(ctx, job)
    const units = await unitsFor(ctx, jobId)
    if (await jobIsStillSettling(ctx, units))
      throw new ConvexError("AI_JOB_STILL_SETTLING")
    await noOtherActive(ctx, job.authId, jobId)
    await enforceAiRateLimit(ctx, { pageOp: true })
    await requireJobProvider(ctx, job)
    const estimateMicros = await estimateUnits(
      ctx,
      { ...job, tuple: apiTupleOf(job) },
      units
    )
    const reservationKey = await reservePageJob(
      ctx,
      job.authId,
      jobId,
      estimateMicros
    )
    for (const unit of units)
      await ctx.db.patch(
        "aiJobUnits",
        unit._id,
        unit.state === "saved"
          ? { reused: true }
          : { state: "waiting", claimToken: undefined }
      )
    await ctx.db.patch("aiJobs", jobId, {
      state: "running",
      stopReason: undefined,
      reservationKey,
      estimateMicros,
    })
    await advance(ctx, {
      ...job,
      state: "running",
      stopReason: undefined,
      reservationKey,
      estimateMicros,
    })
    return null
  },
})

/**
 * Whether the modules a job needs still allow it to run: AI effective, and for
 * an API job ready (an API connection), plus Multilingual for a translation,
 * the live page/language target remaining eligible,
 * and the API job's own provider. False means the caller stops the job; any
 * other failure is thrown.
 */
export async function jobModulesAvailable(
  ctx: Ctx,
  job: Job,
  api: boolean
): Promise<boolean> {
  try {
    // An emergency stop must not depend on readable AI/provider settings.
    if (!(await readModuleState(ctx)).enabledModuleIds.has("ai")) return false
    const guard = await resolveOptionalModuleGuardState(ctx, "ai")
    if (!guard.effective) throw new ConvexError("CMS_MODULE_DISABLED")
    if (api && guard.readiness !== "ready")
      throw new ConvexError("CMS_MODULE_NOT_READY")
    if (job.kind === "translation") await requireAiTranslationModule(ctx)
    await assertPageJobEligible(ctx, job)
    if (api) await requireJobProvider(ctx, job)
    return true
  } catch (error) {
    if (isPageJobEligibilityRefusal(error)) return false
    if (
      !(error instanceof ConvexError) ||
      ![
        "CMS_MODULE_DISABLED",
        "CMS_MODULE_NOT_READY",
        "AI_JOB_PROVIDER_UNAVAILABLE",
      ].includes(error.data as string)
    )
      throw error
    return false
  }
}
export const claimUnit = internalMutation({
  args: { jobId: v.id("aiJobs"), unitId: v.id("aiJobUnits") },
  returns: v.union(
    v.object({
      job: schema.doc("aiJobs"),
      unit: schema.doc("aiJobUnits"),
      units: v.array(schema.doc("aiJobUnits")),
      claimToken: v.string(),
      /** The frozen tuple's shared catalog entry, read in this transaction. */
      catalog: v.array(catalogModelEntryValidator),
    }),
    v.null()
  ),
  handler: async (
    ctx,
    { jobId, unitId }
  ): Promise<{
    job: Job
    unit: Unit
    units: Unit[]
    claimToken: string
    catalog: CatalogModelEntry[]
  } | null> => {
    const job = await ctx.db.get("aiJobs", jobId),
      unit = await ctx.db.get("aiJobUnits", unitId)
    if (!job || !unit || unit.jobId !== jobId) return null
    if (!pageJobOutputContractSupported(job)) return null
    // A local job's units are claimed by its runner (`aiLocalJobs`), never here.
    if (job.localRoute) return null
    if (expired(job)) {
      await expire(ctx, job)
      return null
    }
    if (job.state !== "running" || unit.state !== "waiting") return null
    if (!(await jobModulesAvailable(ctx, job, true))) {
      await stop(ctx, job, "canceled")
      return null
    }
    const tuple = apiTupleOf(job)
    if (!fits(await monthBlock(ctx, job), 0)) {
      await stop(ctx, job, "capped")
      return null
    }
    const claimToken = crypto.randomUUID()
    await ctx.db.patch("aiJobUnits", unitId, {
      state: "inProgress",
      claimToken,
    })
    // Only a write job reads its siblings (earlier sections as context), and
    // it runs one unit at a time. A translation runs up to six workers that
    // each write their own unit row: a range read of all rows here made
    // parallel claims conflict, so a translation claim returns none.
    const units = job.kind === "write" ? await unitsFor(ctx, jobId) : []
    return {
      job: namedFields(schema.doc("aiJobs"), job),
      unit: {
        ...namedFields(schema.doc("aiJobUnits"), unit),
        state: "inProgress",
        claimToken,
      },
      units: units.map((row) => namedFields(schema.doc("aiJobUnits"), row)),
      claimToken,
      catalog:
        tuple.mode === "catalog"
          ? await loadCatalogModels(ctx, [
              { provider: tuple.provider, model: tuple.model },
            ])
          : [],
    }
  },
})
/** Shared API/local repair state transition; never fails a job for content gaps. */
export function writeUnitResult(unit: Pick<Unit, "repair">, output: Block, parseGaps: readonly (string | NonNullable<Unit["repair"]>["gaps"][number])[] = []) {
  const def = readBlockDefinition(assertBlockType(output.type))
  const gaps: NonNullable<Unit["repair"]>["gaps"] = [
    ...parseGaps.map((gap) => typeof gap === "string" ? { code: "parse_gap" as const, field: gap } : gap),
    ...writableRequiredGaps(def, output),
  ]
  const retry = gaps.length > 0 && (unit.repair?.attempt ?? 0) < 1
  return {
    state: retry ? "waiting" as const : "saved" as const,
    output,
    claimToken: undefined,
    repair: gaps.length || unit.repair ? { gaps, attempt: retry ? 1 : (unit.repair?.attempt ?? 0) } : undefined,
  }
}

export const saveUnit = internalMutation({
  args: {
    jobId: v.id("aiJobs"),
    unitId: v.id("aiJobUnits"),
    claimToken: v.string(),
    output: v.union(installedBlockValidator, v.string()),
    parseGaps: v.optional(v.array(v.union(v.string(), aiJobRepairValidator.fields.gaps.element))),
  },
  returns: v.boolean(),
  handler: async (ctx, args): Promise<boolean> => {
    const job = await ctx.db.get("aiJobs", args.jobId),
      unit = await ctx.db.get("aiJobUnits", args.unitId)
    if (
      !job ||
      !unit ||
      unit.jobId !== job._id ||
      expired(job) ||
      unit.state !== "inProgress" ||
      unit.claimToken !== args.claimToken ||
      // A local unit is saved by `aiLocalJobs.localSaveUnit`.
      job.localRoute
    )
      return false
    if (
      (job.kind === "write") !== (typeof args.output === "object") ||
      unit.attemptKeys.length === 0
    )
      return false
    if (await unitHasOpenAttempt(ctx, unit)) return false
    if (typeof args.output === "object" && args.output.type !== unit.blockType) return false
    await ctx.db.patch("aiJobUnits", unit._id, typeof args.output === "object" && job.outputContract === "page-creator"
      ? writeUnitResult(unit, args.output, args.parseGaps)
      : { state: "saved", output: args.output })
    return true
  },
})
const completionArgs = vOnCompleteValidator(
  v.object({ jobId: v.id("aiJobs"), unitId: v.id("aiJobUnits") })
)

/** Roll back the entire completion transition if re-enqueue/settlement fails. */
export const completeUnit = internalMutation({
  args: completionArgs,
  returns: v.null(),
  handler: async (ctx, { context, workId, result }): Promise<null> => {
    // A failed callback is not evidence that a successful output was unsaved.
    const unit = await ctx.db.get("aiJobUnits", context.unitId)
    const job = await ctx.db.get("aiJobs", context.jobId)
    if (!unit || !job || unit.jobId !== job._id || unit.workId !== workId)
      return null
    // Only the Workpool calls this; a local job never has a work id.
    if (job.localRoute) return null
    if (expired(job)) {
      await expire(ctx, job)
      return null
    }
    const savedRepairRequest = unit.state === "waiting" && unit.repair && result.kind === "success"
    await ctx.db.patch("aiJobUnits", unit._id, {
      workId: undefined,
      ...(unit.state === "saved" || savedRepairRequest
        ? {}
        : {
            state:
              job.state === "canceling" && unit.state === "waiting"
                ? ("waiting" as const)
                : ("failed" as const),
          }),
    })
    let next = job
    if (unit.state !== "saved" && !savedRepairRequest && job.state === "running") {
      // Use the original admission refusal, even if the target was restored
      // before completion. A live recheck could also relabel provider errors.
      const targetRefused = result.kind === "failed" && (
        result.errorData === "CMS_MODULE_DISABLED" ||
        result.errorData === "AI_JOB_SOURCE_UNAVAILABLE" ||
        result.errorData === "PAGE_PURGE_IN_PROGRESS" ||
        result.errorData === "LOCALE_NOT_ENABLED"
      )
      const stopReason = targetRefused
        ? "canceled"
        : fits(await monthBlock(ctx, job), 0) ? "failed" : "capped"
      await stop(ctx, job, stopReason)
      next = { ...job, state: "canceling", stopReason }
    }
    await advance(ctx, next)
    return null
  },
})

/** Workpool callbacks never throw; a write transition failure is resumable. */
export const onComplete = internalMutation({
  args: completionArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      await ctx.runMutation(internal.cms.aiJobs.completeUnit, args)
    } catch {
      console.error("AI_PAGE_JOB_COMPLETION_FAILED")
      try {
        const job = await ctx.db.get("aiJobs", args.context.jobId)
        const unit = await ctx.db.get("aiJobUnits", args.context.unitId)
        // Writes are serial: rollback leaves this completed worker as the only
        // work id. Preserve its copy and repair budget for explicit Resume.
        if (job?.kind === "write" && !job.localRoute && !expired(job) && active(job) &&
            unit?.jobId === job._id && unit.workId === args.workId) {
          await ctx.db.patch("aiJobUnits", unit._id, {
            workId: undefined,
            claimToken: undefined,
            state: unit.state === "saved" ? "saved" : "failed",
          })
          await finish(ctx, job, "failed")
        }
      } catch {
        console.error("AI_PAGE_JOB_COMPLETION_RECOVERY_FAILED")
      }
    }
    return null
  },
})
export const expireJob = internalMutation({
  args: { jobId: v.id("aiJobs") },
  returns: v.null(),
  handler: async (ctx, { jobId }): Promise<null> => {
    const job = await ctx.db.get("aiJobs", jobId)
    if (job && expired(job)) await expire(ctx, job)
    return null
  },
})
/**
 * The text a reader of the page sees in one field: only editorial `text` and
 * `richText` values, found through `group` and `list` at any depth. Links,
 * images, selects, relations, ids and every other kind add nothing (the same
 * rule as `collectTranslatableLeaves`). A link's own label, if any, is stored
 * as a separate `text` field, so it is read there.
 */
function readableFieldText(
  def: Primitive,
  value: unknown,
  parts: string[],
  blockType: string,
  path: string,
  translation = false
): void {
  if (def.kind === "text" || def.kind === "richText") {
    if (!isEditorialTextPrimitive(def) || typeof value !== "string") return
    // A translation review shows only text a translation may change.
    if (translation && (isConsentSentence(def) || (def.kind === "text" && !isTranslatableTextPrimitive(def))))
      return
    if (def.kind === "text") {
      pushDescriptorText(def, value, parts, blockType, path)
      return
    }
    const plain = richTextToPlainText(value)
    if (plain) parts.push(plain)
    return
  }
  if (def.kind === "group") {
    const fields = def.config.fields as Record<string, Primitive>
    const object =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
    for (const [key, child] of Object.entries(fields))
      readableFieldText(
        child,
        object[key],
        parts,
        blockType,
        `${path}.${key}`,
        translation
      )
    return
  }
  if (def.kind === "list" && Array.isArray(value))
    value.forEach((row, index) =>
      readableFieldText(
        def.config.item as Primitive,
        row,
        parts,
        blockType,
        `${path}[${index}]`,
        translation
      )
    )
}
/** Readable text of one block, uncut, as an ordered field list for the review view. */
function blockTextFields(
  block: Block,
  translation = false
): { label: string; text: string }[] {
  const read = readBlock(block)
  const def = readBlockDefinition(read.type)
  const fields: { label: string; text: string }[] = []
  // A type without a definition shows nothing rather than a dump of its values.
  if (!def) return fields
  const add = (
    label: string,
    primitive: Primitive,
    value: unknown,
    path: string
  ) => {
    const parts: string[] = []
    readableFieldText(primitive, value, parts, read.type, path, translation)
    const text = parts.join("\n").trim()
    if (text) fields.push({ label, text })
  }
  const humanize = (key: string) =>
    key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/^./, (c) => c.toUpperCase())
  if (def.primary.kind === "group") {
    const group = def.primary.config.fields as Record<string, Primitive>
    const value = (read.primary ?? {}) as Record<string, unknown>
    for (const [key, child] of Object.entries(group))
      add(humanize(key), child, value[key], `primary.${key}`)
  } else add("Content", def.primary, read.primary, "primary")
  if (def.items !== undefined && "items" in read)
    add("Items", def.items, read.items, "items")
  return fields
}
const readableFieldValidator = v.object({
  label: v.string(),
  text: v.string(),
})
/** Readable rows of a translated page's own text: title, meta, other text fields. */
function translationPageFields(
  suggestion: NonNullable<Job["suggestion"]>
): { label: string; text: string }[] {
  const rows: { label: string; text: string }[] = [
    { label: "Title", text: suggestion.title },
  ]
  if (suggestion.metaTitle)
    rows.push({ label: "Meta title", text: suggestion.metaTitle })
  if (suggestion.metaDescription)
    rows.push({ label: "Meta description", text: suggestion.metaDescription })
  if (suggestion.ogTitle)
    rows.push({ label: "Social title", text: suggestion.ogTitle })
  if (suggestion.ogDescription)
    rows.push({ label: "Social description", text: suggestion.ogDescription })
  if (suggestion.cardExcerpt)
    rows.push({ label: "Card excerpt", text: suggestion.cardExcerpt })
  for (const leaf of suggestion.translatables) {
    const text =
      leaf.kind === "richText" ? richTextToPlainText(leaf.value) : leaf.value
    if (!text.trim()) continue
    const name = leaf.path
      .replace(/\[\d+\]/g, "")
      .split(".")
      .filter(Boolean)
    const last = name[name.length - 1] ?? leaf.path
    rows.push({
      label: last
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (c) => c.toUpperCase()),
      text: text.trim(),
    })
  }
  return rows
}
export const pageJobResult = query({
  args: { jobId: v.id("aiJobs") },
  returns: v.object({
    jobId: v.id("aiJobs"),
    kind: v.union(v.literal("write"), v.literal("translation")),
    pageId: v.id("pages"),
    title: v.string(),
    locale: v.string(),
    pageAvailable: v.boolean(),
    // A subscribed review can observe Accept/Dismiss before its parent unmounts.
    closed: v.optional(v.boolean()),
    // Translation jobs only. `pageFields` are the translated page's own text
    // (Title first, then Meta title and Meta description when present);
    // `sections` are its translated sections, in page order.
    sourceLocale: v.optional(v.string()),
    targetLocale: v.optional(v.string()),
    sourceChanged: v.optional(v.boolean()),
    pageFields: v.optional(v.array(readableFieldValidator)),
    sections: v.array(
      v.object({
        index: v.number(),
        blockType: v.string(),
        purpose: v.string(),
        fields: v.array(readableFieldValidator),
        block: v.optional(installedBlockValidator),
        repair: v.optional(aiJobRepairValidator),
      })
    ),
  }),
  handler: async (ctx, { jobId }) => {
    const job = await ownedJobForReview(ctx, jobId)
    if (job.reviewedAt !== undefined) return {
      jobId,
      kind: job.kind,
      pageId: job.pageId,
      title: job.title,
      locale: job.locale,
      pageAvailable: await pageActive(ctx, job.pageId),
      closed: true,
      sections: [],
    }
    if (!resultReviewable(job)) throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
    const pageAvailable = await pageActive(ctx, job.pageId)
    if (job.kind === "translation") {
      const suggestion = job.suggestion!
      const sourceState = await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", job.pageId).eq("locale", job.sourceLocale!)
        )
        .take(2)
      return {
        jobId,
        kind: "translation" as const,
        pageId: job.pageId,
        title: job.title,
        locale: job.locale,
        pageAvailable,
        sourceLocale: job.sourceLocale!,
        targetLocale: job.targetLocale!,
        // The source language's draft moved on since Start (or is gone).
        sourceChanged:
          sourceState.length !== 1 ||
          sourceState[0]!.draftGeneration !== job.draftGeneration,
        pageFields: translationPageFields(suggestion),
        sections: suggestion.blocks.map((block, index) => ({
          index,
          blockType: readBlock(block).type,
          purpose: "",
          fields: blockTextFields(currentBlocks([block], job.targetLocale!)[0], true),
        })),
      }
    }
    const rows = await unitsFor(ctx, jobId)
    const sections = rows
      .filter(
        (unit) => unit.state === "saved" && typeof unit.output === "object"
      )
      .sort((a, b) => a.index - b.index)
      .map((unit) => {
        const [output] = currentBlocks([unit.output as Extract<typeof unit.output, object>], job.locale)
        return {
          index: unit.index,
          blockType: unit.blockType ?? readBlock(output).type,
          purpose: unit.purpose ?? "",
          fields: blockTextFields(output),
          block: output,
          ...(unit.repair ? { repair: unit.repair } : {}),
        }
      })
    return {
      jobId,
      kind: "write" as const,
      pageId: job.pageId,
      title: job.title,
      locale: job.locale,
      pageAvailable,
      sections,
    }
  },
})
/**
 * The content and address the editor would load for this language: the working
 * draft while its generation is current, otherwise the verified snapshot base
 * (publishing removes the draft row). Same rule as `pages.getForEdit`.
 */
async function currentLocaleSource(
  ctx: Ctx,
  page: Doc<"pages">,
  state: Doc<"pageLocalePublicationStates">
): Promise<{ slug: string; content: Record<string, unknown> } | null> {
  const drafts = await ctx.db
    .query("pageLocaleDrafts")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", page._id).eq("locale", state.locale)
    )
    .take(2)
  if (drafts.length > 1) throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  const draft = drafts[0]
  if (draft && draft.generation === state.draftGeneration)
    return {
      slug: draft.slug,
      content: draft.content as unknown as Record<string, unknown>,
    }
  if (state.draftBaseSnapshotId) {
    const base = await readFrozenSnapshotProjection(
      ctx,
      state.draftBaseSnapshotId,
      page._id,
      state.locale
    )
    if (base && base.payload.page.pageType === page.pageType)
      return {
        slug: base.payload.localized.slug,
        content: base.payload.localized.content as unknown as Record<
          string,
          unknown
        >,
      }
  }
  return null
}
/**
 * B3: delete the brief and every temporary copy of a finished job (pinned
 * source, suggestion, brief, prompts, unit text and purpose). It clears the same
 * content fields as `expire`; the state and the bookkeeping fields stay.
 */
async function deleteJobCopies(ctx: MutationCtx, job: Job): Promise<void> {
  for (const unit of await unitsFor(ctx, job._id))
    await ctx.db.patch("aiJobUnits", unit._id, {
      input: undefined,
      output: undefined,
      purpose: undefined,
    })
  await ctx.db.patch("aiJobs", job._id, {
    brief: undefined,
    sourcePage: undefined,
    suggestion: undefined,
    systemPrompt: undefined,
    assistantInstructions: undefined,
    userPromptTemplate: undefined,
    brandVoice: undefined,
    siteFacts: undefined,
  })
}
/**
 * Accept a whole-page translation: build the target language's draft from the
 * suggestion and save it through the editor's own draft save (its stale and
 * block checks apply). The save runs before the copies are deleted, and any
 * refusal rolls the whole mutation back, so a refused job keeps its suggestion.
 * The target must be exactly as it was at Start. Never publishes.
 */
async function acceptTranslation(
  ctx: MutationCtx,
  job: Job,
  chosen: number[]
): Promise<{ pageId: Id<"pages">; saved: number; draftGeneration: number }> {
  // One Accept saves the whole page: the list must be empty, meaning all.
  if (chosen.length > 0) throw new ConvexError("AI_JOB_INPUT_INVALID")
  const suggestion = job.suggestion
  if (job.state !== "done" || !suggestion)
    throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
  const life = await lifecycleFor(ctx, job.pageId)
  const page = await ctx.db.get("pages", job.pageId)
  if (!life || !page) throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  const targetStates = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", job.pageId).eq("locale", job.locale)
    )
    .take(2)
  if (targetStates.length > 1)
    throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
  const targetGeneration = targetStates[0]?.draftGeneration ?? 0
  if (targetGeneration !== (job.targetDraftGeneration ?? 0))
    throw new ConvexError("AI_JOB_TARGET_CHANGED")
  // The draft pinned at Start with the translation applied. A job made before
  // it existed cannot be accepted (Dismiss still works): the missing baseline
  // is never rebuilt from the live source.
  const pinned = suggestion.draft && currentContent(suggestion.draft, job.targetLocale!)
  if (!pinned) throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
  const localized = structuredClone(pinned.localized) as Record<string, unknown>
  const target = targetStates[0]
    ? await currentLocaleSource(ctx, page, targetStates[0])
    : null
  // A title-first version owns its saved title and other authored fields.
  // Only empty values take the reviewed translation, and a removed picture is
  // the owner's choice; a newer generation still refuses above, and nothing is
  // written before the atomic save.
  for (const [key, def] of Object.entries(
    contentTypeDefs[page.pageType].localizedFields
  )) {
    const value = target?.content[key]
    if (!isPrimitiveValueEmpty(def, value) || isRemovedValue(def, value))
      localized[key] = structuredClone(value)
  }
  const translatedFields = perLanguageDraftFields(
    pinned as unknown as Record<string, unknown>
  )
  const targetFields = perLanguageDraftFields(target?.content)
  const finalTitle = localized.title as string
  const presentationCatalog = hasExplicitBlockPresentations([
    { [job.locale]: { blocks: "blocks" in pinned ? pinned.blocks : [] } },
  ])
    ? await readEffectiveBlockPresentationCatalog(ctx)
    : undefined
  // A translated section has its own id in the new language, which still says which section it is.
  const ids = blockIdsIn("blocks" in pinned ? pinned.blocks : [], job.locale)
  const blocks =
    "blocks" in pinned
      ? pinned.blocks.map((block, at) => ({
          ...(presentationCatalog
            ? copyBlockWithAvailablePresentation(
                structuredClone(block),
                presentationCatalog
              )
            : structuredClone(block)),
          id: ids[at]!,
        }))
      : undefined
  // Retained catalog choices are new assignments with fresh ids. Missing IDs
  // were removed only from the copies; malformed/archived choices still refuse.
  const saved = await ctx.runMutation(internal.cms.publication.saveJobDraft, {
    // The paid translation counts, not the source language of today.
    archivedBlocks: archivedBlockCounts({ [job.locale]: pinned }),
    pageId: job.pageId,
    expectedLifecycleGeneration: life.lifecycleGeneration,
    ...(presentationCatalog
      ? { expectedPresentationCatalogRevision: presentationCatalog.revision }
      : {}),
    localized: {
      locale: job.locale,
      // Keep a title-first version's own address. A new version gets one
      // from its final title, "generated" so a clash gets a free address.
      slug: target?.slug || slugify(finalTitle),
      addressIntent: target?.slug ? "typed" : "generated",
      draft: {
        pageType: pinned.pageType,
        localized,
        // Keep existing authored values; empty fields take the translation.
        ...translatedFields,
        ...targetFields,
        ...(translatedFields.seo || targetFields.seo
          ? { seo: { ...translatedFields.seo, ...targetFields.seo } }
          : {}),
        ...(blocks ? { blocks } : {}),
      } as never,
      expectedGeneration: targetGeneration,
    },
  })
  await deleteJobCopies(ctx, job)
  await ctx.db.patch("aiJobs", job._id, { reviewedAt: Date.now() })
  return {
    pageId: job.pageId,
    saved: blocks?.length ?? 0,
    draftGeneration: saved.draftGeneration ?? targetGeneration + 1,
  }
}
/**
 * Save the chosen sections below what the owner already has, through the
 * editor's own draft save (its stale checks and block rules apply). Never publishes.
 */
export const acceptPageJob = mutation({
  args: { jobId: v.id("aiJobs"), chosen: v.array(v.number()) },
  returns: v.object({
    pageId: v.id("pages"),
    saved: v.number(),
    // The target language's draft generation after the save; absent when
    // nothing was saved (already reviewed).
    draftGeneration: v.optional(v.number()),
  }),
  handler: async (
    ctx,
    { jobId, chosen }
  ): Promise<{
    pageId: Id<"pages">
    saved: number
    draftGeneration?: number
  }> => {
    const job = await ownedJobForReview(ctx, jobId)
    if (job.reviewedAt !== undefined) return { pageId: job.pageId, saved: 0 }
    if (expired(job)) {
      await expire(ctx, job)
      throw new ConvexError("AI_JOB_EXPIRED")
    }
    if (job.kind === "translation") return acceptTranslation(ctx, job, chosen)
    // Pre-contract write jobs cannot certify their stored output against the
    // current definition. Keep them dismissible without widening acceptance.
    if (job.state !== "done" || job.outputContract !== "page-creator")
      throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
    const saved = (await unitsFor(ctx, jobId)).filter(
      (unit) => unit.state === "saved" && typeof unit.output === "object"
    )
    const known = new Set(saved.map((unit) => unit.index))
    if (
      chosen.length < 1 ||
      new Set(chosen).size !== chosen.length ||
      chosen.some((index) => !known.has(index))
    )
      throw new ConvexError("AI_JOB_INPUT_INVALID")
    const chosenUnits = saved
      .filter((unit) => chosen.includes(unit.index))
      .sort((a, b) => a.index - b.index)
    const chosenBlocks = currentBlocks(chosenUnits.map((unit) => unit.output as StoredBlock), job.locale)
    // A module turned off after Start: its block is never saved.
    const availability = await readBlockModuleAvailability(ctx)
    if (chosenBlocks.some((block) =>
      !isBlockModuleAvailable(readBlockDefinition(assertBlockType(block.type)), availability)))
      throw new ConvexError("AI_JOB_BLOCK_MODULE_OFF")
    // Acceptance saves a working draft; only Publish requires complete content.
    const gaps = chosenUnits.flatMap((unit, blockIndex) => {
      const block = chosenBlocks[blockIndex]!
      const identity = { locale: job.locale, blockIndex, blockType: block.type, blockId: block.id }
      return [
        ...(unit.repair?.gaps ?? []).filter((gap) => gap.code === "list_overflow")
          .map((gap) => ({ ...identity, code: gap.code, path: gap.field, field: fieldPath(job.locale, block, gap.field) })),
      ]
    })
    if (gaps.length) throw new ConvexError({ code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps })
    const life = await lifecycleFor(ctx, job.pageId)
    const page = await ctx.db.get("pages", job.pageId)
    const stateRows = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", job.pageId).eq("locale", job.locale)
      )
      .take(2)
    if (!life || !page || stateRows.length !== 1)
      throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
    const source = await currentLocaleSource(ctx, page, stateRows[0]!)
    if (!source) throw new ConvexError("AI_JOB_SOURCE_UNAVAILABLE")
    const current = currentBlocks((source.content as { blocks?: StoredBlock[] }).blocks ?? [], job.locale)
    // AI-written sections carry no presentation choice (`assembleBlock` sets
    // none) and existing ones are not new assignments, so no catalog revision
    // is needed here.
    const result = await ctx.runMutation(internal.cms.publication.saveJobDraft, {
      // Written sections are new: none may be of an archived type.
      archivedBlocks: {},
      pageId: job.pageId,
      expectedLifecycleGeneration: life.lifecycleGeneration,
      localized: {
        locale: job.locale,
        slug: source.slug,
        // The editor sends "typed" for an address the owner did not touch.
        addressIntent: "typed",
        // The saved social text and card excerpt stay with the page.
        draft: draftInputOf(page.pageType, source.content, job.locale, {
          blocks: [...current, ...chosenBlocks],
        }) as never,
        expectedGeneration: stateRows[0]!.draftGeneration,
      },
    })
    // ADR-0015 B3: delete the copies after the save succeeded (a refused save
    // rolls the whole mutation back, so a refused job keeps its outputs).
    await deleteJobCopies(ctx, job)
    await ctx.db.patch("aiJobs", jobId, { reviewedAt: Date.now() })
    return {
      pageId: job.pageId,
      saved: chosenBlocks.length,
      ...(result.draftGeneration !== undefined
        ? { draftGeneration: result.draftGeneration }
        : {}),
    }
  },
})
/** The only place that decides whether a job-created page is untouched. */
async function jobPageIsUntouched(ctx: Ctx, job: Job): Promise<boolean> {
  if (
    job.kind !== "write" ||
    job.startLifecycleGeneration === undefined ||
    job.startSharedDraftGeneration === undefined
  )
    return false
  const life = await lifecycleFor(ctx, job.pageId)
  if (
    !life ||
    life.lifecycleState !== "active" ||
    life.lifecycleGeneration !== job.startLifecycleGeneration
  )
    return false
  const shared = await ctx.db
    .query("pageSharedDrafts")
    .withIndex("by_pageId", (q) => q.eq("pageId", job.pageId))
    .take(2)
  if (
    shared.length !== 1 ||
    shared[0]!.generation !== job.startSharedDraftGeneration
  )
    return false
  const states = await ctx.db
    .query("pageLocalePublicationStates")
    .withIndex("by_pageId", (q) => q.eq("pageId", job.pageId))
    .take(2)
  const state = states[0]
  return (
    states.length === 1 &&
    state!.locale === job.locale &&
    state!.draftGeneration === job.draftGeneration &&
    state!.publicGeneration === 0 &&
    !state!.hasCurrentSnapshot &&
    state!.currentSnapshotId === undefined
  )
}
/**
 * The one decision both the Dismiss preview and Dismiss itself read: the job
 * page is untouched, is not the home page, and Trash would not be refused for
 * a live menu link (or a published post naming an author page).
 */
async function jobPageTrashEligible(ctx: Ctx, job: Job): Promise<boolean> {
  if (!(await jobPageIsUntouched(ctx, job))) return false
  // Raw setting, as the Trash path reads it.
  const settings = await ctx.db.query("siteSettings").take(2)
  if (settings.length === 1 && settings[0]!.homePageId === job.pageId)
    return false
  try {
    await assertSnapshotPageDismissAllowed(ctx, job.pageId)
  } catch (error) {
    if (error instanceof ConvexError) return false
    throw error
  }
  return true
}
/** Clears a finished job. A Write job's page goes to Trash only if untouched. */
export const dismissPageJob = mutation({
  args: { jobId: v.id("aiJobs") },
  returns: v.object({ pageMovedToTrash: v.boolean() }),
  handler: async (ctx, { jobId }): Promise<{ pageMovedToTrash: boolean }> => {
    let job = await ownedJobNoTaskGate(ctx, jobId)
    if (job.reviewedAt !== undefined) return { pageMovedToTrash: false }
    if (expired(job)) {
      await expire(ctx, job)
      job = { ...job, state: "expired" }
    }
    if (active(job)) throw new ConvexError("AI_JOB_NOT_REVIEWABLE")
    let pageMovedToTrash = false
    if (await jobPageTrashEligible(ctx, job)) {
      const life = (await lifecycleFor(ctx, job.pageId))!
      try {
        await ctx.runMutation(api.cms.publication.softDeletePage, {
          pageId: job.pageId,
          expectedLifecycleGeneration: life.lifecycleGeneration,
        })
        pageMovedToTrash = true
      } catch (error) {
        // Any doubt keeps the page; the job is still cleared.
        if (!(error instanceof ConvexError)) throw error
      }
    }
    // B3: Dismiss deletes the suggestion and the unit copies of every job kind.
    if (job.state !== "expired") await deleteJobCopies(ctx, job)
    await ctx.db.patch("aiJobs", jobId, { reviewedAt: Date.now() })
    return { pageMovedToTrash }
  },
})
const unitProgressValidator = v.object({
  index: v.number(),
  kind: v.union(v.literal("write"), v.literal("translation")),
  blockType: v.optional(v.string()),
  purpose: v.optional(v.string()),
  segmentIndex: v.optional(v.number()),
  address: v.optional(v.string()),
  state: unitStateValidator,
  reused: v.boolean(),
  costMicros: v.number(),
})
export const pageJobProgress = query({
  args: {},
  returns: v.array(
    v.object({
      jobId: v.id("aiJobs"),
      kind: v.union(v.literal("write"), v.literal("translation")),
      title: v.string(),
      locale: v.string(),
      state: aiPageJobStateValidator,
      pageId: v.id("pages"),
      sourceLocale: v.optional(v.string()),
      targetLocale: v.optional(v.string()),
      estimateMicros: v.number(),
      costMicros: v.number(),
      createdAt: v.number(),
      expiresAt: v.number(),
      failedIndex: v.optional(v.number()),
      reusedCount: v.number(),
      canResume: v.boolean(),
      /**
       * Set when Resume refuses for a reason the owner fixes elsewhere: a
       * stopped, unexpired API job while the AI module is not ready (Resume's
       * first refusal, `CMS_MODULE_NOT_READY`). The card shows the fix.
       */
      resumeBlockedBy: v.optional(v.literal("ai_not_ready")),
      resumeEstimateMicros: v.number(),
      /** What Dismiss would do to the page now; the same test Dismiss uses. */
      dismissMovesPageToTrash: v.boolean(),
      /** Set when the job runs on the owner's local tool: which tool. */
      localTool: v.optional(v.object({ engine: v.union(v.literal("claude"), v.literal("codex")) })),
      /** Why a local job stopped, when the state alone would not say. */
      stopDetail: v.optional(localStopDetailValidator),
      month: monthValidator,
      units: v.array(unitProgressValidator),
    })
  ),
  handler: async (ctx) => {
    // Owner and AI module on; no API connection needed. Every unreviewed job
    // is listed, local or API, so a job waiting for review stays visible
    // while the AI key is gone; only `canResume` needs the module's readiness.
    // While the AI module is off the list is empty, not an error: Convex
    // re-runs open subscriptions in the same transition that turns AI off,
    // before the client learns it (as `aiSettings.status` returns null). The
    // owner check runs first, so only the owner ever gets the empty list.
    let owner: Awaited<ReturnType<typeof requireOwnerAndOptionalModule>>
    try {
      owner = await requireOwnerAndOptionalModule(ctx, "ai", {
        requireReady: false,
      })
    } catch (error) {
      if (
        error instanceof ConvexError &&
        error.data === "CMS_MODULE_DISABLED"
      )
        return []
      throw error
    }
    const ready =
      (await resolveOptionalModuleGuardState(ctx, "ai")).readiness === "ready"
    const jobs = await unreviewedJobs(ctx, owner.authId, PAGE_JOB_LIST_LIMIT)
    const result = []
    const localeChecks = new Map<string, Promise<unknown>>()
    for (const job of jobs) {
      // Owner and AI-module refusals already failed above. A translation job
      // whose Multilingual gate is not ready is hidden, not an error.
      if (!(await jobListed(ctx, job))) continue
      const units = expired(job) ? [] : await unitsFor(ctx, job._id)
      const month = await monthBlock(ctx, job)
      let resumeEstimateMicros = 0,
        canResume = false
      const stopped =
        !expired(job) && ["canceled", "failed", "capped"].includes(job.state)
      if (
        stopped &&
        !(await jobIsStillSettling(ctx, units))
      ) {
        try {
          // The list uses the same live-target decision as Resume.
          await assertPageJobEligible(ctx, job, localeChecks)
          if (!outstandingUnitsWritable(job, units))
            throw new ConvexError("AI_JOB_INPUT_INVALID")
          // A local job has no provider and no price. Whether this computer
          // may resume it is the caller's check (the local Next server).
          if (!job.localRoute) {
            // Resume's own gate (`ownedJob`): a ready AI module, then the
            // job's frozen provider.
            if (!ready) throw new ConvexError("CMS_MODULE_NOT_READY")
            await requireJobProvider(ctx, job)
            resumeEstimateMicros = await estimateUnits(
              ctx,
              { ...job, tuple: apiTupleOf(job) },
              units
            )
          }
          const others = await ctx.db
            .query("aiJobs")
            .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
              q.eq("authId", owner.authId).eq("state", "running")
            )
            .take(1)
          const canceling = await ctx.db
            .query("aiJobs")
            .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
              q.eq("authId", owner.authId).eq("state", "canceling")
            )
            .take(1)
          canResume =
            ![...others, ...canceling].some((other) => !expired(other)) &&
            (Boolean(job.localRoute) ||
              fits(await monthBlock(ctx), resumeEstimateMicros))
        } catch {
          /* Unpriced or unavailable work is not resumable. */
        }
      }
      result.push({
        jobId: job._id,
        kind: job.kind,
        title: job.title,
        locale: job.locale,
        state: expired(job) ? ("expired" as const) : job.state,
        pageId: job.pageId,
        ...(job.sourceLocale ? { sourceLocale: job.sourceLocale } : {}),
        ...(job.targetLocale ? { targetLocale: job.targetLocale } : {}),
        estimateMicros: job.estimateMicros,
        costMicros: job.costMicros,
        createdAt: job.createdAt,
        expiresAt: job.expiresAt,
        ...(units.some((unit) => unit.state === "failed")
          ? {
              failedIndex: units.find((unit) => unit.state === "failed")!.index,
            }
          : {}),
        reusedCount: units.filter((unit) => unit.reused).length,
        canResume,
        // Resume refuses a not-ready AI module first, for an API job only.
        ...(stopped && !job.localRoute && !ready
          ? { resumeBlockedBy: "ai_not_ready" as const }
          : {}),
        resumeEstimateMicros,
        // Follows Dismiss's own order: expired is allowed, then a running or
        // canceling job is refused, then the shared Trash decision.
        dismissMovesPageToTrash:
          expired(job) || !active(job)
            ? await jobPageTrashEligible(ctx, job)
            : false,
        month,
        ...(job.localRoute ? { localTool: { engine: job.localRoute.engine } } : {}),
        ...(job.stopDetail ? { stopDetail: job.stopDetail } : {}),
        units: units.map((unit) => ({
          index: unit.index,
          kind: unit.kind,
          ...(unit.blockType ? { blockType: unit.blockType } : {}),
          ...(unit.purpose ? { purpose: unit.purpose } : {}),
          ...(unit.kind === "translation"
            ? { segmentIndex: unit.index, address: unit.address }
            : {}),
          state: unit.state,
          reused: unit.reused,
          costMicros: unit.costMicros,
        })),
      })
    }
    return result
  },
})

/** B5: erase active roots first; every late claim/save fences by their absence. */
export async function erasePageJobsForUser(
  ctx: MutationCtx,
  authId: string
): Promise<boolean> {
  const running = await ctx.db
    .query("aiJobs")
    .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
      q.eq("authId", authId).eq("state", "running")
    )
    .take(2)
  const canceling = await ctx.db
    .query("aiJobs")
    .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
      q.eq("authId", authId).eq("state", "canceling")
    )
    .take(2)
  const batch = await ctx.db
    .query("aiJobs")
    .withIndex("by_authId_and_reviewedAt", (q) => q.eq("authId", authId))
    .take(5)
  const jobs = new Map(
    [...running, ...canceling, ...batch].map((job) => [job._id, job])
  )
  for (const job of jobs.values()) {
    const units = await unitsFor(ctx, job._id)
    await cancelLeaseCheck(ctx, job)
    for (const unit of units) {
      if (unit.workId) await pageJobPool.cancel(ctx, unit.workId as WorkId)
      for (const attemptKey of unit.attemptKeys)
        await settleAttempt(ctx, { attemptKey, outcome: "failed" })
    }
    const reservations = await ctx.db
      .query("aiSpendingJobReservations")
      .withIndex("by_jobId", (q) => q.eq("jobId", job._id))
      .take(200)
    for (const reservation of reservations) {
      await releasePageJobReservation(ctx, reservation.reservationKey)
      await ctx.db.delete("aiSpendingJobReservations", reservation._id)
    }
    for (const unit of units) await ctx.db.delete("aiJobUnits", unit._id)
    await ctx.db.delete("aiJobs", job._id)
  }
  // Old Resume reservations can outnumber one batch. Drain identifying
  // remnants even after their job root has already been removed.
  const remaining = await ctx.db
    .query("aiSpendingJobReservations")
    .withIndex("by_authId", (q) => q.eq("authId", authId))
    .take(200)
  for (const reservation of remaining) {
    await releasePageJobReservation(ctx, reservation.reservationKey)
    await ctx.db.delete("aiSpendingJobReservations", reservation._id)
  }
  return batch.length === 5 || remaining.length === 200
}
