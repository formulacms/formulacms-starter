"use client"

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { useMutation, useQueries } from "convex/react"
import { ConvexError } from "convex/values"
import type { FunctionReturnType } from "convex/server"
import { useRouter } from "next/navigation"
import { useFormatter, useLocale, useNow, useTranslations } from "next-intl"
import { toast } from "@/lib/toast"
import { Check, CircleAlert, Clock, Loader2, RotateCcw, X } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { resumeLocalPageJob } from "@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions"
import type { AdminContributionRouteData } from "../contributions/types"
import { AmberNotice } from "@/components/admin/amber-notice"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useConfirm } from "@/components/providers/confirm-provider"
import { getLocaleLabel } from "@/lib/i18n/config"
import { formatLocalDayAndTime } from "@/lib/i18n/local-date-format"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { isUnavailableModelError } from "@/lib/i18n/caught-error"
import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import type { Block } from "@/convex/lib/blocks"
import { resolveChecklistTarget } from "../page-editor/lib/checklist-target-label"
import { blockChecklistItems, translateChecklistItem } from "../page-editor/lib/checklist"
import type { PrePublishChecklistItem } from "../page-editor/lib/types"
import { cn } from "@/lib/utils"
import { useResilientQuery } from "../use-resilient-query"

// `status` is null while the AI module is off: treated as not loaded.
type AiStatus = NonNullable<FunctionReturnType<typeof api.cms.aiSettings.status>>
export type PageJob = FunctionReturnType<
  typeof api.cms.aiJobs.pageJobProgress
>[number]
type PageJobResult = FunctionReturnType<typeof api.cms.aiJobs.pageJobResult>

// useQueries memoizes its subscription on the request object's identity, and
// the React Compiler does not memoize every component (it skips some
// statements), so each request below is created once, never per render.
const STATUS_REQUEST = {
  // The settings carry each assistant's local tool marker.
  settings: { query: api.cms.settings.getSettings, args: {} },
}
const JOBS_REQUEST = {
  jobs: { query: api.cms.aiJobs.pageJobProgress, args: {} },
}

export const isActive = (job: PageJob) =>
  job.state === "running" || job.state === "canceling"

/** The deadline line turns amber this close to `expiresAt`. */
const DEADLINE_WARNING_MS = 48 * 60 * 60 * 1000

/** DOM id of a job card, so the running-job link can scroll to it. */
export const pageJobCardId = (jobId: string) => `ai-page-job-${jobId}`

/** Focus a job card on this page; false when it is not shown here. */
export function focusPageJobCard(jobId: string): boolean {
  const card = document.getElementById(pageJobCardId(jobId))
  if (!card) return false
  card.scrollIntoView({ block: "center" })
  card.focus()
  return true
}

/** Where the running-job link leads for a job not shown on this screen. */
const pageJobHref = (job: PageJob) =>
  `${job.kind === "write" ? "/admin/pages/new" : `/admin/pages/${job.pageId}?locale=${encodeURIComponent(job.locale)}`}#${pageJobCardId(job.jobId)}`

type PageAssistant = Extract<AiStatus["assistants"][number]["id"], "pageCreator" | "translation">
type LocalEngine = "claude" | "codex"
/**
 * Where an assistant's local tool route stands for this browser, from the
 * server's route data: `here` is the owner on the computer that runs
 * formulacms, and `engine` the local tool chosen there (null: its API service).
 * Not `here`: another device, or the live site.
 */
type LocalRoute = { readonly here: boolean; readonly engine: LocalEngine | null; readonly ready?: boolean; readonly status?: string; readonly modelsReady?: boolean; readonly modelRequired?: boolean }
const ELSEWHERE: LocalRoute = { here: false, engine: null }
const LocalRouteContext = createContext<Partial<Record<PageAssistant, LocalRoute>>>({})

/** Reads a slot's route data (`loadLocalToolEngine`); anything else is elsewhere. */
export function localRouteOf(routeData: AdminContributionRouteData | undefined): LocalRoute {
  if (!routeData || typeof routeData !== "object" || !("engine" in routeData)) return ELSEWHERE
  const engine = routeData.engine
  return { here: true, engine: engine === "claude" || engine === "codex" ? engine : null, ...(typeof routeData.ready === "boolean" ? { ready: routeData.ready } : {}), ...(typeof routeData.status === "string" ? { status: routeData.status } : {}), ...(typeof routeData.modelsReady === "boolean" ? { modelsReady: routeData.modelsReady } : {}), ...(typeof routeData.modelRequired === "boolean" ? { modelRequired: routeData.modelRequired } : {}) }
}

/** Gives the page job parts below the assistant's local route. */
export function LocalRouteProvider({
  assistant,
  routeData,
  children,
}: {
  assistant: PageAssistant
  routeData: AdminContributionRouteData | undefined
  children: ReactNode
}) {
  const outer = useContext(LocalRouteContext)
  return (
    <LocalRouteContext.Provider value={{ ...outer, [assistant]: localRouteOf(routeData) }}>
      {children}
    </LocalRouteContext.Provider>
  )
}

const useLocalRoute = (assistant: PageAssistant) =>
  useContext(LocalRouteContext)[assistant] ?? ELSEWHERE

/**
 * One assistant's readiness and the owner's unreviewed page jobs. Both reads
 * return an Error value instead of throwing, so a failing AI read never breaks
 * the host. Jobs are read whatever the assistant's current setup: a job that
 * exists keeps its card (Resume, Dismiss, review) after the owner chooses
 * another service in Settings › AI. Only starting a new job needs `ready`.
 *
 * A local tool chosen on this computer makes the assistant ready without an
 * API connection (`localTool`). While the Convex marker says the assistant
 * runs with a local tool, its API service is not used: on another device it is
 * not ready, and `elsewhere` asks for the computer that runs formulacms.
 * A null status (AI is off) wins over both, as in Help: not ready, no local
 * tool and not loaded (its consumers then render nothing); jobs still read.
 */
export function usePageJobState(assistant: PageAssistant) {
  const route = useLocalRoute(assistant)
  // Read through useResilientQuery like Settings › AI, so its "Try again"
  // drops this subscription too and the Convex client runs the query again.
  const statusQuery = useResilientQuery(api.cms.aiSettings.status, {})
  const status: AiStatus | Error | null | undefined = statusQuery.error ?? statusQuery.data
  const { settings } = useQueries(STATUS_REQUEST) as {
    settings?: FunctionReturnType<typeof api.cms.settings.getSettings> | Error
  }
  const loaded = status instanceof Error || status === null ? undefined : status
  const writing = loaded?.assistants.find((entry) => entry.id === assistant)
  const off = status === null
  const marked =
    !off &&
    !(settings instanceof Error) &&
    settings?.aiRuntime?.assistants?.[assistant]?.localTool === true
  const localTool = route.here && !off ? (route.engine ?? undefined) : undefined
  const catalogReady = writing && loaded?.catalogSync?.[writing.provider]?.ready
  const apiOffered = assistant !== "pageCreator" || writing?.apiTupleOffered === true
  const ready = (localTool !== undefined && route.ready === true && !route.modelRequired) || (writing?.ready === true && apiOffered && catalogReady !== false && !marked && localTool === undefined)
  const { jobs } = useQueries(JOBS_REQUEST) as {
    jobs?: PageJob[] | Error
  }
  const rows = Array.isArray(jobs) ? jobs : []
  return {
    status,
    loaded: loaded !== undefined || localTool !== undefined,
    ready,
    /** The local tool that runs this assistant for this browser. */
    localTool,
    localStatus: route.status,
    localModelsReady: localTool ? route.modelsReady : catalogReady,
    noModel: localTool ? route.modelRequired === true : writing?.modelRequired === true,
    noProvider: !localTool && !marked && writing?.providerRequired === true,
    /** It runs with a local tool, here or on the computer that runs formulacms. */
    runsLocally: localTool !== undefined || marked,
    /** It runs with a local tool, and this browser is not where it runs. */
    elsewhere: marked && localTool === undefined,
    connection: loaded?.connections.find(
      (entry) => entry.provider === writing?.provider
    ),
    jobs,
    writeJobs: rows.filter((job) => job.kind === "write"),
    translationJobs: rows.filter((job) => job.kind === "translation"),
    /** Any job of this owner that is running or canceling, of any kind. */
    active: rows.find(isActive),
  }
}

/**
 * A refusal meaning the assistant runs with a local tool that this browser
 * cannot use: Convex refuses its API run (a tab opened before the change), or
 * the local action refuses another device.
 */
export const runsElsewhere = (error: unknown) =>
  error instanceof ConvexError &&
  (error.data === "AI_ASSISTANT_RUNS_ON_LOCAL_TOOL" ||
    error.data === "LOCAL_TOOL_OTHER_DEVICE")

/**
 * "Writing runs with a local tool. … Settings › AI." for a browser that is not
 * on the computer that runs formulacms. "Settings › AI" is a link.
 */
export function LocalToolElsewhereNotice({
  messages,
}: {
  messages: "pages.aiWrite" | "pages.aiTranslate" | "help"
}) {
  const t = useTranslations(messages)
  return (
    <AmberNotice testId="local-tool-elsewhere">
      {t.rich("localElsewhere", {
        link: (chunks) => (
          <Link href="/admin/settings/ai" className="font-medium underline underline-offset-4">
            {chunks}
          </Link>
        ),
      })}
    </AmberNotice>
  )
}

/** Writing readiness and the owner's unreviewed page jobs (see `usePageJobState`). */
export function useWritingState() {
  return usePageJobState("pageCreator")
}

/** The bar of the prototype (`SpendBar`, job tone). */
function SavedBar({
  value,
  total,
  complete,
  label,
}: {
  value: number
  total: number
  complete: boolean
  label: string
}) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full transition-all",
          complete ? "bg-emerald-700 dark:bg-emerald-400" : "bg-primary"
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

/** One Dismiss for the card and the review list; the backend decides the wording. */
function useDismiss(job: PageJob, onFinish?: () => void) {
  const t = useTranslations("pages.aiWrite")
  const tTranslate = useTranslations("pages.aiTranslate")
  const confirm = useConfirm()
  const dismiss = useMutation(api.cms.aiJobs.dismissPageJob)
  const displayError = useCaughtError()
  return async () => {
    const trash = job.dismissMovesPageToTrash
    const ok = await confirm(
      job.kind === "translation"
        ? {
            title: tTranslate("dismiss.title"),
            description: tTranslate("dismiss.description"),
            confirmText: t("dismiss.confirm"),
          }
        : {
            title: t("dismiss.title"),
            description: trash
              ? t("dismiss.movesToTrash", { title: job.title })
              : t("dismiss.staysInPages", { title: job.title }),
            confirmText: trash
              ? t("dismiss.confirmTrash")
              : t("dismiss.confirm"),
          }
    )
    if (!ok) return
    // .catch, not try: the React Compiler skips a try holding `?.` or `? :`.
    const outcome = await dismiss({ jobId: job.jobId }).catch(
      (error: unknown) => {
        toast.error(displayError(error, t("job.actionFailed")))
        return null
      }
    )
    if (!outcome) return
    onFinish?.()
    toast(
      outcome.pageMovedToTrash
        ? t("dismiss.movedToTrash")
        : t("dismiss.dismissed")
    )
  }
}

/**
 * A page job card, shared by New Page, the wizard's running view and the page
 * editor. `onFinish` closes the wizard after Accept or a confirmed Dismiss;
 * `anchored` marks the copy that the running-job link scrolls to. A
 * translation job's review list comes from `renderReview`. `reviewActions`
 * is the wizard's fixed footer: the Write review's buttons and save error
 * render there, so they stay in view while the blocks scroll.
 */
export function PageJobCard({
  job,
  otherJobActive,
  onFinish,
  anchored = false,
  renderReview,
  reviewActions,
}: {
  job: PageJob
  otherJobActive: boolean
  onFinish?: () => void
  anchored?: boolean
  renderReview?: (job: PageJob, dismiss: () => Promise<void>) => ReactNode
  reviewActions?: HTMLElement | null
}) {
  const t = useTranslations("pages.aiWrite.job")
  const tTranslate = useTranslations("pages.aiTranslate.job")
  const tTools = useTranslations("settings.aiScreen.local.tools")
  const recovery = useTranslations("settings.aiScreen.recovery")
  const translation = job.kind === "translation"
  const displayError = useCaughtError()
  const cancel = useMutation(api.cms.aiJobs.cancelPageJob)
  const resumeApiJob = useMutation(api.cms.aiJobs.resumePageJob)
  // A local job resumes only on the computer that runs formulacms.
  const here = useLocalRoute(translation ? "translation" : "pageCreator").here
  const resume = async () => {
    if (!job.localTool) return resumeApiJob({ jobId: job.jobId })
    const outcome = await resumeLocalPageJob(job.jobId, job.kind)
    // Another device: the notice under the buttons already says why.
    if (!outcome.ok && outcome.refusal !== "LOCAL_TOOL_OTHER_DEVICE")
      throw new ConvexError(outcome.recovery ? { code: outcome.refusal, recovery: outcome.recovery } : outcome.refusal)
  }
  const dismiss = useDismiss(job, onFinish)
  const [reviewOpen, setReviewOpen] = useState(false)
  const busy = isActive(job)
  // The running-job link may arrive from another screen with this card's id.
  useEffect(() => {
    if (anchored && window.location.hash === `#${pageJobCardId(job.jobId)}`)
      focusPageJobCard(job.jobId)
  }, [anchored, job.jobId])
  const saved = job.units.filter((unit) => unit.state === "saved").length
  // `capped` cannot happen while the cap is off; it reads exactly like `failed`.
  const stopped =
    job.state === "canceled" || job.state === "failed" || job.state === "capped"
  const stateStatus = {
    running: t("running"),
    canceling: t("canceling"),
    canceled: t("canceled"),
    failed: t("failed"),
    capped: t("failed"),
    done: t("done"),
    expired: t("expired"),
  }[job.state]
  // A local job that failed for a known reason says it in place of "Failed";
  // only a failed job offers Resume, so no other state shows that text. Its
  // text says to choose Resume, so a job the server will not resume keeps "Failed".
  const failed = job.state === "failed"
  const status =
    failed && job.canResume && job.stopDetail === "local-app-stopped" ? t("localStopped") : stateStatus
  // When the 7-day expiry deletes what waits: a done job's result, or a
  // stopped job's saved blocks or translation (Resume ends then). Amber in the
  // last 48 hours. When the server refuses Resume, the line keeps only the expiry.
  const format = useFormatter()
  const now = useNow({ updateInterval: 60_000 })
  const due = formatLocalDayAndTime(format, job.expiresAt)
  const deadline =
    job.state === "done"
      ? translation
        ? tTranslate("reviewBefore", due)
        : t("reviewBefore", due)
      : stopped && saved > 0
        ? translation
          ? tTranslate(job.canResume ? "resumeBefore" : "deletedOn", due)
          : t(job.canResume ? "resumeBefore" : "deletedOn", due)
        : null
  const deadlineSoon = job.expiresAt - now.getTime() <= DEADLINE_WARNING_MS
  // The server says why Resume would refuse (the AI key is gone); the card
  // shows the fix next to the disabled button, as the Start control does.
  const resumeBlocked = job.resumeBlockedBy === "ai_not_ready"
  const resumeReasonId = useId()

  async function act(work: () => Promise<unknown>) {
    try {
      await work()
    } catch (error) {
      toast.error(isUnavailableModelError(error) ? <>{displayError(error, t("actionFailed"))} · <Link href="/admin/settings/ai?tab=assistants" className="underline underline-offset-4">{recovery("chooseModelShort")}</Link></> : displayError(error, t("actionFailed")))
    }
  }

  function unitStatus(unit: PageJob["units"][number]) {
    if (unit.state === "saved")
      return unit.reused ? t("unitReused") : t("unitSaved")
    if (job.failedIndex === unit.index) return t("unitFailed")
    if (unit.state === "inProgress") return t("unitInProgress")
    return t("unitWaiting")
  }

  return (
    <>
      <section
        id={anchored ? pageJobCardId(job.jobId) : undefined}
        tabIndex={anchored ? -1 : undefined}
        data-testid="job-progress"
        data-job-id={job.jobId}
        data-state={job.state}
        className="flex flex-col gap-3 rounded-md border p-3 text-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-medium" role="status">
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : job.state === "done" ? (
              <Check className="size-4" aria-hidden />
            ) : (
              <CircleAlert className="size-4" aria-hidden />
            )}
            {status}
          </h3>
        </div>
        <p data-testid="job-count">
          {translation
            ? tTranslate("count", { saved, total: job.units.length })
            : t("count", { saved, total: job.units.length })}
        </p>
        <SavedBar
          value={saved}
          total={job.units.length}
          complete={job.state === "done"}
          label={t("savedUnits")}
        />
        {job.localTool && busy && (
          <p data-testid="local-running" className="text-muted-foreground">
            {t("localRunning", { tool: tTools(job.localTool.engine) })}
          </p>
        )}
        {job.reusedCount > 0 && (
          <p
            data-testid="reused"
            className="flex items-center gap-2 text-muted-foreground"
          >
            <RotateCcw className="size-4" aria-hidden />
            {t("reused", { count: job.reusedCount })}
          </p>
        )}
        {job.state !== "expired" && (
          <ol
            aria-label={t("savedResults")}
            className="max-h-40 overflow-auto rounded-md border text-xs"
          >
            {job.units.map((unit) => (
              <li
                key={unit.index}
                className="flex items-center gap-2 border-b px-2 py-1.5 last:border-0"
                data-testid="job-unit"
                data-saved={unit.state === "saved"}
              >
                {unit.state === "saved" ? (
                  <Check className="size-3.5 shrink-0" aria-hidden />
                ) : job.failedIndex === unit.index ? (
                  <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <Clock className="size-3.5 shrink-0" aria-hidden />
                )}
                <span className="flex-1">
                  {translation
                    ? tTranslate("unit", { number: unit.index + 1 })
                    : t("unit", {
                        number: unit.index + 1,
                        purpose: unit.purpose ?? "",
                      })}
                </span>
                <span>{unitStatus(unit)}</span>
              </li>
            ))}
          </ol>
        )}
        {deadline &&
          (deadlineSoon ? (
            <AmberNotice testId="job-deadline">{deadline}</AmberNotice>
          ) : (
            <p data-testid="job-deadline" className="text-muted-foreground">
              {deadline}
            </p>
          ))}
        <div className="flex flex-wrap items-center gap-2">
          {busy && (
            <Button
              data-testid="cancel-job"
              variant="outline"
              disabled={job.state === "canceling"}
              onClick={() => act(() => cancel({ jobId: job.jobId }))}
            >
              <X />
              {t("cancel")}
            </Button>
          )}
          {stopped && (
            <Button
              data-testid="resume-job"
              disabled={otherJobActive || resumeBlocked || !job.canResume}
              aria-describedby={resumeBlocked ? resumeReasonId : undefined}
              onClick={() => act(resume)}
            >
              <RotateCcw />
              {t("resume")}
            </Button>
          )}
          {(stopped || job.state === "expired") && (
            <Button
              variant="outline"
              data-testid="dismiss-job"
              onClick={dismiss}
            >
              <X />
              {t("dismiss")}
            </Button>
          )}
          {job.state === "done" && (
            <Button
              data-testid={
                translation ? "review-translation" : "review-sections"
              }
              aria-expanded={reviewOpen}
              onClick={() => setReviewOpen((open) => !open)}
            >
              {translation
                ? tTranslate("reviewTranslation")
                : t("reviewSections")}
            </Button>
          )}
        </div>
        {stopped && resumeBlocked && (
          <p>
            <Link
              id={resumeReasonId}
              data-testid="resume-finish-setup"
              href="/admin/settings/ai"
              className="text-sm font-medium text-amber-700 underline underline-offset-4 dark:text-amber-300"
            >
              {t("resumeNeedsKey")}
            </Link>
          </p>
        )}
        {job.localTool && stopped && !here && job.canResume && (
          <AmberNotice testId="local-resume-elsewhere">
            {t("localResumeElsewhere")}
          </AmberNotice>
        )}
      </section>
      {job.state === "done" &&
        reviewOpen &&
        (translation ? (
          renderReview?.(job, dismiss)
        ) : (
          <ReviewList
            key={job.jobId}
            job={job}
            dismiss={dismiss}
            onFinish={onFinish}
            actionsContainer={reviewActions}
          />
        ))}
    </>
  )
}

function reviewGapItems(block: Block | undefined, locale: string): PrePublishChecklistItem[] {
  // The editor's own mapping: a grey box is a warning, not a blocker. Only the
  // publication checklist names an empty optional field.
  return block ? blockChecklistItems(block, locale).filter((item) => item.code !== "optional_empty") : []
}

function ReviewList({
  job,
  dismiss,
  onFinish,
  actionsContainer,
}: {
  job: PageJob
  dismiss: () => Promise<void>
  onFinish?: () => void
  actionsContainer?: HTMLElement | null
}) {
  const t = useTranslations("pages.aiWrite.review")
  const caught = useTranslations("caughtErrors")
  const metadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const checklistText = useTranslations("editor.prePublish.items")
  const displayError = useCaughtError()
  const router = useRouter()
  const id = useId()
  const headingId = useId()
  const accept = useMutation(api.cms.aiJobs.acceptPageJob)
  // Error values, not throws: the job leaves review once accepted or dismissed.
  // Created once: the parent keys this list by job id (see STATUS_REQUEST).
  const [request] = useState(() => ({
    result: { query: api.cms.aiJobs.pageJobResult, args: { jobId: job.jobId } },
  }))
  const { result } = useQueries(request) as {
    result?: PageJobResult | Error
  }
  // Every section starts ticked; only the owner's unticks are kept.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  const [saving, setSaving] = useState(false)
  const [refusedSections, setRefusedSections] = useState<ReadonlySet<number>>(new Set())
  const [saveError, setSaveError] = useState<string | null>(null)
  if (result === undefined || result instanceof Error || result.closed) return null
  const sections = result.sections
  const jobLocale = result.locale
  const chosen = sections
    .filter((section) => !unticked.has(section.index))
    .map((section) => section.index)
    .sort((a, b) => a - b)

  function tick(index: number, checked: boolean) {
    setUnticked((current) => {
      const next = new Set(current)
      if (checked) next.delete(index)
      else next.add(index)
      return next
    })
  }

  async function acceptChosen() {
    setSaving(true)
    setSaveError(null)
    setRefusedSections(new Set())
    // .catch, not try: the React Compiler skips a try holding `?.` or `? :`.
    const saved = await accept({ jobId: job.jobId, chosen }).catch((error: unknown) => {
      const data: unknown = error instanceof ConvexError ? error.data : undefined
      if (data && typeof data === "object" && "code" in data &&
          data.code === "AI_JOB_REQUIRED_FIELDS_MISSING" && "gaps" in data && Array.isArray(data.gaps)) {
        setRefusedSections(new Set(sections.filter((section) =>
          (data.gaps as unknown[]).some((gap) => {
            if (gap === null || typeof gap !== "object") return false
            if ("blockId" in gap && typeof gap.blockId === "string" && gap.blockId.length > 0)
              return "block" in section && gap.blockId === section.block.id
            return "blockIndex" in gap && typeof gap.blockIndex === "number" &&
              Number.isInteger(gap.blockIndex) && gap.blockIndex >= 0 &&
              chosen[gap.blockIndex] === section.index
          })).map((section) => section.index)))
        const overflow = (data.gaps as unknown[]).find((gap): gap is { code: "list_overflow"; blockType: string } =>
          gap !== null && typeof gap === "object" && "code" in gap && gap.code === "list_overflow" &&
          "blockType" in gap && typeof gap.blockType === "string" && adminBlockMetadata(gap.blockType, adminLocale) !== undefined)
        // The translated name, from the same source as the review rows.
        const label = overflow && adminBlockMetadata(overflow.blockType, adminLocale)?.label
        if (label) {
          setSaveError(caught("aiJobRequiredFieldsMissing", { code: "list_overflow", block: label }))
          return null
        }
      }
      setSaveError(displayError(error, t("saveFailed")))
      return null
    })
    setSaving(false)
    if (!saved) {
      setSaveError((message) => message ?? t("saveFailed"))
      return
    }
    onFinish?.()
    toast.success(t("saved"))
    router.push(`/admin/pages/${saved.pageId}?locale=${encodeURIComponent(jobLocale)}`)
  }

  const actions = (
    <>
      {saveError && (
        <p
          role="alert"
          data-testid="save-error"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive"
        >
          {saveError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          data-testid="accept-chosen"
          disabled={chosen.length === 0 || saving}
          onClick={acceptChosen}
        >
          <Check />
          {t("acceptChosen", { count: chosen.length })}
        </Button>
        <Button variant="outline" data-testid="dismiss-all" onClick={dismiss}>
          <X />
          {t("dismissAll")}
        </Button>
      </div>
    </>
  )

  return (
    <section
      data-testid="review-list"
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-md border p-3 text-sm"
    >
      <div>
        <h3 id={headingId} className="font-medium">
          {t("heading")}
        </h3>
        <p data-testid="review-meta" className="text-muted-foreground">
          {t("meta", {
            title: result.title,
            language: getLocaleLabel(result.locale),
          })}
        </p>
      </div>
      <ul className="divide-y border-y">
        {sections.map((section) => {
          const blockLabel = adminBlockMetadata(section.blockType, adminLocale)?.label ?? section.blockType
          return (
          <li
            key={section.index}
            data-testid="review-row"
            data-invalid={refusedSections.has(section.index) || undefined}
            className="flex items-start gap-3 py-3"
          >
            <Checkbox
              id={`${id}-${section.index}`}
              checked={!unticked.has(section.index)}
              onCheckedChange={(value) => tick(section.index, value === true)}
              className="mt-0.5"
              aria-invalid={refusedSections.has(section.index) || undefined}
              // Two rows of one block type need distinct names (accessibility).
              aria-label={t("sectionChoice", { number: section.index + 1, block: blockLabel })}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor={`${id}-${section.index}`} className={cn(refusedSections.has(section.index) && "text-destructive")}>
                {blockLabel}
              </Label>
              <p className="text-muted-foreground">{section.purpose}</p>
              {reviewGapItems("block" in section ? section.block : undefined, result.locale).map((item) => {
                const target = resolveChecklistTarget(item, metadata, adminLocale, result.locale, checklistText("field"))
                const text = translateChecklistItem(item, checklistText, {
                  block: () => target.fieldLabel,
                  blockType: (type) => resolveChecklistTarget(
                    { ...item, field: undefined, params: { blockType: type } },
                    metadata, adminLocale, result.locale, checklistText("blockType")
                  ).label,
                })
                return <p key={item.field} data-testid="review-gap" className="break-words text-muted-foreground">{text}</p>
              })}
              {section.fields.map((field, index) => (
                <p key={index} data-testid="review-text">
                  {field.text}
                </p>
              ))}
            </div>
          </li>
          )
        })}
      </ul>
      {/* Without a container they stay inline, as on every other screen. */}
      {actionsContainer ? createPortal(actions, actionsContainer) : actions}
    </section>
  )
}

/**
 * "A page job is already running." with a link to that job's card: in place
 * when `shownHere` says the card is on this screen, else to the job's screen.
 */
export function RunningJobNotice({
  active,
  onFollow,
  shownHere = (job) => job.kind === "write",
}: {
  active: PageJob | undefined
  onFollow: (jobId: string) => void
  shownHere?: (job: PageJob) => boolean
}) {
  const t = useTranslations("pages.aiWrite")
  return (
    <div
      role="alert"
      data-testid="one-job"
      className="flex flex-wrap items-center gap-2 text-sm"
    >
      <CircleAlert className="size-4" aria-hidden />
      {t("runningNotice")}
      {active &&
        (shownHere(active) ? (
          <Button
            variant="link"
            data-testid="running-link"
            onClick={() => onFollow(active.jobId)}
          >
            {t("runningLink")}
          </Button>
        ) : (
          <Button variant="link" data-testid="running-link" asChild>
            <Link href={pageJobHref(active)}>{t("runningLink")}</Link>
          </Button>
        ))}
    </div>
  )
}

/** The cards above the New Page form: Write jobs only, in the returned order. */
export function PageJobList() {
  const { jobs, writeJobs, active } = useWritingState()
  // A refused read is shown by the surrounding contribution boundary.
  if (jobs instanceof Error) throw jobs
  if (writeJobs.length === 0) return null
  return (
    <div className="flex flex-col gap-3">
      {writeJobs.map((job) => (
        <PageJobCard
          key={job.jobId}
          job={job}
          otherJobActive={active !== undefined && active.jobId !== job.jobId}
          anchored
        />
      ))}
    </div>
  )
}
