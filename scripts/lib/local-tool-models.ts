// The models Settings › AI offers for the local tools (AI-MODELS-1c), on the
// owner's computer only. Codex lists its own through `model/list`, on the
// same app-server transport the run check uses. Claude Code lists its own,
// with the account's plan, in the Agent SDK's initialize handshake
// (`claude-cli-discovery.ts`); no prompt is sent.
//
// Lists: one in-process entry per tool and server process, with a success-only
// one-hour cooldown for explicit model checks,
// mirrored to `.formulacms/local/local-tool-models.json` (gitignored, machine-local
// like `.formulacms/local/dev-ai.json`). Loads that run at the same time share one
// read. A failed read keeps the last list; with none, legacy runtime consumers
// retain the committed lists. Settings only offers genuinely discovered rows.
// Connection and model check facts share this mirror; legacy fetchedAt alone
// certifies neither discovery nor a successful check. The list is never stored
// in Convex (ADR-0057). Every read first
// adopts the lists last published to the mirror, so the page render, Save and
// a run agree on what is offered; the run's own checks stay the final gate.
// A retained list loses admission once the installed tool changes (its executable's
// real path, size or modification time, `local-tool-identity.ts`).
//
// Fable rule (owner, 2026-11-15): the menu and Save offer a Fable model only
// when the plan read with the list is Max or Ultra and was read within the
// last hour, or when Claude Code uses an API key (API rates; no plan
// applies). A stale, unknown or changed-sign-in plan greys it. This plan is
// for display only: a run never reads it. A Fable run checks the installed
// Claude Code again, every time, before staging or the generation process
// (`checkClaudeFablePlan`, ADR-0057).
//
// Revisions. The mirror keeps one revision per tool. A tool read captures
// its tool's revision before it starts and publishes only if that revision is
// still current, then advances it; so an older read never overwrites a newer
// one, and a read that started before a sign-in change never restores a plan.
// An observed Claude sign-in change (raw `loggedIn`/`authMethod`, see
// `ClaudeSignIn`) advances the Claude revision and drops the plan, with or
// without a cached plan. A passive status probe with no answer (a timeout)
// is not a sign-in change and records nothing. Each write rereads the mirror and replaces only its
// own tool's part. Writers: every loader (the page render, the server
// actions, a run) lives in the one local Next.js server process, so each
// read-merge-write step is synchronous (sync fs calls, no `await`) and needs
// no file lock; nothing is held across a tool read. Another process writing
// the same mirror at the same moment is not covered.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { localStateDirectory } from "@/lib/local-state/directory"
import {
  CLAUDE_PLAN_NAMES,
  claudePlanName,
  claudePlanState,
  readClaudeCodeHandshake,
  type ClaudeCodeHandshake,
  type ClaudePlanName,
  type ClaudePlanState,
} from "./claude-cli-discovery"
import { withCodexModelListTransport } from "./codex-app-server"
import { readCodexCliCatalog } from "./codex-cli-catalog"
import { localToolIdentity } from "./local-tool-identity"
import {
  builtInLocalToolModels,
  type LocalToolMenuModel,
  type LocalToolModels,
  type LocalToolCheckSnapshot,
} from "./dev-ai-selection"
import type { ClaudeSignIn, LocalToolStatus } from "./dev-ai-connections"
import { claudeModelName, readableCodexName, VERSIONED_CLAUDE_ID } from "../../lib/local-model-names"
import {
  claudeRuntimeEfforts,
  CODEX_CLI_MODEL_NAMES,
  isClaudeFableModel,
  isOfferedCodexCliModel,
  isSafeLocalToolModelId,
  isSelectableSubscriptionCliEffort,
  SUBSCRIPTION_CLI_SELECTABLE_EFFORTS,
  type ClaudeOfferedModels,
  type ObservedCodexCatalog,
} from "./subscription-cli-capabilities"

export const LOCAL_TOOL_MODELS_RELATIVE_PATH = ".formulacms/local/local-tool-models.json"
const LOCAL_TOOL_MODELS_FILE = "local-tool-models.json"
const CACHE_TTL_MS = 60 * 60_000
const CODEX_LIST_DEADLINE_MS = 10_000

/**
 * The Codex menu rows from an installed catalog: hidden, never-offered and
 * retired models are dropped, as is a model with no effort within the
 * ceiling. `model/list` gives no release date, so the menu keeps the tool's
 * own order (owner, 2026-11-26: newest first, by the provider's own order
 * when it gives no date). An upgrade is kept only when it points at a listed row.
 */
export function codexMenuModels(
  catalog: ObservedCodexCatalog
): LocalToolMenuModel[] {
  const offered = catalog.data.filter(
    (item) =>
      item.hidden !== true &&
      isOfferedCodexCliModel(item.model) &&
      item.supportedReasoningEfforts.length > 0
  )
  const ids = new Set(offered.map((item) => item.model))
  return offered
    .map((item) => {
      const efforts = item.supportedReasoningEfforts.map((e) => e.reasoningEffort)
      const { defaultReasoningEffort: defaultEffort, upgrade } = item
      return {
        model: item.model,
        name: CODEX_CLI_MODEL_NAMES[item.model] ?? (item.displayName ? readableCodexName(item.displayName) : item.model),
        efforts,
        effortsDeclared: true,
        ...(defaultEffort && efforts.includes(defaultEffort) ? { defaultEffort } : {}),
        ...(upgrade && upgrade !== item.model && ids.has(upgrade) ? { upgrade } : {}),
      }
    })
}

// ─── Claude Code ────────────────────────────────────────────────────────────

const CLAUDE_FAMILIES = ["haiku", "sonnet", "opus", "fable"] as const

/** Fill missing metadata on the server; explicit restrictions never expand. */
function claudeRow(model: string, levels: unknown): LocalToolMenuModel {
  const effortsDeclared = Array.isArray(levels) && levels.length > 0
  const efforts = effortsDeclared
    ? SUBSCRIPTION_CLI_SELECTABLE_EFFORTS.filter((effort) => levels.includes(effort))
    : claudeRuntimeEfforts(model)
  return { model, name: claudeModelName(model), efforts: efforts as LocalToolMenuModel["efforts"], effortsDeclared }
}

/**
 * The Claude Code menu from the handshake's model rows (owner, 2026-11-15:
 * "all rows"): every versioned model the installed Claude Code lists, from
 * the family aliases' `resolvedModel` and the versioned rows, once each, in
 * Claude Code's own order (no release date is given). `default`, `opusplan`, `[1m]` variants and
 * unversioned rows are skipped. With no versioned row at all (an older Claude
 * Code), the committed list is the menu.
 */
export function claudeMenuModels(rows: readonly unknown[]): LocalToolMenuModel[] {
  const listed = listedClaudeModels(rows)
  return listed.length > 0 ? listed : builtInLocalToolModels().claude.models.map(unmarked)
}

/**
 * A Claude run's own fresh read (2026-11-16): the models the
 * installed Claude Code lists right now, from the handshake's rows. It is
 * `observed` only when the tool listed at least one versioned model; with
 * none (an older Claude Code), it is the committed list and not `observed`,
 * so a run uses only a list the tool itself gave.
 * Unlike the menu, it keeps a listed model whose efforts are all above the
 * ceiling (with no efforts): the tool has it, so it is not absent, and the
 * run refuses its effort with the generic error.
 */
export function claudeOfferedFromHandshake(rows: readonly unknown[]): ClaudeOfferedModels {
  const listed = listedClaudeModels(rows, { keepWithoutEfforts: true })
  const models = listed.length > 0 ? listed : builtInLocalToolModels().claude.models
  return {
    observed: listed.length > 0,
    models: models.map(({ model, efforts }) => ({ model, efforts })),
  }
}

/** Every versioned model the rows list, once each, in Claude Code's own
 * order (its model rows carry no release date: newest of each family first,
 * through the family aliases, then the older versions); may be
 * empty. A row with no effort within the ceiling is dropped unless
 * `keepWithoutEfforts` (membership only). */
function listedClaudeModels(
  rows: readonly unknown[],
  options: { readonly keepWithoutEfforts?: boolean } = {}
): LocalToolMenuModel[] {
  const models = new Map<string, LocalToolMenuModel>()
  for (const item of rows) {
    if (typeof item !== "object" || item === null) continue
    const row = item as Record<string, unknown>
    const model = (CLAUDE_FAMILIES as readonly unknown[]).includes(row.value)
      ? row.resolvedModel
      : row.value
    if (typeof model !== "string" || !VERSIONED_CLAUDE_ID.test(model) || models.has(model)) continue
    const menuRow = claudeRow(model, row.supportedEffortLevels)
    if (menuRow.efforts.length > 0 || options.keepWithoutEfforts) models.set(model, menuRow)
  }
  return [...models.values()]
}

/**
 * The Claude sign-in control record, kept apart from the model rows: its
 * revision, the last sign-in Settings saw, and the plan read under that
 * revision. Only the plan state, its time and the raw non-identifying
 * sign-in are stored, never the email or the organization.
 */
export interface ClaudeAuthRecord {
  readonly revision: number
  readonly signIn?: ClaudeSignIn
  readonly plan?: {
    readonly state: ClaudePlanState
    /** The plan's name for display (Settings › AI), when it is one of
     * `CLAUDE_PLAN_NAMES`; never the raw string. */
    readonly name?: ClaudePlanName
    /** When it was read (ms); kept through failed reads. */
    readonly fetchedAt: number
    /** The revision it was read under, plus one. */
    readonly revision: number
  }
}

/** The Fable rule on the control record: a plan of the current revision,
 * read within `ttlMs`, that is Max or Ultra, or was read while Claude Code
 * used an API key. A future or invalid timestamp counts as unknown. */
export function isClaudeFableAllowed(
  auth: ClaudeAuthRecord | undefined,
  now: number,
  ttlMs: number = CACHE_TTL_MS
): boolean {
  const plan = currentPlan(auth, now, ttlMs)
  return plan !== undefined && (auth!.signIn!.status === "api-key" || plan.state === "eligible")
}

/** The plan read under the current revision and sign-in within `ttlMs`;
 * else undefined (stale, unknown, or read before a sign-in change). */
function currentPlan(auth: ClaudeAuthRecord | undefined, now: number, ttlMs: number) {
  const plan = auth?.plan
  if (!plan || !auth.signIn || plan.revision !== auth.revision || !Number.isFinite(plan.fetchedAt))
    return undefined
  const age = now - plan.fetchedAt
  return age < 0 || age >= ttlMs ? undefined : plan
}

const sameSignIn = (a: ClaudeSignIn | undefined, b: ClaudeSignIn) =>
  a !== undefined &&
  a.status === b.status &&
  a.loggedIn === b.loggedIn &&
  a.authMethod === b.authMethod &&
  a.envKey === b.envKey

/** A menu row without the Fable mark; the optional parts only when set. */
function unmarked(row: LocalToolMenuModel): LocalToolMenuModel {
  const { model, name, efforts, effortsDeclared, defaultEffort, upgrade } = row
  return {
    model,
    name,
    efforts,
    effortsDeclared,
    ...(defaultEffort ? { defaultEffort } : {}),
    ...(upgrade ? { upgrade } : {}),
  }
}

/** Marks every Fable row the rule does not allow; the others are unmarked. */
function withFableRule(
  rows: readonly LocalToolMenuModel[],
  allowed: boolean
): LocalToolMenuModel[] {
  return rows.map((row) =>
    isClaudeFableModel(row.model) && !allowed
      ? { ...unmarked(row), unavailable: "needsMaxOrUltra" as const }
      : unmarked(row)
  )
}

// ─── Cache and mirror ───────────────────────────────────────────────────────

interface CachedList {
  readonly models: readonly LocalToolMenuModel[]
  readonly fetchedAt: number
  /** Set only by strict discovery, never inferred from legacy timestamps. */
  readonly genuine?: boolean
  /** The installed tool's identity when this list's read started. */
  readonly tool?: string
}

interface ToolChecks {
  /** Attempted initialization for the currently observed sign-in/executable. */
  readonly initialListAttempted?: boolean
  /** Retained history is eligible only for the identity that accepted it. */
  readonly listCurrent?: boolean
  readonly everConnected?: boolean
  readonly connection?: LocalToolCheckSnapshot["connection"]
  readonly modelCheck?: LocalToolCheckSnapshot["modelCheck"]
  readonly identity?: string
  readonly recheck?: boolean
  readonly status?: LocalToolStatus
}

interface Cache {
  readonly checks?: Partial<Record<LocalModelTool, ToolChecks>>
  readonly codex?: CachedList
  readonly codexRevision: number
  readonly claude?: CachedList
  readonly claudeAuth: ClaudeAuthRecord
}

const EMPTY_CACHE: Cache = { codexRevision: 0, claudeAuth: { revision: 0 } }

const isEffortList = (value: unknown): value is LocalToolMenuModel["efforts"] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((e) => typeof e === "string" && isSelectableSubscriptionCliEffort(e))

const isRevision = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0

/** A mirror row that is still well formed and still offered; else dropped. */
function codexMirrorRow(value: unknown): LocalToolMenuModel | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const row = value as Record<string, unknown>
  if (
    typeof row.model !== "string" ||
    !isOfferedCodexCliModel(row.model) ||
    typeof row.name !== "string" ||
    !isEffortList(row.efforts)
  )
    return undefined
  const { defaultEffort, upgrade } = row
  const valid = row.efforts
  return {
    model: row.model,
    name: CODEX_CLI_MODEL_NAMES[row.model] ?? readableCodexName(row.name),
    efforts: valid,
    effortsDeclared: true,
    ...(valid.some((effort) => effort === defaultEffort)
      ? { defaultEffort: defaultEffort as (typeof valid)[number] }
      : {}),
    ...(typeof upgrade === "string" && isOfferedCodexCliModel(upgrade) ? { upgrade } : {}),
  }
}

function claudeMirrorRow(value: unknown): LocalToolMenuModel | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const row = value as Record<string, unknown>
  if (
    typeof row.model !== "string" ||
    !VERSIONED_CLAUDE_ID.test(row.model) ||
    !isSafeLocalToolModelId(row.model) ||
    typeof row.name !== "string" ||
    !Array.isArray(row.efforts) ||
    !row.efforts.every((effort) => isSelectableSubscriptionCliEffort(effort))
  )
    return undefined
  // The old menu writer stored [] only for absent/empty metadata; it dropped
  // nonempty declarations filtered to zero. Normalize those legacy rows here.
  const effortsDeclared = typeof row.effortsDeclared === "boolean" ? row.effortsDeclared : row.efforts.length > 0
  const efforts = effortsDeclared ? row.efforts : claudeRuntimeEfforts(row.model)
  return { model: row.model, name: row.name, efforts: efforts as LocalToolMenuModel["efforts"], effortsDeclared }
}

function mirrorList(
  fetchedAt: unknown,
  rows: unknown,
  parseRow: (value: unknown) => LocalToolMenuModel | undefined,
  tool: unknown,
  genuine?: unknown
): CachedList | undefined {
  if (typeof fetchedAt !== "number" || !Array.isArray(rows)) return undefined
  const models = rows.map(parseRow).filter((row) => row !== undefined)
  if (models.length === 0) return undefined
  // An older mirror has no identity: the list then keeps until it expires.
  return { models, fetchedAt, ...(typeof tool === "string" && tool !== "" ? { tool } : {}), ...(genuine === true ? { genuine: true } : {}) }
}

// Every value of the union, no more: a new one fails the typecheck.
const PLAN_STATES: readonly unknown[] = Object.keys({
  eligible: true,
  insufficient: true,
  unknown: true,
} satisfies Record<ClaudePlanState, true>)
const STATUSES: readonly unknown[] = Object.keys({
  plan: true,
  "api-key": true,
  unknown: true,
  "signed-out": true,
  "not-installed": true,
} satisfies Record<LocalToolStatus, true>)

function mirrorSignIn(value: unknown): ClaudeSignIn | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const signIn = value as Record<string, unknown>
  return STATUSES.includes(signIn.status) &&
    (signIn.loggedIn === null || typeof signIn.loggedIn === "boolean") &&
    (signIn.authMethod === null ||
      (typeof signIn.authMethod === "string" && /^[a-z0-9._]{1,32}$/u.test(signIn.authMethod))) &&
    typeof signIn.envKey === "boolean"
    ? {
        status: signIn.status as LocalToolStatus,
        loggedIn: signIn.loggedIn as boolean | null,
        authMethod: signIn.authMethod as string | null,
        envKey: signIn.envKey,
      }
    : undefined
}

/** An invalid part counts as absent; an old record without revisions as
 * revision 0 with no plan (unknown). */
function mirrorAuth(value: unknown): ClaudeAuthRecord {
  if (typeof value !== "object" || value === null) return { revision: 0 }
  const auth = value as Record<string, unknown>
  const revision = isRevision(auth.revision) ? auth.revision : 0
  const signIn = mirrorSignIn(auth.signIn)
  const plan = auth.plan as Record<string, unknown> | null | undefined
  const validPlan =
    typeof plan === "object" &&
    plan !== null &&
    PLAN_STATES.includes(plan.state) &&
    typeof plan.fetchedAt === "number" &&
    isRevision(plan.revision)
  const name = validPlan && (CLAUDE_PLAN_NAMES as readonly unknown[]).includes(plan.name)
    ? (plan.name as ClaudePlanName)
    : undefined
  return {
    revision,
    ...(signIn ? { signIn } : {}),
    ...(validPlan
      ? {
          plan: {
            state: plan.state as ClaudePlanState,
            ...(name ? { name } : {}),
            fetchedAt: plan.fetchedAt as number,
            revision: plan.revision as number,
          },
        }
      : {}),
  }
}

/** The mirror's text, or undefined when it cannot be read. */
function readMirrorText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

const timestamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0

function mirrorChecks(value: unknown): ToolChecks | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  const connection = record.connection as Record<string, unknown> | undefined
  const check = record.modelCheck as Record<string, unknown> | undefined
  return {
    ...(typeof record.initialListAttempted === "boolean" ? { initialListAttempted: record.initialListAttempted } : {}),
    ...(typeof record.listCurrent === "boolean" ? { listCurrent: record.listCurrent } : {}),
    ...(record.everConnected === true ? { everConnected: true } : {}),
    ...(record.recheck === true ? { recheck: true } : {}),
    ...(connection && ["plan", "api-key", "check-failed", "signed-out", "not-installed"].includes(String(connection.status)) && timestamp(connection.checkedAt) && typeof connection.everConnected === "boolean"
      ? { connection: { status: connection.status, checkedAt: connection.checkedAt, everConnected: connection.everConnected } as NonNullable<ToolChecks["connection"]> } : {}),
    ...(check && ["found", "upToDate", "failed"].includes(String(check.result)) && timestamp(check.attemptedAt)
      ? { modelCheck: { result: check.result, attemptedAt: check.attemptedAt, ...(timestamp(check.lastSuccessAt) ? { lastSuccessAt: check.lastSuccessAt } : {}) } as NonNullable<ToolChecks["modelCheck"]> } : {}),
    ...(typeof record.identity === "string" ? { identity: record.identity } : {}),
    ...(STATUSES.includes(record.status) ? { status: record.status as LocalToolStatus } : {}),
  }
}

function parseMirror(text: string): Cache | undefined {
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    if (value?.version !== 1) return undefined
    const claude = value.claude as Record<string, unknown> | undefined
    return {
      codex: mirrorList(value.fetchedAt, value.codex, codexMirrorRow, value.codexTool, value.codexGenuine),
      codexRevision: isRevision(value.codexRevision) ? value.codexRevision : 0,
      claude: mirrorList(claude?.fetchedAt, claude?.models, claudeMirrorRow, claude?.tool, claude?.genuine),
      claudeAuth: mirrorAuth(value.claudeAuth),
      checks: { claude: mirrorChecks((value.checks as Record<string, unknown> | undefined)?.claude), codex: mirrorChecks((value.checks as Record<string, unknown> | undefined)?.codex) },
    }
  } catch {
    return undefined // Malformed: as if absent.
  }
}

let writeSequence = 0

/** Publishes the cache; returns the text written, or undefined if it failed. */
function writeMirror(path: string, cache: Cache): string | undefined {
  try {
    const { codex, codexRevision, claude, claudeAuth, checks } = cache
    const body = {
      version: 1,
      ...(codex
        ? { fetchedAt: codex.fetchedAt, codex: codex.models, ...(codex.genuine ? { codexGenuine: true } : {}), ...(codex.tool ? { codexTool: codex.tool } : {}) }
        : {}),
      codexRevision,
      ...(claude ? { claude } : {}),
      claudeAuth,
      checks,
    }
    const text = `${JSON.stringify(body, null, 2)}\n`
    // Settings observes the same status on every render. Preserve the file
    // (including its mtime) unless a model, identity or check fact changed.
    if (readMirrorText(path) === text) return text
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.${writeSequence++}.tmp`
    writeFileSync(tmp, text, "utf8")
    renameSync(tmp, path)
    return text
  } catch {
    // The mirror only saves a later read; the in-process cache still works.
    return undefined
  }
}

export interface LocalToolModelsLoaderOptions {
  /** Reads the installed Codex catalog (starts `codex app-server`). */
  readonly readCodex: () => Promise<ObservedCodexCatalog>
  /** Reads the installed Claude Code's list and plan (starts `claude`);
   * without it the committed Claude list applies. */
  readonly readClaude?: () => Promise<ClaudeCodeHandshake>
  readonly now?: () => number
  /** The project root; read at each call, never at module load. */
  readonly root?: () => string
  readonly ttlMs?: number
  /** The installed tool's identity, or undefined when it cannot be read;
   * defaults to `localToolIdentity`. Read by `load` only, never by a peek. */
  readonly identity?: (tool: "claude" | "codex") => string | undefined
}

export interface LocalToolModelsLoader {
  /** Observe facts and adopt the mirror; never discover during a normal load. */
  load(status: LocalToolLoadStatus): Promise<LocalToolModels>
  /** Observe current sign-in/identity without discovering models on page render. */
  load(status: LocalToolLoadStatus, options: { readonly observe: true }): Promise<LocalToolModels>
  /** Connection initializes once per identity; model checks have an hourly success cooldown. */
  load(status: LocalToolLoadStatus, options: { readonly force: LocalModelTool; readonly connection?: boolean }): Promise<LocalToolModelReadResult>
  /** The cached or committed lists; never starts a tool. */
  peek(): LocalToolModels
  /** The models a Claude run may name (membership only: no plan and no
   * greyed mark), from the cache; never starts a tool. */
  peekClaude(): ClaudeOfferedModels
}

export type LocalModelTool = "claude" | "codex"
export interface LocalToolLoadStatus {
  readonly claude?: ClaudeSignIn
  readonly codex?: LocalToolStatus
}
export type LocalToolModelReadResult = {
  readonly outcome: "success" | "failed" | "unavailable"
  readonly models: readonly LocalToolMenuModel[]
  readonly snapshot: LocalToolModels[LocalModelTool]
}

/** A tool read in progress, with the revision it started under. */
interface Inflight {
  readonly revision: number
  done: Promise<unknown>
}

/** One tool's read in progress, if any. */
interface ReadSlot {
  inflight?: Inflight
}

/** Loads at the same time share one read; a read an older revision started
 * is left to finish and publish nothing. Only the read in the slot clears it. */
function shareRead(
  slot: ReadSlot,
  revision: number,
  read: (revision: number) => Promise<void>
): Promise<unknown> {
  let inflight = slot.inflight
  if (inflight?.revision !== revision) {
    const started: Inflight = { revision, done: read(revision) }
    started.done = started.done.finally(() => {
      if (slot.inflight === started) slot.inflight = undefined
    })
    slot.inflight = inflight = started
  }
  return inflight.done
}

// The same states in which Settings lets the owner choose the tool.
const usable = (status: LocalToolStatus | undefined) =>
  status === "plan" || status === "api-key"

const OBSERVATION_CLOCK = Symbol.for("formulacms.localToolObservationClock")

/** Shared by loader instances and server bundles, including development reloads. */
function observeAt(at: number): number {
  const scope = globalThis as typeof globalThis & { [OBSERVATION_CLOCK]?: number }
  return (scope[OBSERVATION_CLOCK] = Math.max(at, (scope[OBSERVATION_CLOCK] ?? 0) + 1))
}

export function createLocalToolModelsLoader(
  options: LocalToolModelsLoaderOptions
): LocalToolModelsLoader {
  const now = options.now ?? Date.now
  const root = options.root ?? (() => process.cwd())
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const identity = options.identity ?? localToolIdentity
  const mirrorPath = () =>
    join(localStateDirectory(root()), LOCAL_TOOL_MODELS_FILE)
  let memory: Cache = EMPTY_CACHE
  // The mirror text `memory` reflects: another loader (the page render, a
  // server action) may publish at any time.
  let seen: string | undefined
  const codexRead: ReadSlot = {}
  const claudeRead: ReadSlot = {}

  /** The state last published to the mirror, else the last good one in
   * memory (a missing, malformed or unwritable mirror). Synchronous. */
  const reconcile = (): Cache => {
    const text = readMirrorText(mirrorPath())
    if (text === undefined || text === seen) return memory
    seen = text
    const published = parseMirror(text)
    if (published)
      memory = {
        ...published,
        codex: published.codex ?? memory.codex,
        claude: published.claude ?? memory.claude,
      }
    return memory
  }
  /** One read-merge-write step against the current shared state. It must
   * stay synchronous (see the header): `change` gets the current state and
   * returns the next one, or undefined to leave it as it is. */
  const transact = (change: (current: Cache) => Cache | undefined) => {
    const next = change(reconcile())
    if (!next) return false
    memory = next
    // A failed write leaves the mirror as it was: memory supersedes it.
    seen = writeMirror(mirrorPath(), memory) ?? readMirrorText(mirrorPath())
    return true
  }
  const output = (cache: Cache): LocalToolModels => {
    const builtIn = builtInLocalToolModels()
    const { codex, claude } = cache
    const at = now()
    const allowed = isClaudeFableAllowed(cache.claudeAuth, at, ttlMs)
    // The same current plan the Fable rule reads, so the name never disagrees with it.
    const plan = currentPlan(cache.claudeAuth, at, ttlMs)?.name
    const checks = (tool: LocalModelTool): LocalToolCheckSnapshot => {
      const stored = cache.checks?.[tool]
      const list = cache[tool]
      const check = stored?.modelCheck
      return {
        revision: tool === "claude" ? cache.claudeAuth.revision : cache.codexRevision,
        observedAt: observeAt(at),
        ...(stored?.connection ? { connection: stored.connection } : {}),
        ...(stored?.status ? { observed: { status: stored.status, recheck: stored.recheck === true } } : {}),
        ...(check ? { modelCheck: { ...check, ...(stored?.listCurrent !== false && check.result !== "failed" && check.lastSuccessAt !== undefined ? { nextRefreshAt: check.lastSuccessAt + ttlMs } : {}) } } : {}),
        genuine: list?.genuine === true,
        listCurrent: stored?.listCurrent ?? (stored?.recheck !== true && list?.genuine === true && stored?.modelCheck !== undefined),
        everConnected: Boolean(stored?.everConnected || stored?.connection?.everConnected),
        ...(list?.genuine ? { lastSuccessAt: list.fetchedAt } : {}),
        running: (tool === "claude" ? claudeRead : codexRead).inflight?.revision === (tool === "claude" ? cache.claudeAuth.revision : cache.codexRevision),
      }
    }
    return {
      claude: {
        checks: checks("claude"),
        ...(claude
          ? { source: "installed" as const, models: withFableRule(claude.models, allowed) }
          : { ...builtIn.claude, models: withFableRule(builtIn.claude.models, allowed) }),
        ...(plan ? { plan } : {}),
      },
      codex: { ...(codex ? { models: codex.models, source: "installed" as const } : builtIn.codex), checks: checks("codex") },
    }
  }
  const revisionOf = (cache: Cache, tool: LocalModelTool) =>
    tool === "claude" ? cache.claudeAuth.revision : cache.codexRevision
  const withRevision = (cache: Cache, tool: LocalModelTool, revision: number): Cache =>
    tool === "claude" ? { ...cache, claudeAuth: { ...cache.claudeAuth, revision } } : { ...cache, codexRevision: revision }

  // Observe revocation and executable changes before admission, fencing both
  // successful and failed older completions. Retain genuinely discovered rows.
  const observe = (tool: LocalModelTool, status: LocalToolLoadStatus, connection = false, passive = false) => {
    const signIn = tool === "claude" ? status.claude : undefined
    const state = tool === "claude" ? signIn?.status : status.codex
    if (state === undefined) return
    // A passive status probe with no answer (timed out or failed; for Claude,
    // no parsed sign-in) says nothing: keep the stored facts, so a page render
    // never invalidates or fails a provider. Codex "unknown" carries no raw
    // detail, so here it always counts as no answer. Explicit checks record it.
    if (passive && state === "unknown" && (tool === "codex" || signIn!.loggedIn === null)) return
    const executable = identity(tool)
    transact((current) => {
      const prior = current.checks?.[tool]
      const changed = (tool === "claude" && !sameSignIn(current.claudeAuth.signIn, signIn!)) ||
        (prior?.status !== undefined && prior.status !== state) ||
        (executable !== undefined && (prior?.identity ?? current[tool]?.tool) !== undefined && executable !== (prior?.identity ?? current[tool]?.tool))
      let next = changed ? withRevision(current, tool, revisionOf(current, tool) + 1) : current
      if (tool === "claude" && changed) next = { ...next, claudeAuth: { revision: next.claudeAuth.revision, signIn } }
      const record: ToolChecks = {
        ...prior,
        everConnected: Boolean(prior?.everConnected || prior?.connection?.everConnected || (connection && (state === "plan" || state === "api-key"))),
        // Invalidate admission, retaining the explicit check clock and discovery history.
        ...(changed ? { recheck: true, listCurrent: false, initialListAttempted: false } : {}),
        ...(connection ? { recheck: false } : {}),
        ...(executable ? { identity: executable } : {}),
        status: state,
        ...(connection ? { connection: { status: state === "unknown" ? "check-failed" : state, checkedAt: now(), everConnected: Boolean(prior?.everConnected || prior?.connection?.everConnected || state === "plan" || state === "api-key") } } : {}),
      }
      return { ...next, checks: { ...next.checks, [tool]: record } }
    })
  }
  const fresh = (cache: Cache, tool: LocalModelTool) => {
    const check = cache.checks?.[tool]?.modelCheck
    return cache.checks?.[tool]?.listCurrent !== false && check !== undefined && check.result !== "failed" && cache[tool]?.genuine === true &&
      check.lastSuccessAt !== undefined && now() >= check.lastSuccessAt && now() - check.lastSuccessAt < ttlMs
  }
  const refresh = async (tool: LocalModelTool, revision: number, executable: string | undefined) => {
    transact((current) => revisionOf(current, tool) !== revision ? undefined : {
      ...current, checks: { ...current.checks, [tool]: { ...current.checks?.[tool], initialListAttempted: true } },
    })
    try {
      const handshake = tool === "claude" ? await options.readClaude!() : undefined
      const models = handshake ? listedClaudeModels(handshake.models) : codexMenuModels(await options.readCodex())
      if (models.length === 0) throw new Error("The installed tool listed no model to offer.")
      const published = transact((current) => {
        if (revisionOf(current, tool) !== revision) return undefined
        // Detect an upgrade even when no other request observed it meanwhile.
        const installedNow = identity(tool)
        if (executable !== undefined && installedNow !== undefined && executable !== installedNow) return undefined
        const at = now()
        const previous = current[tool]
        const ids = new Set(previous?.genuine ? previous.models.map((row) => row.model) : [])
        let next = withRevision(current, tool, revision + 1)
        if (handshake) {
          const name = claudePlanName(handshake.subscriptionType)
          next = { ...next, claudeAuth: { ...next.claudeAuth, plan: { state: claudePlanState(handshake.subscriptionType), ...(name ? { name } : {}), fetchedAt: at, revision: revision + 1 } } }
        }
        return {
          ...next,
          [tool]: { models, genuine: true, fetchedAt: at, ...(executable ? { tool: executable } : {}) },
          checks: { ...next.checks, [tool]: { ...next.checks?.[tool], listCurrent: true, modelCheck: { result: models.some((row) => !ids.has(row.model)) ? "found" : "upToDate", attemptedAt: at, lastSuccessAt: at } } },
        }
      })
      if (!published) throw new Error("The model read was superseded.")
    } catch {
      transact((current) => {
        if (revisionOf(current, tool) !== revision) return undefined
        const installedNow = identity(tool)
        if (executable !== undefined && installedNow !== undefined && executable !== installedNow) return {
          ...withRevision(current, tool, revision + 1), checks: { ...current.checks, [tool]: {
            ...current.checks?.[tool], identity: installedNow, recheck: true, listCurrent: false, initialListAttempted: false,
          } },
        }
        const previous = current[tool]
        return { ...withRevision(current, tool, revision + 1), checks: { ...current.checks, [tool]: { ...current.checks?.[tool], listCurrent: false, modelCheck: { result: "failed", attemptedAt: now(), ...(previous?.genuine ? { lastSuccessAt: previous.fetchedAt } : {}) } } } }
      })
      throw new Error("The local model read failed or was superseded.")
    }
  }
  const discover = async (tool: LocalModelTool, status: LocalToolLoadStatus) => {
    const state = tool === "claude" ? status.claude?.status : status.codex
    if (!usable(state) || (tool === "claude" && !options.readClaude)) return
    const cache = reconcile()
    if (fresh(cache, tool)) return
    await shareRead(tool === "claude" ? claudeRead : codexRead, revisionOf(cache, tool),
      (revision) => refresh(tool, revision, cache.checks?.[tool]?.identity))
  }

  function load(status: LocalToolLoadStatus): Promise<LocalToolModels>
  function load(status: LocalToolLoadStatus, check: { readonly observe: true }): Promise<LocalToolModels>
  function load(status: LocalToolLoadStatus, check: { readonly force: LocalModelTool; readonly connection?: boolean }): Promise<LocalToolModelReadResult>
  async function load(
    status: LocalToolLoadStatus,
    check?: { readonly force: LocalModelTool; readonly connection?: boolean } | { readonly observe: true }
  ): Promise<LocalToolModels | LocalToolModelReadResult> {
    if (check && "force" in check) {
      const tool = check.force
      // Only Check connection records a probe with no answer; a model check
      // treats it as passive (review 8 P3 #1) and keeps the last explicit result.
      observe(tool, status, check.connection, !check.connection)
      const state = tool === "claude" ? status.claude?.status : status.codex
      const cache = reconcile()
      const initialized = cache.checks?.[tool]?.initialListAttempted ??
        (cache[tool]?.genuine === true && cache.checks?.[tool]?.modelCheck !== undefined)
      let outcome: LocalToolModelReadResult["outcome"] = "success"
      if (!usable(state) || (tool === "claude" && !options.readClaude)) outcome = "unavailable"
      else if (!check.connection || !initialized) {
        try { await discover(tool, status) } catch { outcome = "failed" }
      }
      const snapshot = output(reconcile())[tool]
      return { outcome, models: outcome === "success" ? snapshot.models : [], snapshot }
    }
    observe("claude", status, false, true)
    observe("codex", status, false, true)
    return output(reconcile())
  }

  return {
    peek: () => output(reconcile()),
    peekClaude: () => ({
      authoritative: output(reconcile()).claude.checks?.genuine === true,
      models: output(reconcile()).claude.models.map(({ model, efforts }) => ({
        model,
        efforts,
      })),
    }),
    load,
  }
}

const loader = createLocalToolModelsLoader({
  readCodex: () =>
    withCodexModelListTransport((requestPage) => readCodexCliCatalog({ requestPage }), {
      deadlineMs: CODEX_LIST_DEADLINE_MS,
    }),
  readClaude: () => readClaudeCodeHandshake(),
})

/** Settings › AI page load: the menus' model lists. */
export const loadLocalToolModels = loader.load
/** Saving a choice: the lists the owner saw, without starting a tool. */
export const peekLocalToolModels = loader.peek
/** A Claude run: the models it may name, without starting a tool. */
export const peekClaudeOfferedModels = loader.peekClaude
