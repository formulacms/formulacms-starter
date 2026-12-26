import "server-only"

// How one step of the Block creator reaches AI: for the server actions of the
// Prompt and Snapshot tabs (`ai-actions.ts`) and for a paste (`ai-paste-round.ts`).

import { createLocalAccounting } from "@/lib/ai/local-accounting"
import { localProviderKeyPresenceNow } from "@/lib/local-api-keys-file"
import { isApiTupleOffered, prependAssistantInstructions } from "@/lib/ai/task-profiles"
import { api } from "@/convex/_generated/api"
import type { BlockCreatorProfile } from "@/convex/agents/localGeneration"
import { moduleFailureState } from "@/components/admin/module-gate"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { fetchAuthQuery } from "@/lib/auth/server"
import { resolveBlockCreatorSelection } from "@/lib/blocks/authoring/creator-selection"
import { assistantProviderName, assistantRecovery, setupRecovery, type AssistantRecovery } from "@/lib/assistant-readiness"

// Deferred local API engine (provider adapters and key reads). Same rule as
// `translateFieldDev` in the sibling settings/ai/actions.ts: it stays in a
// lazy chunk behind the local-dev gate. `turbopackIgnore` MUST NOT be added — the "@/"
// alias would then reach raw Node unresolved at call time.
async function loadEngineRuntime() {
  assertLocalDevelopment("Block authoring in the admin")
  return import("@/scripts/lib/ai-api-engine")
}

/** AI is off or not connected. Its message is made for the site owner; that of any other error is not. */
export class BlockCreatorSetupError extends Error {}

// The Block creator's saved settings (Convex, owner-only, AI module on).
async function readBlockCreatorSettings() {
  try {
    return await fetchAuthQuery(api.cms.aiSettings.blockCreator, { runtime: true })
  } catch (error) {
    if (moduleFailureState(error) === "off") {
      throw new BlockCreatorSetupError("AI is not enabled. You can enable it here.")
    }
    throw error
  }
}

type BlockCreatorRun = (step: {
  systemPrompt: string
  prompt: string
  images: import("@/scripts/lib/ai-api-engine").EngineImage[]
  /** Cancels the call. */
  signal?: AbortSignal
}) => Promise<{ text: string; modelId: string }>

const STEP_PHASES = {
  "vision-spec": "block-spec",
  "renderer-jsx": "renderer-jsx",
} as const

// Which engine runs a Block creator step. A local tool chosen in Settings ›
// AI runs it, with the saved model and effort, for a browser on this
// computer only: from another device the route check refuses, and the step
// never switches to an API service. Otherwise the Block creator runs with its
// saved provider, model and effort. It fails closed when the AI module is
// off, when nothing is saved, when the saved provider has no local key, or
// when Settings › AI no longer offers the saved model (for example after the
// provider's connection was refused); it never switches to another provider
// on its own. The saved Instructions apply to both.
// A setup refusal crosses the Server Action boundary as its message only (a
// structured error loses its data there), so it leaves as the exact recovery
// text in the owner's admin language.
async function setupRefusal(recovery: AssistantRecovery): Promise<Error> {
  const { getTranslations } = await import("next-intl/server")
  const t = await getTranslations("settings.aiScreen")
  return new BlockCreatorSetupError(t(`recovery.${recovery.action}`, { provider: t(`names.${assistantProviderName(recovery.provider)}`) }))
}

export async function prepareBlockCreatorRun(
  profile: BlockCreatorProfile
): Promise<BlockCreatorRun> {
  assertLocalDevelopment("Block authoring in the admin")
  const phase = STEP_PHASES[profile]
  const { resolveLocalAiRoute } = await import("../pages/local-ai-routing")
  const route = await resolveLocalAiRoute(profile).catch(async (error: unknown) => {
    const recovery = setupRecovery(error)
    throw recovery ? await setupRefusal(recovery) : error
  })
  const saved = await readBlockCreatorSettings()
  const request = (step: Parameters<BlockCreatorRun>[0]) => ({
    instructions: prependAssistantInstructions(
      saved.instructions,
      step.systemPrompt
    ),
    prompt: step.prompt,
    images: step.images,
    profile,
    phase,
    ...(step.signal && { signal: step.signal }),
  })
  if (route.engine === "claude" || route.engine === "codex") {
    const { resolveLocalBlockCreatorReadiness } = await import(
      "@/lib/ai/local-block-creator-readiness.server"
    )
    const readiness = await resolveLocalBlockCreatorReadiness({
      engine: route.engine, model: route.model, effort: route.effort,
    })
    if (!readiness.ready) throw await setupRefusal(readiness.recovery)
    const { runBlockCreatorStepOnLocalTool } = await import("./ai-local-tool")
    return (step) => runBlockCreatorStepOnLocalTool(readiness.choice, request(step))
  }

  if (saved.provider && !saved.tuple) throw await setupRefusal(assistantRecovery({ provider: saved.provider, word: "ready", modelRequired: true }))
  const selection = resolveBlockCreatorSelection(
    saved.tuple,
    localProviderKeyPresenceNow()
  )
  if (!selection.keyPresent || selection.provider === null) {
    throw new BlockCreatorSetupError("The selected AI provider is not configured.")
  }
  const { provider, model, effort } = selection
  // Same rule as Settings › AI: the saved model must still be offered. A
  // refused connection offers no models for its provider.
  const offered = saved.choices[provider]
  if (!saved.tuple || !isApiTupleOffered(saved.tuple, offered)) {
    throw await setupRefusal(assistantRecovery({ provider, word: offered.length ? "ready" : "other", modelRequired: true }))
  }
  const { generateWithLocalApi } = await loadEngineRuntime()
  const { catalogFromEntries } = await import("@/lib/ai/model-catalog")
  const catalog = catalogFromEntries(saved.catalog)
  const accounting = createLocalAccounting()
  return async (step) => {
    const result = await generateWithLocalApi(
      { provider, model, effort, catalog, ...request(step) },
      accounting
    )
    // The requested model, as the retired Convex action reported it.
    return { text: result.text, modelId: result.selected.model }
  }
}
