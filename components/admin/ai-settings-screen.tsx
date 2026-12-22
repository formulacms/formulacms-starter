"use client"

import { useEffect, useState, useTransition, type ReactNode } from "react"
import { useFormatter, useLocale, useNow, useTranslations } from "next-intl"
import { useAction, useMutation } from "convex/react"
import type { FunctionArgs, FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { ArrowUpRight, Check, ChevronsUpDown, KeyRound, Laptop, RefreshCw, X, Sparkles, Star, Search, CheckCircle2, CirclePlus, CircleAlert, Loader2, type LucideIcon } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { aiDefaultOffers } from "@/lib/ai/default-offers"
import { hasAiValue, readAiValue } from "@/lib/ai/saved-values"
import { formatLocalDateTime } from "@/lib/i18n/local-date-format"
import { Steps } from "./setup-steps"
import { useModuleGate } from "./admin-module-state-provider"
import { OptionalModuleRoute } from "./optional-module-route"
import { AiSettingsModelPicker, AiSettingsEffortPicker, FreeLabel, pickerMenuFocus, pickerMenuKeyDown, focusPickerSelection, ModelTag, updatedSinceRefresh, type ListsUpdated, type ModelChoice } from "./ai-settings-model-picker"
import { aiRecoveryAction, apiConnectionWord, ConnectionIcon, type ConnectionWord, type ConnectionDetails } from "./ai-connection-status"
import { useModelFavourites } from "./ai-model-favourites"
import { cappedModelList, favouriteModelsFirst, isFreeModel, isNewModel } from "@/lib/ai/model-list-search"
import { checkLocalToolConnection, checkLocalToolModels } from "./contributions/ai-settings.actions"
import { LOCAL_API_KEY_NAMES, type LocalProviderKeyPresence } from "@/lib/local-api-keys"
import { localToolModelName } from "@/lib/local-model-names"
import { SHOWN_ASSISTANT_IDS, ASSISTANT_PROFILES, BLOCK_CREATOR_PROFILES, defaultTupleFor, isApiTupleOffered, needsStructuredOutput } from "@/lib/ai/task-profiles"
import { resolveBlockCreatorSelection } from "@/lib/blocks/authoring/creator-selection"
import { ASSISTANT_TIER, defaultModelFor, fallbackEffort } from "@/lib/ai/default-model"
import { PartLoadError } from "./part-load-error"
import { PinnedPageHeader } from "./pinned-page-header"
import { useResilientQuery } from "./use-resilient-query"

// Settings › AI: approved restore prototype dbd446a6 (owner, 2026-11-22).
// Provider tabs keep setup actions beside their actual readiness and key
// location. Ready providers hide the setup link. The tab lives in `?tab=` and changes in the browser only
// (`history.pushState`): each server render runs the local tools' status
// commands. Drafts live above the tabs, so unsaved edits survive a tab change.

type Status = NonNullable<FunctionReturnType<typeof api.cms.aiSettings.status>>
type Assistant = Status["assistants"][number]
type Provider = Assistant["provider"]
type Tuple = Assistant["effective"]
/** `fill`: the provider was just chosen; its first model waits for the live list. */
type Draft = { tuple?: Tuple; provider?: Provider; instructions?: string; fill?: boolean }
type Choice = ModelChoice
type Effort = Choice["efforts"][number]
type CreatorData = FunctionReturnType<typeof api.cms.aiSettings.blockCreator>
type BlockCreatorProps = { data: CreatorData; keys: LocalProviderKeyPresence }

// Local tools (ADR-0057 step 1): offered to every assistant, in a browser on
// this computer only. The choice is saved in the local file by a server
// action, never in Convex; Convex keeps the API service choice.
export type LocalToolEngine = "claude" | "codex"
/** The sign-in method only; never the tool's own output. */
export type LocalToolStatus = "plan" | "api-key" | "unknown" | "signed-out" | "not-installed" | "unchecked" | "check-failed" | "identity-changed"
export type LocalAssistant = "pageCreator" | "help" | "blockCreator" | "writing" | "translation"
export type LocalToolChoice = { engine: LocalToolEngine; model: string; effort: string }
export type LocalToolChoices = Partial<Record<LocalAssistant, LocalToolChoice>>
/** A Claude plan Settings names; anything else is "plan not detected". */
export type ClaudePlan = "pro" | "max" | "ultra" | "team" | "enterprise"
export type LocalToolsData = {
  tools: ({ tool: LocalToolEngine; status: LocalToolStatus; checkedAt?: number; everConnected?: boolean; modelsReady?: boolean } & import("@/scripts/lib/dev-ai-selection").LocalToolCheckSnapshot)[]
  /** Server action (owner-only, this computer only): saves the changes, returns the saved choices. */
  save: (changes: Partial<Record<LocalAssistant, LocalToolChoice | null>>) => Promise<LocalToolChoices>
  choices: LocalToolChoices
  menus: Record<LocalToolEngine, {
    /** `defaultEffort`: the tool's own default for the model (Codex lists one).
     *  `unavailable`: listed but cannot be chosen (Fable without a Max or Ultra plan). */
    models: readonly { model: string; name: string; efforts: readonly string[]; effortsDeclared: boolean; defaultEffort?: string; unavailable?: "needsMaxOrUltra" }[]
    defaults: Record<LocalAssistant, { model: string; effort: string }>
  }>
  /** The Claude Code plan read with its model list, when current and named. */
  claudePlan?: ClaudePlan
}
/** A local tool route shown in the same fields as an API tuple. */
type LocalTuple = { mode: "local"; provider: LocalToolEngine; model: string; reasoning: { kind: "effort"; effort: Effort } }
type RowTuple = Tuple | LocalTuple
type RowProvider = Provider | LocalToolEngine
type TabId = "claude-code" | "codex" | "anthropic-api" | "openai-api" | "openrouter-api"
type Tab = "assistants" | TabId
type T = ReturnType<typeof useTranslations<"settings.aiScreen">>

const TOOLS: LocalToolEngine[] = ["claude", "codex"]
const APIS: Provider[] = ["anthropic", "openai", "openrouter"]
const TAB_OF: Record<RowProvider, TabId> = { claude: "claude-code", codex: "codex", anthropic: "anthropic-api", openai: "openai-api", openrouter: "openrouter-api" }
const PROVIDER_OF = Object.fromEntries(Object.entries(TAB_OF).map(([provider, tab]) => [tab, provider])) as Record<TabId, RowProvider>
const isTool = (provider: RowProvider): provider is LocalToolEngine => provider === "claude" || provider === "codex"
const toolUsable = (status: LocalToolStatus | undefined) => status === "plan" || status === "api-key"
type ToolFacts = Pick<LocalToolsData, "tools"> | undefined
const toolStatus = (local: ToolFacts, tool: LocalToolEngine) => local?.tools.find((t) => t.tool === tool)?.status
const toolReady = (local: ToolFacts, tool: LocalToolEngine) => toolUsable(toolStatus(local, tool)) && local?.tools.find((entry) => entry.tool === tool)?.modelsReady !== false
const localTuple = (choice: LocalToolChoice): LocalTuple =>
  ({ mode: "local", provider: choice.engine, model: choice.model, reasoning: { kind: "effort", effort: choice.effort as Effort } })
/** A tool's menu as picker rows. A greyed Claude Fable row says "plan not detected" when no plan is named. */
const localChoices = (local: LocalToolsData, tool: LocalToolEngine): Choice[] =>
  local.menus[tool].models.map((m) => ({
    model: m.model, name: m.name, efforts: [...m.efforts] as Effort[], effortsDeclared: m.effortsDeclared, providerDefault: (m.defaultEffort as Effort | undefined) ?? null,
    ...(m.unavailable ? { unavailable: tool === "claude" && !local.claudePlan ? "needsMaxOrUltraPlanUnknown" as const : m.unavailable } : {}),
  }))
/** Brand names, the same in every language. */
const nameOf = (t: T, provider: RowProvider) => t(`names.${TAB_OF[provider]}`)
const nameInSentence = (t: T, provider: RowProvider) => nameOf(t, provider)
const effortOf = (tuple: RowTuple) => ("reasoning" in tuple ? tuple.reasoning?.effort : undefined)
// A tool may use a plan, an API key or an unverified method. Provider identity
// never proves who funds a run; both copy surfaces use the same neutral label.
const fundingCopyKind = (provider: RowProvider) => isTool(provider) ? "local" : "api"

// ---- Status words -----------------------------------------------------------------------

/** One meaning each (GLOSSARY.md "Status words"). */
export type StatusWord = ConnectionWord

/**
 * A missing program is Not installed; an installed, signed-out one is Signed
 * out. An API key: missing → Not set
 * up, refused → Invalid key, connected or unreachable → Ready. "Invalid key"
 * is only for an API key, "Signed out" only for a subscription, and a provider
 * is never "Active".
 */
export function statusWord(provider: RowProvider, connections: Status["connections"], local: ToolFacts): StatusWord {
  if (isTool(provider)) {
    const value = toolStatus(local, provider)
    return toolUsable(value) ? "ready" : value === "signed-out" ? "signedOut" : value === "not-installed" ? "notInstalled" : value === "unknown" || value === "check-failed" ? "checkFailed" : value === "identity-changed" ? "identityChanged" : "notChecked"
  }
  return apiConnectionWord(connections.find((c) => c.provider === provider))
}

// ---- Shared parts -----------------------------------------------------------------------

const linkCls = "font-medium text-foreground underline underline-offset-4"

type Tone = "off" | "ok" | "warn" | "bad"
const TONE: Record<Tone, string> = {
  off: "border-border bg-muted text-muted-foreground",
  ok: "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  warn: "border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  bad: "border-destructive/40 bg-destructive/10 text-destructive",
}
const rowTone = (word: StatusWord): Tone => (word === "ready" ? "ok" : ["invalidKey", "unreachable", "noCredit", "accessRefused", "other", "checkFailed"].includes(word) ? "bad" : ["busy", "spendingLimit"].includes(word) ? "warn" : "off")

function StatusBadge({ tone, text, testId, word }: { tone: Tone; text: string; testId?: string; word?: StatusWord }) {
  return (
    <span data-testid={testId} data-tone={tone} data-word={word}
      className={cn("inline-flex max-w-full shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium", TONE[tone])}>
      {word && <ConnectionIcon word={word} />}{text}
    </span>
  )
}

/** A `?tab=` link. Browser only: Next.js syncs `useSearchParams` with pushState, without a server render. */
function TabLink({ to, current, className, testId, children }: { to: Tab; current?: boolean; className?: string; testId?: string; children: ReactNode }) {
  const params = new URLSearchParams(useSearchParams().toString())
  params.set("tab", to)
  const href = `?${params.toString()}`
  return (
    <a href={href} data-testid={testId} aria-current={current ? "page" : undefined} className={className}
      onClick={(event) => { event.preventDefault(); window.history.pushState(null, "", href) }}>{children}</a>
  )
}

/** The tuple a card fills in for an API provider it has not saved: its tier's
 *  model at the lowest effort (lib/ai/default-model.ts). Undefined: none fits. */
function firstTuple(provider: Provider, id: LocalAssistant, models: readonly Choice[]): Tuple | undefined {
  const first = defaultModelFor(provider, ASSISTANT_TIER[id], models)
  return first && { mode: "catalog", provider, model: first.choice.model, ...(first.effort ? { reasoning: { kind: "effort", effort: first.effort } } : {}) } as Tuple
}

function withModel(provider: RowProvider, choice: Choice, effort: Effort | undefined): RowTuple {
  const efforts = choice.efforts
  // A local tool's model starts at the tool's own default effort (design §3).
  // A model without declared efforts hides Effort, so it never carries the
  // card's current effort: it keeps the fallback (lib/ai/default-model.ts).
  const toolDefault = choice.providerDefault && efforts.includes(choice.providerDefault)
  const nextEffort = !toolDefault && choice.effortsDeclared !== false && effort && efforts.includes(effort) ? effort : fallbackEffort(choice)
  return { mode: isTool(provider) ? "local" : "catalog", provider, model: choice.model, ...(efforts.length > 0 && nextEffort ? { reasoning: { kind: "effort", effort: nextEffort } } : {}) } as RowTuple
}

/** The model's choice when the owner can run it: listed and not greyed (a Fable
 *  row without a Max or Ultra plan). The card's fields and its badge both use it. */
function offeredChoice(models: readonly Choice[], model: string) {
  const listed = models.find((choice) => choice.model === model)
  return listed && !listed.unavailable ? listed : undefined
}

/** Only the owner's saved provider or tuple supplies the initial fields. */
function creatorBaseTuple({ data }: BlockCreatorProps): Tuple | undefined {
  if (data.tuple) return data.tuple
  if (data.provider) return { mode: "catalog", provider: data.provider, model: "" } as Tuple
  return undefined
}

const isRateLimited = (error: unknown) =>
  error instanceof ConvexError && typeof error.data === "object" && error.data !== null && (error.data as { kind?: unknown }).kind === "RateLimited"

// ---- Assistant card ---------------------------------------------------------------------

/** Grouped provider menu: the closed field shows the name only; an option carries a word only for a problem. */
function ProviderMenu({ id, label, value, providers, problem, disabled, describedBy, onChange }: {
  id: LocalAssistant
  label: string
  describedBy: string
  value: RowProvider | undefined
  providers: RowProvider[]
  problem: (provider: RowProvider) => StatusWord | undefined
  disabled: boolean
  onChange: (provider: RowProvider) => void
}) {
  const t = useTranslations("settings.aiScreen")
  const [open, setOpen] = useState(false)
  const groups = ([[t("subscriptions"), TOOLS], [t("rail.apiKeys"), APIS]] as [string, RowProvider[]][])
    .map(([heading, group]) => [heading, providers.filter((p) => group.includes(p))] as const)
    .filter(([, group]) => group.length > 0)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" id={`provider-trigger-${id}`} data-testid={`provider-${id}`} aria-label={`${label} ${t("provider")}: ${value ? nameOf(t, value) : t("chooseProvider")}`} aria-describedby={describedBy} disabled={disabled}
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-background px-3 text-left text-sm transition-colors hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50">
          <span className="min-w-0 truncate">{value ? nameOf(t, value) : t("chooseProvider")}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={`${label} ${t("provider")}`} className="w-64 p-1" data-testid={`provider-menu-${id}`} onOpenAutoFocus={focusPickerSelection}>
        <div role="menu" tabIndex={-1} aria-label={`${label} ${t("provider")}`} onKeyDown={pickerMenuKeyDown} onFocusCapture={pickerMenuFocus}>
        {groups.map(([heading, group]) => (
          <div key={heading} role="group" aria-label={heading}>
            <p className="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{heading}</p>
            <ul role="none">
              {group.map((p) => {
                const word = problem(p)
                return (
                  <li key={p} role="none">
                    <button type="button" role="menuitemradio" aria-checked={p === value} tabIndex={p === value ? 0 : -1} data-testid={`option-${p}`}
                      onClick={() => { if (p !== value) onChange(p); setOpen(false) }}
                      className={cn("grid w-full grid-cols-[1rem_minmax(0,1fr)] items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50", p === value && "bg-muted font-medium")}>
                      <Check className={cn("size-3.5", p !== value && "invisible")} />
                      <span>{nameOf(t, p)}{word ? ` · ${t(`words.${word}`)}` : ""}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

type CardProps = {
  id: LocalAssistant
  title: string
  summary: string
  /** The route the fields show (draft, else saved). */
  route: RowTuple
  providerRequired?: boolean
  /** The saved route: the badge follows it, never an unsaved draft. */
  saved: { route: RowTuple; providerRequired: boolean; localKeyMissing?: boolean }
  savedModelName?: string
  choices: Partial<Record<RowProvider, Choice[]>>
  /** The providers this card offers, in rail order. */
  providers: RowProvider[]
  /** The provider's problem word; undefined while it is Ready. */
  problem: (provider: RowProvider) => StatusWord | undefined
  /** An option that cannot be chosen (main's rule, AI-LOCAL-2). */
  selectDisabled: boolean
  localKeyMissing?: boolean
  connectionCode: (provider: RowProvider) => number | undefined
  modelPending: (provider: RowProvider) => boolean
  /** The first model waits for the provider's live list (review 10). */
  fillPending?: boolean
  /** The provider's whole model list, as its pane counts it. */
  totalModels: (provider: RowProvider) => number | undefined
  /** The pane's text and image count for the provider. */
  textAndImageModels: (provider: RowProvider) => number | undefined
  onProvider: (provider: RowProvider) => void
  onRoute: (route: RowTuple) => void
  effortLocked: boolean
  lists: (provider: Provider) => ListsUpdated
  instructions: ReactNode
}

function AssistantCard(props: CardProps) {
  const locale = useLocale()
  const t = useTranslations("settings.aiScreen")
  const { id, title, route, choices } = props
  const providerStateId = `assistant-provider-state-${id}`
  const provider = route.provider
  const models = choices[provider] ?? []
  const listed = models.find((choice) => choice.model === route.model)
  const selected = offeredChoice(models, route.model)
  // Catalog eligibility controls choices, never the saved value's display.
  const displayName = [selected?.name, listed?.name, props.savedModelName].find(name => name && name !== route.model)
  const modelName = route.mode === "legacy" && !selected ? t("checks.chooseModel") : !route.model ? "" : displayName ?? localToolModelName(provider === "claude" || route.model.includes("claude-") ? "claude" : "codex", route.model.split("/").at(-1)!) ?? t("recovery.modelUnavailable")
  const effort = effortOf(route)
  // Model and effort wait until the card's provider is Ready.
  const problem = props.providerRequired ? undefined : props.problem(provider)
  // Only once a provider is chosen can its models be loading.
  const pending = !props.providerRequired && (props.modelPending(provider) || props.fillPending === true)
  const disabled = props.providerRequired === true || problem !== undefined || pending || models.length === 0
  // A saved explicit tuple remains visible even if the active catalog now refuses it.
  // While the model shown is not offered (unlisted or greyed), Save refuses any
  // change to it, so the Effort select is locked and only shows the saved effort.
  const offeredEfforts = selected?.efforts ?? []
  const efforts = offeredEfforts
  const fableNeedsPlan = provider === "claude" && listed?.unavailable !== undefined
  // One state and one action (coordinator, 2026-11-26). While the fields
  // differ from the saved route the badge says Unsaved and Save is the action;
  // the line stays only while the Model field is disabled, because a disabled
  // field always shows why (review 9). Otherwise the badge is the saved state
  // and the line its one action; a healthy card needs no action and no line.
  const unsaved = props.providerRequired !== props.saved.providerRequired || !props.providerRequired && (route.provider !== props.saved.route.provider || route.model !== props.saved.route.model || effort !== effortOf(props.saved.route))
  // API readiness admits the saved effort as well as the model. Keep the
  // selected model available so the owner can repair an unavailable effort.
  const apiTupleUnavailable = route.mode === "catalog" && !isApiTupleOffered(route, models)
  const modelState = problem || props.localKeyMissing ? undefined : listed?.unavailable ? t(`picker.unavailable.${listed.unavailable}`) : route.model && (!listed || apiTupleUnavailable) && !props.modelPending(provider) ? t("modelUnavailableBadge") : undefined
  const healthy = !props.providerRequired && !problem && !pending && selected !== undefined && !modelState && !props.localKeyMissing
  // An unsaved card without a model still needs one: its line says so.
  const showLine = unsaved ? disabled || !route.model : !healthy
  const savedProblem = props.saved.providerRequired ? undefined : props.problem(props.saved.route.provider)
  const badge = unsaved ? <StatusBadge tone="off" text={t("unsavedBadge")} testId={`assistant-status-${id}`} />
    : props.saved.providerRequired ? <StatusBadge tone="warn" text={t("words.notSetUp")} testId={`assistant-status-${id}`} word="notSetUp" />
    : savedProblem ? <StatusBadge tone="warn" text={props.saved.localKeyMissing ? t("checks.finishSetup") : t(`words.${savedProblem}`)} testId={`assistant-status-${id}`} word={savedProblem} />
    // The badge is the assistant's state: never Active without a saved model (owner, 2026-11-26).
    : !props.saved.route.model ? <StatusBadge tone="warn" text={t("noModelBadge")} testId={`assistant-status-${id}`} word="other" />
    : modelState ? <StatusBadge tone="warn" text={modelState} testId={`assistant-status-${id}`} word="other" />
    : <StatusBadge tone="ok" text={t("assistantActive")} testId={`assistant-status-${id}`} word="ready" />
  return (
    <Card role="region" aria-labelledby={`assistant-title-${id}`} aria-describedby={`assistant-summary-${id}`} data-testid={`assistant-${id}`} className="overflow-visible">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 id={`assistant-title-${id}`} className="font-heading text-base leading-normal font-medium">{title}</h2>
          {badge}
        </div>
        {!props.providerRequired && <p data-testid={`top-line-${id}`} className="sr-only">
          {t.rich("redesign.uses", { provider: nameInSentence(t, provider), billing: t(`redesign.billing.${fundingCopyKind(provider)}`), model: modelName,
            b: (chunks) => <strong className="font-semibold">{chunks}</strong> })}{effort ? ` · ${t(`checks.efforts.${effort}`)}` : ""}
        </p>}
        <Description id={`assistant-summary-${id}`}>{props.summary}</Description>
            {showLine && <span id={providerStateId} data-testid={`assistant-reason-${id}`} className={props.providerRequired ? "sr-only" : "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"}>
              {props.providerRequired ? t("chooseProvider") : <>
              {props.localKeyMissing ? <a href="#steps-creator-local" className={linkCls}>{t("recovery.addLocalKey", { provider: nameInSentence(t, provider) })}</a> : problem || pending || selected ? <TabLink to={TAB_OF[provider]} className={linkCls}>{t(`recovery.${aiRecoveryAction(problem, provider, !route.model || !selected, pending)}`, { provider: nameInSentence(t, provider) })}</TabLink>
                // This page is Settings › AI › Assistants: the action goes to the card's own Model field.
                : <button type="button" data-testid={`choose-model-${id}`} className={linkCls} onClick={() => document.getElementById(`model-trigger-${id}`)?.focus()}>{t("recovery.chooseModelShort")}</button>}
              </>}
            </span>}
        {props.localKeyMissing && <p className="text-sm text-amber-800 dark:text-amber-200">{t("checks.localKeyMissing", { provider: provider === "anthropic" ? (locale === "fr" ? "API Anthropic" : "Anthropic API") : nameOf(t, provider) })}</p>}
        {props.localKeyMissing && !isTool(provider) && <Steps testId="steps-creator-local" intro={t("checks.blockCreatorKeyInProject")} code={`${LOCAL_API_KEY_NAMES[provider][0]}=${KEY_EXAMPLES[provider]}`} line
          after={<>{t("checks.localKeyAfter")}{" "}<TabLink to={TAB_OF[provider]} className={linkCls}>{t("checks.checkConnection")} · {nameOf(t, provider)}</TabLink></>} />}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(14rem,1.25fr)_minmax(0,1fr)_minmax(0,.75fr)]">
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-medium">{t("provider")}</span>
            <ProviderMenu id={id} describedBy={providerStateId} label={title} value={props.providerRequired ? undefined : provider} providers={props.providers} problem={props.problem}
              disabled={props.selectDisabled} onChange={props.onProvider} />

          </label>
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-medium">{t("model")}</span>
            {/* The picker has no disabled look of its own: grey it like the selects. */}
            <div className={cn("min-w-0", disabled && "cursor-not-allowed opacity-50")}>
              <AiSettingsModelPicker id={`model-trigger-${id}`} provider={provider} taskLabel={title} models={models} value={route.mode !== "legacy" || selected ? route.model : ""} valueName={modelName} empty={!route.model} disabled={disabled}
                describedBy={[providerStateId, pending && `assistant-model-pending-${id}`, fableNeedsPlan && `fable-description-${id}`].filter(Boolean).join(" ") || undefined}
                updated={isTool(provider) ? undefined : props.lists(provider)} total={props.totalModels(provider)}
                textAndImageTotal={props.textAndImageModels(provider)} rule={needsStructuredOutput(id === "blockCreator" ? BLOCK_CREATOR_PROFILES : ASSISTANT_PROFILES[id]) ? id === "blockCreator" ? "buildBlocks" : "writePages" : undefined}
                onChange={(model) => {
                  if (model === route.model) return
                  props.onRoute(withModel(provider, models.find((c) => c.model === model)!, effort))
                }} />
            </div>
          </label>
          {(props.providerRequired || disabled || !route.model || selected?.effortsDeclared !== false && ((route.mode !== "legacy" && effort !== undefined) || efforts.length > 0)) && <label className="grid gap-1.5 text-sm">
            <span className="font-medium">{t("effort")}</span>
            <AiSettingsEffortPicker id={id} label={title} value={effort} efforts={efforts} providerDefault={selected?.providerDefault} disabled={disabled || !selected || efforts.length === 0} describedBy={providerStateId} empty={!route.model}
              onChange={(next) => props.onRoute({ mode: route.mode === "local" ? "local" : "catalog", provider, model: route.model, reasoning: { kind: "effort", effort: next } } as RowTuple)} />
          </label>}
        </div>
        {pending && <Description id={`assistant-model-pending-${id}`}>{t("checks.checking")}</Description>}
        {fableNeedsPlan && <Description id={`fable-description-${id}`} testId="fable-plan">{t("fableNeedsPlan")}</Description>}
        {props.instructions}
      </CardContent>
    </Card>
  )
}

function Instructions({ id, value, onChange, onReset }: { id: string; value: string; onChange: (value: string) => void; onReset?: () => void }) {
  const t = useTranslations("settings.aiScreen")
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={`prompt-${id}`}>{t("instructions")}</Label>
      <Textarea id={`prompt-${id}`} aria-describedby={`instructions-description-${id}`} rows={2} maxLength={4000} value={value} onChange={(event) => onChange(event.target.value)} />
      <Description id={`instructions-description-${id}`}>{t("instructionsNote")}</Description>
      {onReset && <p className="text-xs"><button type="button" className={linkCls} onClick={onReset}>{t("reset")}</button></p>}
    </div>
  )
}

// ---- Provider rail and setup ------------------------------------------------------------

const SETUP_URLS: Record<RowProvider, string> = {
  claude: "https://code.claude.com/docs/en/quickstart",
  codex: "https://learn.chatgpt.com/docs/codex/cli",
  anthropic: "https://platform.claude.com/docs/en/get-api-key",
  openai: "https://developers.openai.com/api/docs/quickstart",
  openrouter: "https://openrouter.ai/docs/api-reference/authentication",
}
const KEY_URLS: Record<Provider, string> = {
  anthropic: "https://platform.claude.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  openrouter: "https://openrouter.ai/settings/keys",
}
const KEY_EXAMPLES: Record<Provider, string> = { anthropic: "sk-ant-...", openai: "sk-...", openrouter: "sk-or-..." }
const SUB_COMMANDS = {
  claude: { signIn: "claude", install: "curl -fsSL https://claude.ai/install.sh | bash" },
  codex: { signIn: "codex login", install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" },
} as const

function Description({ id, children, testId }: { id: string; children: ReactNode; testId?: string }) {
  return <span id={id} className="sr-only" data-helper-copy data-testid={testId}>{children}</span>
}

function Rail({ tab, tools, word }: { tab: Tab; tools: LocalToolEngine[]; word: (provider: RowProvider) => StatusWord }) {
  const t = useTranslations("settings.aiScreen")
  return <aside className="w-full min-w-0 border-b pb-3 lg:w-56 lg:shrink-0 lg:border-r lg:border-b-0 lg:pr-3 lg:pb-0"><nav aria-label={t("rail.label")} data-testid="ai-rail" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
    <TabLink to="assistants" current={tab === "assistants"} testId="rail-assistants" className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-sm", tab === "assistants" && "bg-muted font-medium")}><Sparkles className="size-4" aria-hidden />{t("rail.assistants")}</TabLink>
    <p className="hidden border-t px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground lg:block">{t("checks.providers")}</p>
    {[...tools, ...APIS].map((provider) => { const Icon = isTool(provider) ? Laptop : KeyRound; const state = word(provider); return <TabLink key={provider} to={TAB_OF[provider]} current={tab === TAB_OF[provider]} testId={`rail-${TAB_OF[provider]}`} className={cn("flex min-w-40 flex-col gap-1 rounded-md px-3 py-2 text-sm", tab === TAB_OF[provider] ? "bg-muted font-medium" : "text-muted-foreground hover:bg-accent")}><span className="flex items-center gap-2"><Icon className="size-4 shrink-0" aria-hidden />{nameOf(t, provider)}</span>{isTool(provider) && <span className="ml-6 w-fit rounded-full border border-muted-foreground/60 px-1.5 text-[10px] font-normal">{t("checks.computerOnly")}</span>}<span className={cn("ml-auto inline-flex items-center gap-1 text-xs font-normal", rowTone(state) === "bad" && "text-destructive", rowTone(state) === "warn" && "text-amber-700 dark:text-amber-300")}><ConnectionIcon word={state} />{t(`words.${state}`)}</span></TabLink> })}
  </nav></aside>
}

function SetupLink({ provider }: { provider: RowProvider }) {
  const t = useTranslations("settings.aiScreen")
  return <a href={SETUP_URLS[provider]} target="_blank" rel="noreferrer" data-testid={`setup-${provider}`} className="inline-flex items-center gap-0.5 text-xs text-foreground underline underline-offset-4">
    {t("local.setupLink")}<span className="sr-only">: {t("local.setupLinkName", { provider: nameInSentence(t, provider) })}</span><ArrowUpRight className="size-3" aria-hidden />
  </a>
}

function KeyLink({ provider }: { provider: Provider }) {
  const t = useTranslations("settings.aiScreen.redesign.steps")
  return <a href={KEY_URLS[provider]} target="_blank" rel="noreferrer" data-testid={`get-key-${TAB_OF[provider]}`} className="inline-flex items-center gap-0.5 text-xs text-foreground underline underline-offset-4">
    {t("getKey")}<ArrowUpRight className="size-3" aria-hidden /><span className="sr-only"> {t("newTab")}</span>
  </a>
}

/** A real Next server refresh re-runs the owner-gated tool status checks. */
function CheckAgain() {
  const t = useTranslations("settings.aiScreen.redesign.steps")
  const router = useRouter()
  const [checking, startTransition] = useTransition()
  const [checked, setChecked] = useState(false)
  const [checks, setChecks] = useState(0)
  useEffect(() => {
    if (checks === 0 || checking) return
    const timer = window.setTimeout(() => setChecked(false), 2000)
    return () => window.clearTimeout(timer)
  }, [checks, checking])
  return <div className="flex flex-wrap items-center gap-2">
    <Button type="button" variant="outline" size="sm" data-testid="check-again" disabled={checking} onClick={() => startTransition(() => { router.refresh(); setChecked(true); setChecks((current) => current + 1) })}>
      <RefreshCw aria-hidden data-icon="inline-start" className={cn(checking && "animate-spin motion-reduce:animate-none")} />{t("check")}
    </Button>
    <span role="status" data-testid="check-again-status" className="text-xs text-muted-foreground">{checked && !checking ? t("checked") : ""}</span>
  </div>
}

function Section({ title, testId, action, children }: { title: string; testId: string; action?: ReactNode; children: ReactNode }) {
  return <section aria-labelledby={`${testId}-title`} data-testid={testId} className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><h3 id={`${testId}-title`} className="text-sm font-medium">{title}</h3>{action}</div>{children}
  </section>
}

function ModelsCheck({ lists }: { lists: ListsUpdated }) {
  const t = useTranslations("settings.aiScreen")
  // Minutes are shown, so a half-minute tick is enough (perf, 2026-11-26).
  const now = useNow({ updateInterval: 30_000 })
  const waiting = !lists.disabled && lists.nextRefreshAt !== undefined && lists.nextRefreshAt > now.getTime()
  const minutes = waiting ? Math.ceil((lists.nextRefreshAt! - now.getTime()) / 60_000) : 0
  return <div className="flex flex-wrap items-center gap-2">
    <Button type="button" variant="outline" size="sm" data-testid="check-models" disabled={lists.disabled || lists.refreshing || waiting} aria-describedby={waiting ? "models-next-check" : undefined} onClick={lists.onRefresh}><RefreshCw aria-hidden className={cn(lists.refreshing && "animate-spin motion-reduce:animate-none")} />{t(lists.refreshing ? "checks.checking" : "checks.checkModels")}</Button>
    {waiting && <span id="models-next-check" className="text-xs text-muted-foreground">{t("checks.cooldown", { minutes })}</span>}
  </div>
}

function KeyRow({ name, note, detail, tone, text, testId, children }: { name: string; note: string; detail: string; tone: Tone; text: string; testId: string; children?: ReactNode }) {
  return <li data-testid={testId} className="@container/key space-y-2 px-4 py-2.5 text-sm">
    <div role="group" aria-labelledby={`${testId}-name`} aria-describedby={`${testId}-description`} className="flex flex-wrap @md/key:flex-nowrap items-start justify-between gap-3">
      <p id={`${testId}-name`} className="contents @md/key:block min-w-0 font-medium"><span>{name}</span>{" "}<span data-testid={`${testId}-variable`} className="order-last block min-w-0 basis-full overflow-x-auto whitespace-pre @md/key:inline @md/key:overflow-visible @md/key:whitespace-normal @md/key:break-all font-mono text-xs font-normal text-muted-foreground">{detail}</span></p>
      <Description id={`${testId}-description`}>{note}</Description><StatusBadge tone={tone} text={text} />
    </div>{children}
  </li>
}

const PROVIDER_LINKS = {
  openrouter: { status: "https://status.openrouter.ai/", credits: "https://openrouter.ai/settings/credits", limits: "https://openrouter.ai/settings/keys", keys: "https://openrouter.ai/settings/keys" },
  anthropic: { status: "https://status.claude.com/", credits: "https://platform.claude.com/settings/billing", limits: "https://platform.claude.com/settings/limits", keys: "https://platform.claude.com/settings/keys" },
  openai: { status: "https://status.openai.com/", credits: "https://platform.openai.com/settings/organization/billing/overview", limits: "https://platform.openai.com/settings/organization/limits", keys: "https://platform.openai.com/api-keys" },
} as const

/** Both buttons present the same normalized provider error, without Retry-After copy. */
function ProviderFailure({ provider, details }: { provider: Provider; details: ConnectionDetails }) {
  const t = useTranslations("settings.aiScreen")
  const locale = useLocale()
  const word = apiConnectionWord(details)
  const short = provider === "openrouter" ? "OpenRouter" : provider === "anthropic" ? "Anthropic" : "OpenAI"
  const kind = word === "invalidKey" ? "key" : word === "accessRefused" ? "access" : word === "noCredit" ? "credit" : word === "spendingLimit" ? "spending" : word === "busy" ? "busy" : word === "unreachable" ? details.issue === "timeout" ? "timeout" : "network" : "other"
  const target = kind === "key" || kind === "access" ? "keys" : kind === "credit" ? "credits" : kind === "spending" ? "limits" : kind === "other" ? "report" : "status"
  const statusName = locale === "fr" ? `${/^[aeiou]/i.test(short) ? "d’" : "de "}${short}` : short
  return <p role="alert" className="text-sm" data-testid="provider-error">
    {details.statusCode !== undefined && <>{t("checks.errorCode", { code: details.statusCode })} · </>}
    {t(`checks.failure.${kind}`, { provider: short })}{" "}
    <a href={target === "report" ? "https://github.com/formulacms/formulacms-starter/issues/new" : PROVIDER_LINKS[provider][target]} target="_blank" rel="noopener noreferrer" className={linkCls}>{t(`checks.links.${target}`, { provider: target === "status" ? statusName : short })}</a>
  </p>
}

function ProviderPane({ provider, status, localTools, models: fallbackModels, localKeys, usedBy, lists, onLocalChecked }: {
  provider: RowProvider; status: Status; localTools?: LocalToolsData; localKeys?: LocalProviderKeyPresence;
  models: Choice[]; usedBy: string[]; lists?: ListsUpdated; siteFolder: string; knownModels?: string[];
  onLocalChecked: (tool: LocalToolEngine, result: Awaited<ReturnType<typeof checkLocalToolConnection>>) => void
}) {
  const t = useTranslations("settings.aiScreen")
  const format = useFormatter()
  const now = useNow({ updateInterval: 30_000 })
  const validate = useAction(api.cms.aiConnections.validateProductionConnection)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [checkFailed, setCheckFailed] = useState(false)
  const [query, setQuery] = useState("")
  const { favourites, toggle } = useModelFavourites(provider)
  const connection = status.connections.find((entry) => entry.provider === provider)
  const word = checking ? "checking" : statusWord(provider, status.connections, localTools)
  const ready = word === "ready"
  const catalogReady = isTool(provider) ? localTools?.tools.find((entry) => entry.tool === provider)?.modelsReady !== false : status.catalogSync?.[provider].ready !== false
  const localFacts = isTool(provider) ? localTools?.tools.find((entry) => entry.tool === provider) : undefined
  const at = isTool(provider) ? localFacts?.checkedAt : connection?.observedAt
  const everConnected = isTool(provider) ? Boolean(localFacts?.everConnected || toolReady(localTools, provider)) : Boolean(connection?.everConnected || status.catalogSync?.[provider].lastSuccessAt !== undefined)
  // API services: the same text and image filter and count as the assistant menus.
  const total = isTool(provider) ? undefined : fallbackModels.length
  const models = total === undefined ? fallbackModels : fallbackModels.filter((model) => model.textAndImage !== false && (model as Choice & { selectable?: boolean }).selectable !== false)
  const searched = query.trim().toLowerCase()
  const matches = favouriteModelsFirst(models.filter((model) => `${model.name} ${model.model}`.toLowerCase().includes(searched)), favourites)
  // Favourites plus the first matches, as the Model menu shows them.
  const shown = cappedModelList(matches, favourites)
  const Icon = isTool(provider) ? Laptop : KeyRound
  const listFailure = !checking && lists?.status === "failed"
  // Right after Connected the first list read is still running: loading, not failed.
  const loading = ready && !catalogReady && (isTool(provider) ? localFacts?.running === true : status.catalogSync?.[provider].status === "running")
  const reason = ready && !catalogReady ? t("checks.updateFailed") : ready ? "" : t(`words.${word}`)
  async function check() {
    if (checking) return
    setChecked(false)
    setCheckFailed(false)
    setChecking(true)
    try {
      if (isTool(provider)) {
        const result = await checkLocalToolConnection(provider)
        onLocalChecked(provider, result)
      } else await validate({ provider })
    } catch { setCheckFailed(true); toast.error(t("checks.checkFailed", { provider: nameInSentence(t, provider) })) }
    finally { setChecking(false); setChecked(true) }
  }
  return <Card role="region" aria-labelledby="provider-title" data-testid="provider-panel" data-provider={TAB_OF[provider]}>
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="provider-title" className="flex items-center gap-2 font-heading text-base leading-normal font-medium"><Icon className="size-4" aria-hidden />{nameOf(t, provider)}</h2>
        <StatusBadge tone={rowTone(word)} text={t(`words.${word}`)} testId="provider-status" word={word} />
      </div>
      {!isTool(provider) && !["ready", "notChecked", "checking", "notSetUp"].includes(word) && connection && <ProviderFailure provider={provider} details={connection} />}
      {!isTool(provider) && word === "notSetUp" && <Steps testId="steps-deployment" intro={t("checks.addKeyInProject")} code={`npx convex env set ${connection?.envVar ?? LOCAL_API_KEY_NAMES[provider]}`} link={<KeyLink provider={provider} />} />}
      {!isTool(provider) && word === "invalidKey" && <Steps testId="steps-replace-key" intro={t("checks.replaceKeyInProject")} code={`npx convex env set ${connection?.envVar ?? provider}`} />}
      {isTool(provider) && ["signedOut", "notInstalled", "checkFailed"].includes(word) && <Steps testId="steps-subscription" intro={t(`checks.local.${word === "signedOut" ? "signedOut" : word === "notInstalled" ? "notInstalled" : "checkFailed"}`, { provider: nameInSentence(t, provider) })}
        code={word === "notInstalled" ? SUB_COMMANDS[provider].install : word === "checkFailed" ? provider === "claude" ? "claude auth status" : "codex login status" : SUB_COMMANDS[provider].signIn}
        after={word === "checkFailed" ? t("checks.afterLocalFailure") : word === "notInstalled" ? <>{t("checks.afterInstall", { command: SUB_COMMANDS[provider].signIn })}{" "}{provider === "claude" ? t.rich("checks.claudeSignIn", { c: (chunks) => <code>{chunks}</code> }) : t("checks.localAfter")}</> : provider === "claude" ? t.rich("checks.claudeSignIn", { c: (chunks) => <code>{chunks}</code> }) : t("checks.localAfter")} />}
      {at !== undefined && <p className="text-xs text-muted-foreground" data-testid="connection-checked">{t("checks.checkedAt", { date: formatLocalDateTime(format, at) })}</p>}
      <div><Button type="button" variant="outline" size="sm" data-testid="check-again" disabled={checking || word === "checking" || (isTool(provider) && lists?.refreshing)} onClick={check}>
        {checking && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t(checking ? "checks.checking" : "checks.checkConnection")}
      </Button><span role="status" data-testid="connection-check-result" className="sr-only">{checked && !checking ? checkFailed ? t("checks.checkFailed", { provider: nameInSentence(t, provider) }) : `${t("redesign.steps.checked")} · ${t(`words.${word}`)}` : ""}</span></div>
    </CardHeader>
    <CardContent className="flex flex-col gap-6">
      {!isTool(provider) && localKeys && <details data-testid="provider-keys" className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">{t("redesign.keys.title")}</summary><ul className="mt-2 divide-y">
        <KeyRow name={t("redesign.keys.deployment")} note={t("redesign.keys.deploymentNote")} detail={connection?.envVar ?? provider} testId="key-deployment" tone={rowTone(word)} text={t(word === "notSetUp" ? "redesign.keys.missing" : "redesign.keys.found")} />
        <KeyRow name={t("redesign.keys.local")} note={t("redesign.keys.localNote")} detail={LOCAL_API_KEY_NAMES[provider][0]} testId="key-local" tone={localKeys[provider] ? "ok" : "off"} text={t(localKeys[provider] ? "redesign.keys.found" : "redesign.keys.missing")}>
          {!localKeys[provider] && <Steps testId="steps-local" intro={t("checks.localKeyInProject")} code={`${LOCAL_API_KEY_NAMES[provider][0]}=${KEY_EXAMPLES[provider]}`} line />}
        </KeyRow>
      </ul></details>}
      {everConnected && <section aria-labelledby="provider-models-title" data-testid="provider-models" className={cn("flex flex-col gap-2 rounded-md", !ready && "bg-muted/30")}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="provider-models-title" className="text-sm font-medium">{t("redesign.models")}</h3>{lists && <ModelsCheck lists={{ ...lists, refreshing: lists.refreshing || checking, disabled: !ready }} />}</div>
        {loading ? <p id="models-disabled-reason" role="status" data-testid="models-loading" className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />{t("checks.loadingModels")}</p>
          : (!ready || !catalogReady) && <p id="models-disabled-reason" className="text-xs text-muted-foreground">{reason}{" "}<button type="button" className={linkCls} disabled={checking || lists?.refreshing} onClick={ready ? lists?.onRefresh : check}>{t(ready ? "checks.checkModels" : "checks.checkConnection")} · {nameOf(t, provider)}</button></p>}
        {ready && !lists?.refreshing && listFailure && !isTool(provider) && <ProviderFailure provider={provider} details={{ state: "unreachable", issue: lists?.issue, statusCode: lists?.statusCode }} />}
        {ready && !checking && !lists?.refreshing && listFailure && isTool(provider) && <p role="alert" className="text-sm" data-testid="local-model-error">{t("checks.localModelsFailed", { provider: nameInSentence(t, provider) })}</p>}
        {ready && !checking && !lists?.refreshing && lists && (!isTool(provider) || localFacts?.modelCheck !== undefined) && <p role="status" data-testid="model-list-result" className="flex items-center gap-1 text-xs text-muted-foreground">{listFailure ? <CircleAlert className="size-3.5 text-destructive" aria-hidden /> : lists.justUpdated ? <CirclePlus className="size-3.5" aria-hidden /> : <CheckCircle2 className="size-3.5" aria-hidden />}{t(listFailure ? "checks.updateFailed" : lists.justUpdated ? "picker.updated" : "checks.upToDate")}</p>}
        {lists?.at !== undefined && <p className="text-xs text-muted-foreground" data-testid="models-checked">{t("checks.lastUpdated", { date: formatLocalDateTime(format, lists.at) })}</p>}
        {!loading && <fieldset disabled={!ready || !catalogReady || checking || lists?.refreshing} aria-describedby={!ready || !catalogReady ? "models-disabled-reason" : undefined} className="flex min-w-0 flex-col gap-2 disabled:opacity-60">
          {total !== undefined && <p data-testid="provider-model-count" className="text-xs text-muted-foreground">{t("picker.paneCount", { count: models.length, total })}</p>}
          <div className="flex items-center gap-2 rounded-md border px-3"><Search aria-hidden className="size-4 shrink-0 text-muted-foreground" /><input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("picker.searchPlaceholder", {count: models.length})} placeholder={t("picker.searchPlaceholder", {count: models.length})} className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" />{query && <button type="button" aria-label={t("picker.clearSearch")} title={t("picker.clearSearch")} onClick={() => setQuery("")} className="rounded p-1 focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden className="size-4" /></button>}</div>
          <ul className="max-h-80 overflow-y-auto rounded-md border px-4" data-testid="provider-model-list">{shown.map((model) => <li key={model.model} className="flex min-h-12 items-center justify-between gap-3 border-b py-2 last:border-b-0"><span className="min-w-0 text-sm">{model.name}<span className="ml-2 inline-flex flex-wrap items-center gap-1"><FreeLabel model={model} />{isFreeModel(model) && <span className="sr-only">{t("picker.freeLimits")}</span>}<ModelTag model={model} />{isNewModel(model.releasedAt, now.getTime()) && <span className="rounded border bg-muted px-1 text-xs">{t("redesign.modelCheck.new")}</span>}</span></span><button type="button" aria-label={t(favourites.includes(model.model) ? "checks.removeFavourite" : "checks.addFavourite", {model: model.name})} aria-pressed={favourites.includes(model.model)} onClick={() => toggle(model.model)} className="shrink-0 rounded-md border p-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Star className={cn("size-4", favourites.includes(model.model) && "fill-current")} aria-hidden /></button></li>)}{matches.length === 0 && query.trim() !== "" && <li className="py-4 text-center text-sm text-muted-foreground">{t("picker.noneMatch", {query})}</li>}</ul>
          {shown.length < matches.length && <p data-testid="provider-model-cap" className="text-xs text-muted-foreground">{t("picker.capped", { shown: shown.length, count: matches.length })}</p>}
        </fieldset>}
      </section>}
      {usedBy.length > 0 && <Section title={t("redesign.usedBy")} testId="provider-used-by"><p data-testid="used-by" className="text-sm">{usedBy.join(" · ")} · <TabLink to="assistants" className={linkCls}>{t("redesign.changeInAssistants")}</TabLink></p></Section>}
    </CardContent>
  </Card>
}

// ---- Screen -----------------------------------------------------------------------------

type ModelRows = FunctionReturnType<typeof api.cms.aiSettings.providerModels>
const MENU_IDS: readonly LocalAssistant[] = [...SHOWN_ASSISTANT_IDS, "blockCreator"]

/** Each card's menu rows from one provider list, in one pass. */
function choicesByAssistant(rows: ModelRows | undefined): Partial<Record<LocalAssistant, Choice[]>> | undefined {
  if (!rows) return undefined
  const byAssistant: Partial<Record<LocalAssistant, Choice[]>> = {}
  for (const row of rows) {
    for (const id of MENU_IDS) {
      const choice = row.assistantChoices ? row.assistantChoices[id] : row
      if (choice) (byAssistant[id] ??= []).push(choice)
    }
  }
  return byAssistant
}

type CheckedTool = Omit<LocalToolsData["tools"][number], "tool"> & {
  menu: LocalToolsData["menus"][LocalToolEngine]
  claudePlan?: ClaudePlan
}
type CheckedTools = Partial<Record<LocalToolEngine, CheckedTool>>

function newestToolSnapshot(current: CheckedTool | undefined, incoming: CheckedTool): CheckedTool {
  if (!current) return incoming
  const revision = incoming.revision ?? -1
  const acceptedRevision = current.revision ?? -1
  if (revision > acceptedRevision || revision === acceptedRevision && (incoming.observedAt ?? -1) > (current.observedAt ?? -1)) return incoming
  return current
}

/** Server observations and both explicit actions share the same revision fence. */
function observeTools(current: CheckedTools, source: LocalToolsData | undefined): CheckedTools {
  if (!source) return current
  const next = { ...current }
  for (const { tool, ...facts } of source.tools) {
    next[tool] = newestToolSnapshot(current[tool], {
      ...facts, checkedAt: facts.checkedAt, everConnected: facts.everConnected === true,
      modelsReady: facts.modelsReady === true, genuine: facts.genuine === true, running: facts.running === true,
      menu: source.menus[tool], ...(tool === "claude" ? { claudePlan: source.claudePlan } : {}),
    })
  }
  return next
}

export function SettingsAiScreen({ isLocal, localKeys, localTools: offeredTools, siteFolder }: { isLocal: boolean; localKeys?: LocalProviderKeyPresence; localTools?: LocalToolsData; siteFolder: string }) {
  const t = useTranslations("settings.aiScreen")
  const locale = useLocale()
  const searchParams = useSearchParams()
  const [checkedTools, setCheckedTools] = useState<CheckedTools>(() => observeTools({}, offeredTools))
  const [toolsSource, setToolsSource] = useState(offeredTools)
  if (toolsSource !== offeredTools) { setToolsSource(offeredTools); setCheckedTools(current => observeTools(current, offeredTools)) }
  const [checkingLocalModels, setCheckingLocalModels] = useState<Partial<Record<LocalToolEngine, boolean>>>({})
  // Keep the winning complete snapshot, including its menu and discovery facts.
  const acceptedTools = checkedTools
  function acceptLocalCheck(tool: LocalToolEngine, incoming: CheckedTool) {
    setCheckedTools(current => ({ ...current, [tool]: newestToolSnapshot(current[tool], incoming) }))
  }
  const localTools = isLocal && offeredTools ? { ...offeredTools, tools: offeredTools.tools.map((entry) => ({ ...entry, ...acceptedTools[entry.tool] })), menus: { claude: acceptedTools.claude?.menu ?? offeredTools.menus.claude, codex: acceptedTools.codex?.menu ?? offeredTools.menus.codex }, claudePlan: acceptedTools.claude ? acceptedTools.claude.claudePlan : offeredTools.claudePlan } : undefined
  const statusQuery = useResilientQuery(api.cms.aiSettings.status, {})
  const status = statusQuery.data

  // The Block creator exists only in local development, where the server passes key presence.
  const keys = isLocal ? localKeys : undefined
  const creatorQuery = useResilientQuery(api.cms.aiSettings.blockCreator, keys ? {} : "skip")
  const creatorData = creatorQuery.data
  const saveAssistant = useMutation(api.cms.aiSettings.setAssistant)
  const saveCreator = useMutation(api.cms.aiSettings.setBlockCreator)
  const refreshCatalogs = useMutation(api.cms.vendorModelCatalog.refreshModelCatalogs)
  // Drafts sit above the tabs: an edit survives switching tabs and coming back.
  const [drafts, setDrafts] = useState<Partial<Record<Assistant["id"], Draft>>>({})
  const [creatorDraft, setCreatorDraft] = useState<CreatorDraft>()
  const [localDrafts, setLocalDrafts] = useState<LocalDrafts>({})
  const [savedLocal, setSavedLocal] = useState<LocalToolChoices>(() => localTools?.choices ?? {})
  const [saving, setSaving] = useState(false)
  // "Saved" sits beside Save for two seconds, in the place of "Unsaved changes":
  // a floating toast covered a card badge or a settings link (owner run, 2026-11-26).
  const [saves, setSaves] = useState(0)
  const [justSaved, setJustSaved] = useState(false)
  useEffect(() => {
    if (saves === 0) return
    const timer = window.setTimeout(() => setJustSaved(false), 2000)
    return () => window.clearTimeout(timer)
  }, [saves])
  // Each list's own time when the owner last pressed Refresh (null: never
  // read), and whether that call is in flight.
  const [listsBefore, setListsBefore] = useState<Partial<Record<Provider, number | null>>>()
  const [knownModels, setKnownModels] = useState<Partial<Record<Provider, string[]>>>()
  const [refreshing, setRefreshing] = useState<Provider | null>(null)
  const [savedThisVisit, setSavedThisVisit] = useState<LocalAssistant[]>([])
  // One read per provider needed by the visible pane. Share it across cards;
  // unshown provider panes never subscribe, and local choices need no API list.
  const activeTab = searchParams.get("tab")
  const pane = activeTab && Object.hasOwn(PROVIDER_OF, activeTab) ? PROVIDER_OF[activeTab as TabId] : undefined
  const needed = new Set<Provider>()
  if (pane && !isTool(pane)) needed.add(pane)
  else if (!pane) {
    for (const assistant of status?.assistants ?? []) {
      const local = Object.hasOwn(localDrafts, assistant.id) ? localDrafts[assistant.id] : savedLocal[assistant.id]
      const provider = drafts[assistant.id]?.tuple?.provider ?? drafts[assistant.id]?.provider ?? assistant.provider
      // A provider that is not Ready offers no choice: its card shows the saved
      // name from the status read, so the long list is not read (perf, 2026-11-26).
      if (assistant.available && !local && status && statusWord(provider, status.connections, localTools) === "ready") needed.add(provider)
    }
    if (keys && creatorData && !(Object.hasOwn(localDrafts, "blockCreator") ? localDrafts.blockCreator : savedLocal.blockCreator)) needed.add(creatorDraft?.tuple?.provider ?? creatorDraft?.provider ?? creatorData.provider ?? creatorData.tuple?.provider ?? resolveBlockCreatorSelection(undefined, keys).provider ?? "anthropic")
  }
  const anthropicQuery = useResilientQuery(api.cms.aiSettings.providerModels, needed.has("anthropic") ? { provider: "anthropic" } : "skip")
  const openaiQuery = useResilientQuery(api.cms.aiSettings.providerModels, needed.has("openai") ? { provider: "openai" } : "skip")
  const openrouterQuery = useResilientQuery(api.cms.aiSettings.providerModels, needed.has("openrouter") ? { provider: "openrouter" } : "skip")
  const anthropicModels = anthropicQuery.data
  const openaiModels = openaiQuery.data
  const openrouterModels = openrouterQuery.data
  // B162: a failed read keeps the screen and its drafts; a failed list shows
  // the saved choices, as while loading. One local error offers Try again.
  const failedQueries = [statusQuery, creatorQuery, anthropicQuery, openaiQuery, openrouterQuery].filter((query) => query.error !== undefined)
  const providerModels = { anthropic: anthropicModels, openai: openaiModels, openrouter: openrouterModels }
  // One pass per provider list, shared by every card (not one pass per card).
  const choicesOf = { anthropic: choicesByAssistant(anthropicModels), openai: choicesByAssistant(openaiModels), openrouter: choicesByAssistant(openrouterModels) }
  function menuChoices(id: LocalAssistant, facts: Record<Provider, Choice[]>) {
    return Object.fromEntries(APIS.map((provider) => [provider, choicesOf[provider] ? choicesOf[provider]?.[id] ?? [] : facts[provider]])) as Record<Provider, Choice[]>
  }
  function menuDefaults(id: LocalAssistant, choices: Record<Provider, Choice[]>) {
    const profile = id === "blockCreator" ? BLOCK_CREATOR_PROFILES[0] : ASSISTANT_PROFILES[id][0]
    return Object.fromEntries(APIS.map((provider) => [provider, defaultTupleFor(provider, profile, choices[provider])])) as Assistant["defaults"]
  }
  if (status === undefined && statusQuery.error) {
    // As Settings › General: the heading stays, the local error sits below it.
    // The error stays while Try again runs (useResilientQuery).
    return (
      <div className="flex flex-col gap-6">
        <PinnedPageHeader title={t("title")} subtitle={t("description")} />
        <div className="rounded-lg border bg-card p-6">
          <PartLoadError onRetry={statusQuery.retry} showChangesSafe={false} />
        </div>
      </div>
    )
  }
  // null: the AI module is off; the route shows its own AI-off state.
  if (status === undefined || status === null || (keys && creatorData === undefined && !creatorQuery.error)) return null

  const tools = localTools ? TOOLS : []
  const requestedTab = searchParams.get("tab")
  const requestedProvider = requestedTab && Object.hasOwn(PROVIDER_OF, requestedTab) ? PROVIDER_OF[requestedTab as TabId] : undefined
  // Old links to the removed overview still open a real provider panel.
  const tab: Tab = requestedTab === "providers" ? (tools.length ? "claude-code" : "anthropic-api")
    : requestedProvider && (!isTool(requestedProvider) || localTools) ? requestedTab as TabId : "assistants"

  const creatorChoices = creatorData && menuChoices("blockCreator", creatorData.choices)
  const creator = keys && creatorData && creatorChoices ? { data: { ...creatorData, choices: creatorChoices, defaults: menuDefaults("blockCreator", creatorChoices) }, keys } : undefined
  const assistants = status.assistants.filter((assistant) => assistant.available).map((assistant) => {
    const choices = menuChoices(assistant.id, assistant.choices)
    const defaults = menuDefaults(assistant.id, choices)
    return { ...assistant, choices, defaults, effective: assistant.usesDefault ? defaults[assistant.provider] ?? assistant.effective : assistant.effective }
  })
  const word = (provider: RowProvider) => statusWord(provider, status.connections, localTools)
  const problem = (provider: RowProvider) => {
    const value = word(provider)
    return value === "ready" ? undefined : value
  }
  const usable = (provider: RowProvider) => problem(provider) === undefined
  const creatorBase = creator && creatorBaseTuple(creator)
  const localRoute = (id: LocalAssistant): LocalDraft | null | undefined => (localTools ? (Object.hasOwn(localDrafts, id) ? localDrafts[id] : savedLocal[id]) : undefined)
  const setLocal = (id: LocalAssistant, choice: LocalDraft | null) => setLocalDrafts((current) => ({ ...current, [id]: choice }))
  const clearLocal = (id: LocalAssistant) => setLocalDrafts((current) => {
    const next = { ...current }
    delete next[id]
    return next
  })
  /** Restore a saved choice, else wait for the accepted menu to fill this
   *  card's tier. A running check must not fill from the previous menu. */
  const chooseTool = (id: LocalAssistant, tool: LocalToolEngine) => {
    // Leaving an API fill cancels its routing intent, preserving instructions.
    // Otherwise that abandoned fill would keep Save disabled under a local route.
    if (id === "blockCreator") {
      setCreatorDraft((current) => current?.fill && !current.tuple ? { tuple: creatorBase, instructions: current.instructions } : current)
    } else setDrafts((current) => {
      const draft = current[id]
      if (!draft?.fill || draft.tuple) return current
      const next = { ...current }
      if (draft.instructions !== undefined) next[id] = { instructions: draft.instructions }
      else delete next[id]
      return next
    })
    // A saved tool without a model is not a choice: it fills like a new one (review 10).
    const saved = savedLocal[id]?.engine === tool ? savedLocal[id] : undefined
    if (saved?.model) return clearLocal(id)
    setLocal(id, { engine: tool, model: "", effort: "", ...(usable(tool) ? { fill: true } : {}) })
  }
  /** Leaving a local tool for an API service removes the saved local choice. */
  const leaveTool = (id: LocalAssistant) => (savedLocal[id] ? setLocal(id, null) : clearLocal(id))
  const lists = (provider: Provider): ListsUpdated => {
    const at = status.catalogSync?.[provider].lastSuccessAt
    const sync = status.catalogSync?.[provider]
    return { at, justUpdated: updatedSinceRefresh(at, listsBefore?.[provider]) && (providerModels[provider] ?? []).some((model) => knownModels?.[provider] && !knownModels[provider]!.includes(model.model)), refreshing: refreshing === provider || sync?.status === "running", status: sync?.status, nextRefreshAt: sync?.nextRefreshAt, issue: sync?.issue, statusCode: sync?.statusCode, onRefresh: () => refreshLists(provider) }
  }
  const localLists = (tool: LocalToolEngine): ListsUpdated => {
    const facts = localTools?.tools.find((entry) => entry.tool === tool)
    const check = facts?.modelCheck
    return {
      at: facts?.lastSuccessAt === undefined ? check?.lastSuccessAt : Math.max(facts.lastSuccessAt, check?.lastSuccessAt ?? 0),
      justUpdated: check?.result === "found",
      status: check?.result === "failed" ? "failed" : undefined,
      refreshing: checkingLocalModels[tool] === true || facts?.running === true,
      nextRefreshAt: check?.nextRefreshAt,
      onRefresh: () => refreshLocalModels(tool),
    }
  }
  function refreshLocalModels(tool: LocalToolEngine) {
    if (checkingLocalModels[tool]) return
    setCheckingLocalModels((current) => ({ ...current, [tool]: true }))
    void checkLocalToolModels(tool).then((result) => {
      if (result.snapshot) acceptLocalCheck(tool, result.snapshot)
      // The status probe gave no answer (or the tool is not usable): nothing
      // was recorded, so say which check to run.
      if (result.outcome === "unavailable") toast.error(t("recovery.check", { provider: nameOf(t, tool) }))
      else if (!result.snapshot && result.outcome === "failed") toast.error(t("checks.localModelsFailed", { provider: nameOf(t, tool) }))
    }).catch(() => toast.error(t("checks.localModelsFailed", { provider: nameOf(t, tool) }))).finally(() => {
      setCheckingLocalModels((current) => ({ ...current, [tool]: false }))
    })
  }
  const toolChoices = (assistant: LocalAssistant, apiChoices: Record<Provider, Choice[]>) => {
    const all: Partial<Record<RowProvider, Choice[]>> = { ...apiChoices }
    if (localTools) for (const tool of TOOLS) all[tool] = localChoices(localTools, tool)
    return { all, providers: [...tools, ...APIS] as RowProvider[], hasDefault: (p: LocalToolEngine) => Boolean(localTools?.menus[p].defaults[assistant]) }
  }
  const shared = { problem, lists, totalModels: (provider: RowProvider) => isTool(provider) ? undefined : providerModels[provider]?.length,
    textAndImageModels: (provider: RowProvider) => isTool(provider) ? undefined : providerModels[provider]?.filter((row) => row.textAndImage && row.selectable).length, modelPending: (provider: RowProvider) => isTool(provider) ? checkingLocalModels[provider] === true || localTools?.tools.find((entry) => entry.tool === provider)?.modelsReady === false || localTools?.tools.find((entry) => entry.tool === provider)?.running === true : status.catalogSync?.[provider].status === "running" || status.catalogSync?.[provider].ready === false, connectionCode: (provider: RowProvider) => (status.connections.find((entry) => entry.provider === provider) as ConnectionDetails | undefined)?.statusCode }

  // The call only schedules the reads: each list says "Updated" once its own
  // read succeeds (its lastSuccessAt moves past the one seen at the click),
  // else Refresh stays.
  async function refreshLists(provider: Provider) {
    setKnownModels((current) => ({ ...current, [provider]: (providerModels[provider] ?? []).map((model) => model.model) }))
    setListsBefore((current) => ({ ...current, [provider]: status?.catalogSync?.[provider].lastSuccessAt ?? null }))
    setRefreshing(provider)
    try {
      await refreshCatalogs({ provider })
    } catch (error) {
      // The existing deployment-wide five-minute limit keeps the provider's
      // last successful check time visible; it is not a new failure.
      if (!isRateLimited(error)) toast.error(t("checks.localModelsFailed", { provider: nameInSentence(t, provider) }))
    } finally {
      setRefreshing(null)
    }
  }

  async function save() {
    // The button and handler share the same all-card guard: never persist
    // part of a provider-selection draft or clear its unresolved fill intent.
    if (fillPending) return
    const pending = Object.entries(drafts) as [Assistant["id"], Draft][]
    const pendingCreator = creatorDraft
    const pendingLocal = localDrafts
    const saveLocal = localTools?.save
    setSaving(true)
    try {
      for (const [id, draft] of pending) {
        const args: FunctionArgs<typeof api.cms.aiSettings.setAssistant> = { id }
        if (draft.tuple?.mode === "catalog") args.tuple = draft.tuple
        else if (draft.provider) args.provider = draft.provider
        if (draft.instructions !== undefined) args.instructions = draft.instructions
        await saveAssistant(args)
        setDrafts((current) => {
          if (current[id] !== draft) return current
          const next = { ...current }
          delete next[id]
          return next
        })
      }
      if (pendingCreator) {
        // Omitted routing preserves the saved tuple without revalidating it.
        const args: FunctionArgs<typeof api.cms.aiSettings.setBlockCreator> = {}
        if (pendingCreator.tuple?.mode === "catalog") args.tuple = pendingCreator.tuple
        else if (pendingCreator.provider) args.provider = pendingCreator.provider
        if (hasAiValue(pendingCreator.instructions)) args.instructions = pendingCreator.instructions
        await saveCreator(args)
        setCreatorDraft((current) => (current === pendingCreator ? undefined : current))
      }
      if (saveLocal && Object.keys(pendingLocal).length > 0) {
        // The local file on this computer: never Convex.
        setSavedLocal(await saveLocal(pendingLocal))
        setLocalDrafts((current) => (current === pendingLocal ? {} : current))
      }
      setSavedThisVisit((current) => [...new Set([...current, ...pending.map(([id]) => id), ...(pendingCreator ? ["blockCreator" as const] : []), ...Object.keys(pendingLocal) as LocalAssistant[]])])
      setJustSaved(true)
      setSaves((current) => current + 1)
    } catch {
      toast.error(t("saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  // Review 10: a card's first model comes from the provider's live list, never
  // from the status read's short list. Choosing the provider marks the draft
  // `fill`; once that list is read and not refreshing, a draft still without a
  // model takes its tier's model. The list arrives as a query result, not an
  // event, so this adjusts state while rendering (react.dev, "You Might Not
  // Need an Effect"); the condition clears itself.
  const listReady = (p: Provider) => providerModels[p] !== undefined && !shared.modelPending(p)
  const fills = assistants.flatMap(({ id, choices }) => {
    const draft = drafts[id]
    return draft?.fill && draft.provider && !draft.tuple && !localRoute(id) && listReady(draft.provider) ? [{ id, tuple: firstTuple(draft.provider, id, choices[draft.provider] ?? []) }] : []
  })
  if (fills.length > 0) setDrafts((current) => {
    const next = { ...current }
    for (const { id, tuple } of fills) if (next[id]?.fill && !next[id].tuple) next[id] = { ...next[id], fill: false, tuple }
    return next
  })
  if (creator && creatorDraft?.fill && creatorDraft.provider && !creatorDraft.tuple && !localRoute("blockCreator") && listReady(creatorDraft.provider)) {
    const tuple = firstTuple(creatorDraft.provider, "blockCreator", creator.data.choices[creatorDraft.provider] ?? [])
    setCreatorDraft((current) => current?.fill && !current.tuple ? { ...current, fill: false, tuple } : current)
  }
  // The same render-time adjustment for local menus: only the accepted snapshot
  // after checking/running ends may fill. Consume even an empty result once;
  // an explicit owner choice replaces the draft and therefore cancels its fill.
  if (localTools) {
    const localFills = (Object.entries(localDrafts) as [LocalAssistant, LocalDraft | null][]).flatMap(([id, draft]) =>
      draft?.fill && !draft.model && toolReady(localTools, draft.engine) && !shared.modelPending(draft.engine)
        ? [{ id, first: defaultModelFor(draft.engine, ASSISTANT_TIER[id], localChoices(localTools, draft.engine)) }] : [])
    if (localFills.length > 0) setLocalDrafts((current) => {
      const next = { ...current }
      for (const { id, first } of localFills) {
        const draft = next[id]
        if (draft?.fill && !draft.model) next[id] = first?.effort ? { engine: draft.engine, model: first.choice.model, effort: first.effort } : { engine: draft.engine, model: "", effort: "" }
      }
      return next
    })
  }

  // ---- The cards' data
  const cards = assistants.map((assistant) => {
    const { id } = assistant
    // Only an explicit model/provider/effort edit supplies a tuple to Save.
    // An instructions draft must not freeze and later persist an app default.
    const draft: Draft = drafts[id] ?? { instructions: assistant.instructions }
    const local = localRoute(id)
    const route: RowTuple = local ? localTuple(local) : draft.tuple ?? (draft.provider ? { mode: "catalog", provider: draft.provider, model: "" } : assistant.effective)
    const set = (patch: Partial<Draft>) => setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? draft), ...patch } }))
    const { all, providers } = toolChoices(id, assistant.choices)
    return (
      <AssistantCard key={id} id={id} title={t(`tasks.${id}.title`)} summary={t(`tasks.${id}.summary`)} route={route} providerRequired={!local && !draft.provider && !draft.tuple && assistant.providerRequired === true}
        saved={savedLocal[id] && localTools ? { route: localTuple(savedLocal[id]!), providerRequired: false } : { route: assistant.effective, providerRequired: assistant.providerRequired === true }} savedModelName={route.provider === assistant.effective.provider && route.model === assistant.effective.model ? assistant.effectiveName : undefined} choices={all} providers={providers} {...shared}
        // With the local tools (this computer), an API service stays selectable without a key, so the owner can leave a tool.
        selectDisabled={false}
        fillPending={Boolean(local?.fill || draft.fill && !draft.tuple)}
        onProvider={(p) => {
          if (isTool(p)) return chooseTool(id, p)
          leaveTool(id)
          // The saved choice for this service, else the assistant's default for it.
          // A saved provider without a model is not a choice: it fills like a new one.
          if (p === assistant.effective.provider && !assistant.providerRequired && (assistant.effective.model || !usable(p))) {
            if (drafts[id]) set({ tuple: assistant.effective })
          } else set({ provider: p, tuple: undefined, fill: usable(p) })
        }}
        onRoute={(next) => next.mode === "local" ? setLocal(id, { engine: next.provider, model: next.model, effort: next.reasoning.effort }) : set({ tuple: next })}
        effortLocked={false}
        instructions={<Instructions id={id} value={readAiValue(draft.instructions, "")} onChange={(instructions) => set({ instructions })}
          onReset={readAiValue(draft.instructions, "") !== aiDefaultOffers(locale).instructions[id] ? () => set({ instructions: aiDefaultOffers(locale).instructions[id] }) : undefined} />} />
    )
  })

  if (creator) {
    const { data, keys: fileKeys } = creator
    const local = localRoute("blockCreator")
    const instructions = creatorDraft ? creatorDraft.instructions : data.instructions
    const apiTuple = creatorDraft?.tuple ?? creatorBase
    const route: RowTuple = local ? localTuple(local) : creatorDraft?.provider && !creatorDraft.tuple ? { mode: "catalog", provider: creatorDraft.provider, model: "" } : apiTuple ?? { mode: "catalog", provider: "anthropic", model: "" }
    const set = (patch: Partial<CreatorDraft>) => setCreatorDraft((current) => ({ instructions, ...current, ...patch }))
    const { all, providers } = toolChoices("blockCreator", data.choices)
    const savedRoute: RowTuple = savedLocal.blockCreator && localTools ? localTuple(savedLocal.blockCreator) : creatorBase ?? { mode: "catalog", provider: "anthropic", model: "" }
    cards.push(
      <AssistantCard key="blockCreator" id="blockCreator" title={t("blockCreator.title")} summary={t("blockCreator.summary")} route={route} providerRequired={!local && !creatorDraft?.provider && !creatorDraft?.tuple && !data.provider && !data.tuple}
        saved={{ route: savedRoute, providerRequired: !(savedLocal.blockCreator && localTools) && !data.provider && !data.tuple,
          localKeyMissing: Boolean(((savedLocal.blockCreator && localTools) || data.provider || data.tuple) && !isTool(savedRoute.provider) && !fileKeys[savedRoute.provider as Provider] && !problem(savedRoute.provider)) }} savedModelName={data.catalog?.find((entry) => entry.provider === route.provider && entry.model === route.model)?.name} choices={all} providers={providers} {...shared}
        // The Block creator sends its requests with its own .env.local key, but it is ready only when the provider's
        // Convex connection works too: an API key's word is Not set up without the file key, else the connection's word.
        // Nothing records a refused file key, so it has no Invalid key.
        localKeyMissing={Boolean((local || creatorDraft?.provider || creatorDraft?.tuple || data.provider || data.tuple) && !isTool(route.provider) && !fileKeys[route.provider as Provider] && !problem(route.provider))}
        problem={(p) => isTool(p) ? problem(p) : fileKeys[p] ? problem(p) : "notSetUp"}
        selectDisabled={false}
        fillPending={Boolean(local?.fill || creatorDraft?.fill && !creatorDraft.tuple)}
        onProvider={(p) => {
          if (isTool(p)) return chooseTool("blockCreator", p)
          leaveTool("blockCreator")
          if (creatorBase && p === creatorBase.provider && (creatorBase.model || !(fileKeys[p] && usable(p)))) {
            if (creatorDraft) set({ tuple: creatorBase })
          } else set({ provider: p, tuple: undefined, fill: Boolean(fileKeys[p] && usable(p)) })
        }}
        onRoute={(next) => next.mode === "local" ? setLocal("blockCreator", { engine: next.provider, model: next.model, effort: next.reasoning.effort }) : set({ tuple: next })}
        effortLocked={false}
        // Empty means no instructions; a greyed default sentence read as a
        // disabled field (owner run, 2026-11-26) and is never sent.
        instructions={<Instructions id="blockCreator" value={readAiValue(instructions, "")} onChange={(value) => set({ instructions: value })}
          onReset={readAiValue(instructions, "") !== "" ? () => set({ instructions: "" }) : undefined} />} />
    )
  }

  const dirty = assistants.some((assistant) => drafts[assistant.id] !== undefined) || creatorDraft !== undefined || Object.keys(localDrafts).length > 0
  const fillPending = Object.values(drafts).some((draft) => draft?.fill && !draft.tuple)
    || Boolean(creatorDraft?.fill && !creatorDraft.tuple) || Object.values(localDrafts).some((draft) => draft?.fill)
  const savedAssistants = assistants.filter((assistant) => (!assistant.providerRequired && (savedThisVisit.includes(assistant.id) || assistant.saved)) || savedLocal[assistant.id]).map((assistant) => [t(`tasks.${assistant.id}.title`), localTools && savedLocal[assistant.id] ? savedLocal[assistant.id]!.engine : assistant.effective.provider] as [string, RowProvider])
  const savedProvider: [string, RowProvider | undefined][] = [
    ...savedAssistants,
    ...(creator && (savedThisVisit.includes("blockCreator") || (creator.data as CreatorData & {saved?: boolean}).saved || savedLocal.blockCreator) ? [[t("blockCreator.title"), (localTools && savedLocal.blockCreator?.engine) || creatorBase?.provider] as [string, RowProvider | undefined]] : []),
  ]
  const lastConnectedProvider = status.connections.find(connection => (connection as ConnectionDetails).everConnected)?.provider
  const paneProvider = tab === "assistants" ? undefined : PROVIDER_OF[tab]
  const paneModels = (provider: RowProvider): Choice[] => {
    if (isTool(provider)) return localChoices(localTools!, provider)
    if (providerModels[provider]) return providerModels[provider]!
    const seen = new Map<string, Choice>()
    for (const list of [...assistants.map((assistant) => assistant.choices[provider]), creator?.data.choices[provider] ?? []])
      for (const model of list) if (!seen.has(model.model)) seen.set(model.model, model)
    return [...seen.values()]
  }
  return (
    <section aria-labelledby="ai-title" aria-describedby="ai-description" className="flex h-[calc(100dvh-3rem)] min-h-0 flex-col gap-6">
      {/* As in PageEditor, identity and actions have separate rows. The action
          row stays clear of the shared fixed development-instance chip. */}
      <header data-testid="ai-header" className="flex shrink-0 flex-col items-stretch gap-3 border-b bg-background pb-3">
        <h1 id="ai-title" className="text-2xl font-semibold">{t("title")}</h1>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty && !saving && <span id="ai-unsaved" data-testid="ai-unsaved" className="text-xs text-amber-600">{t("unsavedChanges")}</span>}
          <span role="status" data-testid="ai-saved" className="inline-flex items-center gap-1 text-xs text-muted-foreground">{justSaved && !dirty ? <><Check aria-hidden className="size-3.5" />{t("saved")}</> : ""}</span>
          <Button disabled={!dirty || saving || fillPending} aria-describedby={dirty && !saving ? "ai-unsaved" : undefined} onClick={save}><Check aria-hidden /> {t("save")}</Button>
        </div>
        <Description id="ai-description">{t("description")}</Description>
      </header>
      {failedQueries.length > 0 && <PartLoadError onRetry={() => failedQueries.forEach((query) => query.retry())} showChangesSafe={dirty} />}
      <div data-testid="ai-scroller" className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto pb-20 lg:flex-row lg:gap-0">
        <Rail tab={tab} tools={tools} word={word} />
        <div className="min-w-0 flex-1 lg:pl-6" data-testid="ai-pane">
          {paneProvider ? (
            <ProviderPane key={paneProvider} provider={paneProvider} status={status} localTools={localTools} localKeys={keys} models={paneModels(paneProvider)}
              usedBy={savedProvider.filter(([, provider]) => provider === paneProvider).map(([name]) => name)}
              lists={isTool(paneProvider) ? localLists(paneProvider) : lists(paneProvider)} knownModels={isTool(paneProvider) ? undefined : knownModels?.[paneProvider]} siteFolder={siteFolder} onLocalChecked={acceptLocalCheck} />
          ) : (
            <section aria-label={t("rail.assistants")} aria-describedby="assistants-description" className="space-y-4" data-testid="assistants">
              <Description id="assistants-description">{t(isLocal ? "assistantsLocal" : "assistantsLive")}</Description>
              {lastConnectedProvider && ![...tools, ...APIS].some(usable) && <p className="text-sm text-muted-foreground" data-testid="no-provider-connected">{t("checks.noneConnected")}{" "}<TabLink to={TAB_OF[lastConnectedProvider]} className={linkCls}>{t("checks.fixIn", { provider: nameOf(t, lastConnectedProvider) })}</TabLink></p>}
              {cards}

            </section>
          )}
        </div>
      </div>
    </section>
  )
}

/** "" means no instructions. */
type CreatorDraft = { tuple?: Tuple; provider?: Provider; instructions?: string; fill?: boolean }
/** `undefined`: unchanged; `null`: the assistant goes back to its API service. */
type LocalDraft = LocalToolChoice & { fill?: boolean }
type LocalDrafts = Partial<Record<LocalAssistant, LocalDraft | null>>

export function AiSettingsRoute({ isLocal, localKeys, localTools, siteFolder }: { isLocal: boolean; localKeys?: LocalProviderKeyPresence; localTools?: LocalToolsData; siteFolder: string }) {
  const t = useTranslations("settings.aiScreen")
  const gate = useModuleGate("ai")
  // Direct address while AI is off: only the notice (the Settings menu hides AI).
  if (gate.state === "off")
    return (
      <p data-testid="ai-off" className="text-sm">
        {t.rich("off", { link: (chunks) => <Link href="/admin/settings/modules" className={linkCls}>{chunks}</Link> })}
      </p>
    )
  return <OptionalModuleRoute moduleId="ai" title={t("title")} offNotice={t("offNotice")} errorText={t("errorTitle")} errorDescription={t("errorDescription")} retryLabel={t("retry")} needsSetup="render"><SettingsAiScreen isLocal={isLocal} localKeys={localKeys} localTools={localTools} siteFolder={siteFolder} /></OptionalModuleRoute>
}
