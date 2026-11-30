import "server-only"

import { createElement, type ReactNode } from "react"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import { isLocalDevelopment } from "@/lib/assert-local-dev"
import type { LocalProviderKeyPresence } from "@/lib/local-api-keys"
import { localProviderKeyPresenceNow } from "@/lib/local-api-keys-file"
import { isLocalToolRequest } from "@/lib/local-request"
import { resolveBlockCreatorSelection } from "@/lib/blocks/authoring/creator-selection"
import { observeLocalToolModels, resolveLocalBlockCreatorReadiness } from "@/lib/ai/local-block-creator-readiness.server"
import { isApiTupleOffered } from "@/lib/ai/task-profiles"
import { AiSettingsRoute, type LocalToolsData } from "../ai-settings-screen"
import { moduleFailureState } from "../module-gate"

/** System-owned server contract for the direct Settings AI route body. */
export type AdminAiSettingsServerBinding = Readonly<{
  renderSettingsPage: (props: {
    isLocal: boolean
    /** Local development only: which local API keys exist (booleans). */
    localKeys?: LocalProviderKeyPresence
    /** A browser on this computer only: the local tools and their choices. */
    localTools?: LocalToolsData
  }) => ReactNode | Promise<ReactNode>
  /** The local tools for Settings › AI; `undefined` unless the owner, with
   *  the AI module on, asks from this computer in local development. */
  loadLocalTools: () => Promise<LocalToolsData | undefined>
  /** Whether the Block creator can run here; the Blocks list and Create
   *  block share it so they never disagree. */
  resolveBlockCreatorReady: () => Promise<boolean>
}>

// Same route and selection as the block-authoring server actions, so the
// Generate button never lies about whether the action can run. A local tool
// chosen for the Block creator in Settings › AI is ready for a browser on
// this computer only while its connection and saved model are ready (no API
// key needed); another device is not ready. Expected
// off/owner/local states return false; unexpected failures log only their code.
// The auth client and the route module load inside the read: they
// need the deployment's environment and the local file, which the Settings
// AI route does not otherwise load. The reads run in order, so the local file
// is read only after the owner, module and request checks succeed.
async function resolveBlockCreatorReady(): Promise<boolean> {
  if (!isLocalDevelopment()) return false
  try {
    const { fetchAuthQuery } = await import("@/lib/auth/server")
    // The canonical owner read returns null when signed out or not the owner.
    // A transport failure remains an error, rather than an expected denial.
    if (!(await fetchAuthQuery(api.cms.owner.getOwnerSession, {}))) return false
    const { modules } = await fetchAuthQuery(api.cms.modules.effective, {})
    const ai = modules.find((module) => module.id === "ai")
    if (ai?.outcome === "off") return false
    if (!ai || ai.outcome === "error") {
      console.error("[AI_BLOCK_CREATOR_READINESS_FAILED]", {
        code: ai?.errorCode ?? "AI_MODULE_STATE_UNAVAILABLE",
      })
      return false
    }
    if (!(await isLocalToolRequest())) return false
    const saved = await fetchAuthQuery(api.cms.aiSettings.blockCreator, {})
    const { resolveLocalAiRoute } = await import(
      "@/app/(core)/admin/(authenticated)/pages/local-ai-routing"
    )
    const route = await resolveLocalAiRoute("vision-spec")
    if (route.engine === "claude" || route.engine === "codex") {
      return (await resolveLocalBlockCreatorReadiness({
        engine: route.engine, model: route.model, effort: route.effort,
      })).ready
    }
    if (saved.provider && !saved.tuple) return false
    const tuple = saved.tuple
    if (!resolveBlockCreatorSelection(tuple, localProviderKeyPresenceNow()).keyPresent || !tuple) return false
    // Use Settings' current connection and eligible choices, not key presence
    // or a retained tuple as evidence that the API provider can run it.
    const status = await fetchAuthQuery(api.cms.aiSettings.status, {})
    return status?.connections.some((connection) => connection.provider === tuple.provider && connection.state === "connected") === true
      && isApiTupleOffered(tuple, saved.choices[tuple.provider])
  } catch (error) {
    const detail = error instanceof ConvexError ? error.data : error
    const rawCode = typeof detail === "string"
      ? detail
      : detail && typeof detail === "object" && "code" in detail ? detail.code : undefined
    const code = typeof rawCode === "string" && /^[A-Z][A-Z0-9_]+$/.test(rawCode)
      ? rawCode : "UNKNOWN"
    if (moduleFailureState(error) !== "error" || code === "UNAUTHENTICATED" || code === "AI_ASSISTANT_SETUP_REQUIRED") return false
    console.error("[AI_BLOCK_CREATOR_READINESS_FAILED]", { code })
    return false
  }
}

// The Settings page renders while its layout checks the session (a layout
// does not stop its page), and before the client redirects away when the AI
// module is off. So the owner and the module are checked here, before any
// local effect. Any failed check shows no local tools.
export async function mayShowLocalTools(): Promise<boolean> {
  if (!isLocalDevelopment()) return false
  try {
    const [{ requireInstallationOwner }, { fetchAuthQuery }] = await Promise.all([
      import("@/lib/owner-server"),
      import("@/lib/auth/server"),
    ])
    await requireInstallationOwner()
    const { modules } = await fetchAuthQuery(api.cms.modules.effective, {})
    // The same states in which OptionalModuleRoute renders the AI screen.
    const ai = modules.find((module) => module.id === "ai")?.outcome
    if (ai !== "on" && ai !== "needs_setup") return false
  } catch {
    return false
  }
  return isLocalToolRequest()
}

// ADR-0057 step 1: the local tools are shown, checked and read only for the
// owner, with the AI module on, in a browser on this computer. Otherwise
// neither the status commands run nor the local file is read. Only the
// sign-in method leaves this function, never vendor output. A malformed local
// file shows no saved choice (saving then refuses rather than overwrite it).
async function loadLocalTools(): Promise<LocalToolsData | undefined> {
  if (!(await mayShowLocalTools())) return undefined
  // Load local settings only after the gate; a live-site request never
  // imports these readers or the local save action.
  const [selection, { saveLocalToolChoices }] = await Promise.all([
    import("@/scripts/lib/dev-ai-selection"),
    import("@/app/(core)/admin/(authenticated)/settings/ai/actions"),
  ])
  let choices = {}
  try {
    choices = selection.readLocalToolChoices()
  } catch {
    // Shown as "no local tool chosen".
  }
  // Hydrate private checks and observe revocation without discovering models.
  // Claude's raw sign-in change still drops the plan. Legacy cached or bundled
  // rows remain available to existing runtime consumers, but never certify a
  // Settings model list before strict discovery.
  const models = await observeLocalToolModels()
  return {
    tools: (["claude", "codex"] as const).map((tool) => ({
      tool, ...selection.localToolProviderView(models[tool].checks),
    })),
    choices,
    menus: selection.localToolMenus({
      claude: { ...models.claude, models: models.claude.checks?.genuine ? models.claude.models : [] },
      codex: { ...models.codex, models: models.codex.checks?.genuine ? models.codex.models : [] },
    }),
    // The plan's closed name from the cached list read, never the raw string.
    ...(models.claude.plan ? { claudePlan: models.claude.plan } : {}),
    save: saveLocalToolChoices,
  }
}

/** Installed AI settings route; OptionalModuleRoute owns the runtime gate. */
export const ADMIN_AI_SETTINGS_SERVER_BINDING: AdminAiSettingsServerBinding | null =
  { renderSettingsPage: (props) => createElement(AiSettingsRoute, { ...props, siteFolder: process.cwd() }), resolveBlockCreatorReady, loadLocalTools }
