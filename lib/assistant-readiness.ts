/** Recovery vocabulary shared by settings, assistant controls and run refusals. */
export type ConnectionWord = "ready" | "signedOut" | "notInstalled" | "notSetUp" | "notChecked" | "checking" | "invalidKey" | "busy" | "unreachable" | "noCredit" | "spendingLimit" | "accessRefused" | "other" | "checkFailed" | "identityChanged"

export type ConnectionDetails = { state: string; issue?: string; statusCode?: number; observedAt?: number; everConnected?: boolean }
/** Presentation of the server's normalized result, shared by rail, pane and assistants. */
export function apiConnectionWord(connection: ConnectionDetails | undefined): ConnectionWord {
  if (!connection || connection.state === "missing") return "notSetUp"
  if (connection.state === "unchecked") return "notChecked"
  if (connection.state === "checking") return "checking"
  if (connection.state === "connected") return "ready"
  switch (connection.issue) {
    case "access-refused": return "accessRefused"
    case "no-credit": case "quota-exhausted": return "noCredit"
    case "spending-cap": return "spendingLimit"
    case "busy": case "rate-limited": return "busy"
    case "timeout": case "network": return "unreachable"
    case "request-rejected": case "resource-missing": case "resource-conflict": return "other"
    case "credentials-rejected": case "wrong-key-type": return "invalidKey"
  }
  return connection.state === "refused" ? "invalidKey" : "other"
}

export function aiRecoveryAction(word: ConnectionWord | undefined, provider: string, noModel = false, modelsPending = false) {
  if (word === "notInstalled") return "install"
  if (word === "signedOut") return "signIn"
  if (word === "notSetUp") return provider === "claude" || provider === "codex" ? "signIn" : "addKey"
  if (word === "invalidKey") return "replaceKey"
  if (word && word !== "ready") return "check"
  if (modelsPending) return "checkModels"
  return noModel ? "chooseModel" : "check"
}

export type AssistantProvider = "claude" | "codex" | "anthropic" | "openai" | "openrouter"
export const assistantProviderName = (provider: AssistantProvider) => ({
  claude: "claude-code", codex: "codex", anthropic: "anthropic-api", openai: "openai-api", openrouter: "openrouter-api",
} as const)[provider]

/** The assistant a recovery is for: its card on Settings › AI › Assistants. */
export type RecoveryAssistant = "pageCreator" | "writing" | "translation" | "help" | "blockCreator"
const RECOVERY_ASSISTANTS: readonly string[] = ["pageCreator", "writing", "translation", "help", "blockCreator"] satisfies readonly RecoveryAssistant[]

/** The assistant's card title, under `settings.aiScreen` (the name the owner sees on its card). */
export const assistantTitleKey = (assistant: RecoveryAssistant) =>
  assistant === "blockCreator" ? "blockCreator.title" as const : `tasks.${assistant}.title` as const

/** The assistant's card heading on Settings › AI › Assistants (`assistant-title-<id>`). */
export const assistantCardHref = (assistant: RecoveryAssistant) =>
  `/admin/settings/ai?tab=assistants#assistant-title-${assistant}`

export type AssistantRecovery = {
  action: ReturnType<typeof aiRecoveryAction> | "chooseProvider" | "localComputer"
  provider: AssistantProvider
  /** Who needs the step; always set for `chooseProvider`, whose text names it. */
  assistant?: RecoveryAssistant
  href: string
}

function recoveryHref(action: AssistantRecovery["action"], provider: AssistantProvider, assistant?: RecoveryAssistant) {
  if (action === "chooseProvider" && assistant) return assistantCardHref(assistant)
  const tab = action === "chooseProvider" || action === "chooseModel" || action === "localComputer"
    ? "assistants" : provider === "claude" ? "claude-code" : provider === "codex" ? "codex" : `${provider}-api`
  return `/admin/settings/ai?tab=${tab}`
}

export function assistantRecovery(input: {
  /** Required with `providerRequired`: the choose-provider text names it. */
  assistant?: RecoveryAssistant
  provider: AssistantProvider
  word?: ConnectionWord
  providerRequired?: boolean
  modelRequired?: boolean
  modelsPending?: boolean
  elsewhere?: boolean
}): AssistantRecovery {
  const { provider, assistant } = input
  const action = input.elsewhere ? "localComputer" : input.providerRequired ? "chooseProvider"
    : aiRecoveryAction(input.word, provider, input.modelRequired, input.modelsPending)
  return { action, provider, ...(assistant ? { assistant } : {}), href: recoveryHref(action, provider, assistant) }
}

export function localToolRecovery(provider: "claude" | "codex", view: { status: string; modelsReady: boolean }): AssistantRecovery {
  const word = view.status === "plan" || view.status === "api-key" ? "ready"
    : view.status === "not-installed" ? "notInstalled" : view.status === "signed-out" ? "signedOut"
    : view.status === "identity-changed" ? "identityChanged" : view.status === "check-failed" || view.status === "unknown" ? "checkFailed" : "notChecked"
  return assistantRecovery({ provider, word, modelRequired: true, modelsPending: !view.modelsReady })
}

/** Only our finite recovery vocabulary crosses an action/error boundary. */
export function setupRecovery(error: unknown): AssistantRecovery | undefined {
  if (typeof error !== "object" || error === null) return undefined
  const data = "data" in error ? error.data : error
  if (typeof data !== "object" || data === null || !("recovery" in data)) return undefined
  const recovery = data.recovery
  if (typeof recovery !== "object" || recovery === null || !("action" in recovery) || !("provider" in recovery)) return undefined
  if (typeof recovery.action !== "string" || !["install", "signIn", "addKey", "replaceKey", "check", "checkModels", "chooseModel", "chooseProvider", "localComputer"].includes(recovery.action)) return undefined
  if (typeof recovery.provider !== "string" || !["claude", "codex", "anthropic", "openai", "openrouter"].includes(recovery.provider)) return undefined
  const provider = recovery.provider as AssistantProvider
  const action = recovery.action as AssistantRecovery["action"]
  const sent = "assistant" in recovery ? recovery.assistant : undefined
  if (sent !== undefined && (typeof sent !== "string" || !RECOVERY_ASSISTANTS.includes(sent))) return undefined
  const assistant = sent as RecoveryAssistant | undefined
  // Its text names the assistant: without one the refusal is not trusted.
  if (action === "chooseProvider" && !assistant) return undefined
  return { action, provider, ...(assistant ? { assistant } : {}), href: recoveryHref(action, provider, assistant) }
}
