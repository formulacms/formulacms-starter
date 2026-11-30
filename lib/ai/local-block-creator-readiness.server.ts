import "server-only"

import { localToolRecovery, type AssistantRecovery } from "@/lib/assistant-readiness"
import type { DevAiTaskEffectiveSelection, LocalToolChoice } from "@/scripts/lib/dev-ai-selection"

type LocalBlockCreatorRoute = Omit<DevAiTaskEffectiveSelection, "engine"> & {
  engine: "claude" | "codex"
}

type LocalBlockCreatorReadiness = (
  | { ready: true; choice: LocalToolChoice }
  | { ready: false; recovery: AssistantRecovery }
) & { status: string; modelsReady: boolean }

// Settings, all assistant controls and execution observe the same current facts. This is
// bounded status observation only: never discovery or a forced model check.
export async function observeLocalToolModels() {
  const [{ inspectLocalTools }, { loadLocalToolModels }] = await Promise.all([
    import("@/scripts/lib/dev-ai-connections"),
    import("@/scripts/lib/local-tool-models"),
  ])
  const status = await inspectLocalTools()
  return loadLocalToolModels({ codex: status.codex, claude: status.claudeSignIn }, { observe: true })
}

// Call only after the caller's owner/module/local-request guards. A page's
// readiness is a snapshot, so execution observes again before admitting a run.
// Retained rows do not certify readiness after a failed check or revocation.
export async function resolveLocalBlockCreatorReadiness(
  route: LocalBlockCreatorRoute
): Promise<LocalBlockCreatorReadiness> {
  const { localToolProviderView, assertOfferedLocalToolChoices } = await import(
    "@/scripts/lib/dev-ai-selection"
  )
  const models = await observeLocalToolModels()
  const view = localToolProviderView(models[route.engine].checks)
  const recovery = localToolRecovery(route.engine, view)
  const observed = { status: view.status, modelsReady: view.modelsReady }
  if (!route.model || !route.effort || !view.modelsReady) return { ...observed, ready: false, recovery }
  const choice = { engine: route.engine, model: route.model, effort: route.effort }
  // Menu admission refusals are expected setup states. Observation failures
  // are not: leave them to the caller's existing error handling.
  try {
    assertOfferedLocalToolChoices({ blockCreator: choice }, models)
  } catch {
    return { ...observed, ready: false, recovery }
  }
  return { ...observed, ready: true, choice }
}
