"use server"

import { builtInLocalToolModels, localToolMenus, localToolProviderView } from "@/scripts/lib/dev-ai-selection"
import type { LocalToolModelReadResult } from "@/scripts/lib/local-tool-models"
import { mayShowLocalTools } from "./ai-settings.server"

/** The action returns the loader's accepted snapshot, including an absent plan.
 * No fallback list or client clock can certify a successful local check. */
function checkedSnapshot(tool: "claude" | "codex", read: LocalToolModelReadResult) {
  const checks = read.snapshot.checks
  const menu = localToolMenus({ ...builtInLocalToolModels(), [tool]: { ...read.snapshot, models: checks?.genuine ? read.snapshot.models : [] } })[tool]
  return {
    ...localToolProviderView(checks),
    genuine: checks?.genuine === true,
    running: checks?.running === true,
    menu,
    ...(tool === "claude" ? { claudePlan: read.snapshot.plan } : {}),
  }
}

/** Explicit, non-generative model check for one tool on the owner's computer. */
export async function checkLocalToolModels(tool: "claude" | "codex") {
  if (!(await mayShowLocalTools()) || (tool !== "claude" && tool !== "codex"))
    return { outcome: "unavailable" as const, models: [] }
  try {
    const [{ inspectLocalTools }, { loadLocalToolModels }] = await Promise.all([
      import("@/scripts/lib/dev-ai-connections"),
      import("@/scripts/lib/local-tool-models"),
    ])
    const status = await inspectLocalTools()
    const read = await loadLocalToolModels(
      tool === "claude" ? { claude: status.claudeSignIn } : { codex: status.codex },
      { force: tool }
    )
    return {
      outcome: read.outcome === "success" ? read.snapshot.checks?.modelCheck?.result ?? "unavailable" : read.outcome,
      models: read.models,
      snapshot: checkedSnapshot(tool, read),
    }
  } catch {
    return { outcome: "failed" as const, models: [] }
  }
}

/** An explicit local connection check; sign-in and discovery are separate facts. */
export async function checkLocalToolConnection(tool: "claude" | "codex") {
  if (!(await mayShowLocalTools()) || (tool !== "claude" && tool !== "codex"))
    throw new Error("Local connection check is unavailable.")
  const [{ inspectLocalTools }, { loadLocalToolModels }] = await Promise.all([
    import("@/scripts/lib/dev-ai-connections"),
    import("@/scripts/lib/local-tool-models"),
  ])
  const connection = await inspectLocalTools()
  const read = await loadLocalToolModels(
    tool === "claude" ? { claude: connection.claudeSignIn } : { codex: connection.codex },
    { force: tool, connection: true }
  )
  return { ...checkedSnapshot(tool, read), modelOutcome: read.outcome }
}
