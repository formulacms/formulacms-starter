import type { MutationCtx, QueryCtx } from "../../_generated/server"
import {
  readModuleState,
  resolveEffectiveModuleStateFromEnabled,
} from "../modules/state"
import type { PersistedEmailProviderState } from "./providerState"
import type { RegisteredEmailProviderId } from "./providerMetadata"

/** Email owns sending policy; System owns enable times and effectiveness. */
export async function resolveEmailSendEligibility(
  ctx: QueryCtx | MutationCtx,
  state: PersistedEmailProviderState
) {
  const modules = await readModuleState(ctx)
  const snapshot = resolveEffectiveModuleStateFromEnabled(
    modules.configurationVersion,
    modules.enabledModuleIds
  )
  const effective = (id: string) =>
    snapshot.modules.some((entry) => entry.moduleId === id && entry.effective)
  const moduleEnabled: Record<RegisteredEmailProviderId, boolean> = {
    smtp: effective("smtp"),
    resend: effective("resend"),
  }
  const emailEnabled = effective("email")
  const providerId =
    state.provider.kind === "fallback" ? null : state.provider.providerId
  const providerEnabled = providerId !== null && moduleEnabled[providerId]
  const emailAt = modules.enabledAt.get("email")
  const providerAt = providerId ? modules.enabledAt.get(providerId) : undefined
  const enabledSince =
    emailAt === undefined || providerAt === undefined
      ? null
      : Math.max(emailAt, providerAt)
  const test = state.lastTest
  const accepted =
    state.provider.kind === "active" &&
    test?.state === "provider_accepted" &&
    test.providerId === providerId &&
    test.configurationVersion === state.configurationVersion
  // A test counts only when it was started after both enables; a test
  // started before an off/on and accepted after it does not count.
  const testRequired =
    enabledSince === null ||
    !accepted ||
    test.startedAt === undefined ||
    test.startedAt <= enabledSince
  return {
    emailEnabled,
    moduleEnabled,
    providerEnabled,
    enabledSince,
    testRequired,
    retestRequired: accepted && testRequired,
    // Owner tests must be allowed before there is an accepted test.
    canTest: emailEnabled && providerEnabled,
    canSend: emailEnabled && providerEnabled && !testRequired,
    reason: !emailEnabled
      ? ("email_off" as const)
      : providerId === null
        ? ("not_configured" as const)
        : !providerEnabled || testRequired
          ? ("provider_off" as const)
          : null,
  }
}
