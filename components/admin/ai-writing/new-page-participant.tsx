"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"
import { useTranslations } from "next-intl"
import { Sparkles } from "lucide-react"
import { assistantProviderName, assistantTitleKey, localToolRecovery, type RecoveryAssistant } from "@/lib/assistant-readiness"
import { api } from "@/convex/_generated/api"
import type { ContentType } from "@/convex/lib/contentTypes"
import { adminContentTypeCapabilities } from "@/lib/admin/content-types"
import { Button } from "@/components/ui/button"
import { reportContainedModuleFailure } from "@/lib/modules/containment"
import { aiRecoveryAction, assistantRecovery, apiConnectionWord } from "../ai-connection-status"
import { useModuleGate } from "../admin-module-state-provider"
import type {
  AdminAiWritingNewPageHostProps,
  AdminAiWritingNewPageHostResult,
} from "../contributions/ai-writing"
import { OptionalContribution } from "../optional-contribution"
import {
  LocalRouteProvider,
  LocalToolElsewhereNotice,
  PageJobList,
  RunningJobNotice,
  focusPageJobCard,
  useWritingState,
} from "./page-jobs"
import { PageWizard, type WriteLocale } from "./page-wizard"

const NO_PARTICIPATION: AdminAiWritingNewPageHostResult = {
  busy: false,
  starterHeroControl: null,
  pageWizardControl: null,
}

const isWriteLocale = (code: string): code is WriteLocale =>
  code === "en" || code === "fr"

/**
 * Writing's New Page participant. The host only reads the AI module gate and
 * always renders the form at the same place; every AI read lives in the parts
 * below, mounted only while the module is on.
 */
export function NewPageWritingSlot({
  children,
  routeData,
  title,
  pageType,
  locale,
  isCreating,
  canCreateSelected,
}: AdminAiWritingNewPageHostProps) {
  const gate = useModuleGate("ai")
  const on = gate.state === "on" || gate.state === "needs_setup"
  const canCreateWithAi = adminContentTypeCapabilities(pageType).aiPageCreation
  // Set when the button was pressed while another page job runs.
  const [blocked, setBlocked] = useState(false)
  return (
    <LocalRouteProvider assistant="pageCreator" routeData={routeData.pageCreation}>
      {on && <WritingJobs />}
      {children(
        on
          ? {
              ...NO_PARTICIPATION,
              pageWizardControl: canCreateWithAi ? (
                <WritingControl
                  title={title}
                  pageType={pageType}
                  locale={locale}
                  isCreating={isCreating}
                  canCreateSelected={canCreateSelected}
                  onBlocked={setBlocked}
                />
              ) : null,
            }
          : { ...NO_PARTICIPATION, pageWizardControl: canCreateWithAi ? <WritingDisabledControl action="turnOn" href="/admin/settings/modules" /> : null }
      )}
      {on && blocked && (
        <WritingRunningNotice onFollowed={() => setBlocked(false)} />
      )}
    </LocalRouteProvider>
  )
}

/** The job cards above the form, contained so a failure never breaks the form. */
function WritingJobs() {
  const t = useTranslations("pages.aiWrite")
  const tShell = useTranslations("shell")
  const { status, ready, runsLocally, writeJobs } = useWritingState()
  useEffect(() => {
    if (status instanceof Error)
      reportContainedModuleFailure("ai", "admin.contribution", status)
  }, [status])
  // A local job's card shows on every device; it needs no API connection. A
  // job that exists keeps its card when Writing moves to a service that is not
  // set up: only a new job needs one.
  const hasJobs = writeJobs.length > 0
  if (!ready && !runsLocally && !hasJobs) return null
  return (
    <OptionalContribution
      moduleId="ai"
      slot="admin.ai-writing"
      readyWithoutSetup={runsLocally || hasJobs}
      fallbackText={tShell("modulesUnavailable")}
      finishSetup={{ href: "/admin/settings/ai", label: t("settingsLink") }}
    >
      <PageJobList />
    </OptionalContribution>
  )
}

export function ApiKeyNotice({
  assistant,
  connection,
  providerRequired = false,
  modelRequired = false,
  localTool,
  localStatus,
  localModelsReady,
}: {
  /** The assistant this notice is for; the text names it. */
  assistant: RecoveryAssistant
  providerRequired?: boolean
  modelRequired?: boolean
  localTool?: "claude" | "codex"
  localStatus?: string
  localModelsReady?: boolean
  connection: ReturnType<typeof useWritingState>["connection"]
}) {
  const t = useTranslations("settings.aiScreen")
  const provider = localTool ?? connection?.provider ?? "anthropic"
  const recovery = localTool ? localToolRecovery(localTool, { status: localStatus ?? "unchecked", modelsReady: localModelsReady === true })
    : assistantRecovery({ assistant, provider, word: apiConnectionWord(connection), providerRequired, modelRequired })
  return <p data-testid="api-key-notice"><Link data-testid="ai-settings-link" className="text-sm font-medium text-amber-700 underline underline-offset-4 dark:text-amber-300" href={recovery.href}>{t(`recovery.${recovery.action}`, { provider: t(`names.${assistantProviderName(recovery.provider)}`), assistant: t(assistantTitleKey(assistant)) })}</Link></p>
}

const writeLanguages = (enabledLocales: readonly string[] | undefined) =>
  (enabledLocales ?? []).filter(isWriteLocale)

/** Same disabled button + visible action pattern as AiAddBlockEntry. */
function WritingDisabledControl({ action, href, provider = "" }: { action: ReturnType<typeof aiRecoveryAction> | "turnOn" | "localComputer" | "chooseProvider"; href: string; provider?: string }) {
  const t = useTranslations("pages.aiWrite")
  const tScreen = useTranslations("settings.aiScreen")
  // This control is the Page creator's: its recovery names it. The button's
  // name stays its visible text; the full reason is its description and the
  // visible link beside it (F6: no reason squeezed into the button name).
  const reason = tScreen(`recovery.${action}`, { provider, assistant: tScreen(assistantTitleKey("pageCreator")) })
  const reasonId = "writing-disabled-reason"
  return <span className="inline-flex flex-wrap items-center gap-3">
    <button type="button" disabled aria-describedby={reasonId} className="inline-flex items-center gap-1.5 rounded-md border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"><Sparkles aria-hidden className="size-4" />{t("button")}</button>
    <Link id={reasonId} data-testid="writing-finish-setup" href={href} className="text-sm font-medium text-amber-700 underline underline-offset-4 dark:text-amber-300">{reason}</Link>
  </span>
}

/** The Page creator button and its wizard, in the form's button row. */
function WritingControl({
  title,
  pageType,
  locale,
  isCreating,
  canCreateSelected,
  onBlocked,
}: {
  title: string
  pageType: ContentType
  locale: string
  isCreating: boolean
  canCreateSelected: boolean
  onBlocked: (blocked: boolean) => void
}) {
  const t = useTranslations("pages.aiWrite")
  const names = useTranslations("settings.aiScreen.names")
  const { ready, active, connection, localTool, localStatus, localModelsReady, noModel, noProvider, elsewhere } = useWritingState()
  const siteConfig = useQuery(api.cms.settings.getSiteConfig)
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState(0)
  // The wizard closes when Writing stops being ready.
  if (open && !ready) setOpen(false)
  // The descriptor owns type eligibility; jobs currently support English and French.
  const languages = writeLanguages(siteConfig?.enabledLocales)
  if (!siteConfig || languages.length === 0) return null
  if (!ready) {
    const toolWord = localStatus === "signed-out" ? "signedOut" : localStatus === "not-installed" ? "notInstalled" : localStatus === "identity-changed" ? "identityChanged" : localStatus === "check-failed" || localStatus === "unknown" ? "checkFailed" : localStatus === "plan" || localStatus === "api-key" ? undefined : "notChecked"
    const word = localTool ? toolWord : apiConnectionWord(connection)
    const recovery = assistantRecovery({ assistant: "pageCreator", word, provider: localTool ?? connection?.provider ?? "anthropic", providerRequired: noProvider, modelRequired: noModel, modelsPending: localModelsReady === false, elsewhere })
    const provider = names(localTool === "claude" ? "claude-code" : localTool === "codex" ? "codex" : `${connection?.provider ?? "anthropic"}-api`)
    return <WritingDisabledControl action={recovery.action} provider={provider} href={recovery.href} />
  }
  const initialLocale =
    languages.find((code) => code === locale) ?? languages[0]!
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (active) {
              onBlocked(true)
              return
            }
            onBlocked(false)
            setSession((current) => current + 1)
            setOpen(true)
          }}
          disabled={isCreating || !canCreateSelected}
          className="inline-flex items-center gap-1.5 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles className="size-4" />
          {t("button")}
        </button>
      </span>
      <PageWizard
        key={session}
        open={open}
        onOpenChange={setOpen}
        languages={languages}
        initialLocale={initialLocale}
        defaultLocale={siteConfig.defaultLocale}
        initialTitle={title}
        pageType={pageType}
      />
    </>
  )
}

/** The running-job notice on its own line under the form. */
function WritingRunningNotice({ onFollowed }: { onFollowed: () => void }) {
  const { ready, active } = useWritingState()
  if (!ready || !active) return null
  return (
    <RunningJobNotice
      active={active}
      onFollow={(jobId) => {
        onFollowed()
        focusPageJobCard(jobId)
      }}
    />
  )
}
