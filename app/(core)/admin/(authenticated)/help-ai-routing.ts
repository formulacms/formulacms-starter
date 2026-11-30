import { isLocalDevelopment } from "@/lib/assert-local-dev"
import { setupRecovery } from "@/lib/assistant-readiness"
import type { EffectiveHelpRoute } from "@/components/admin/help-availability"
import {
  LocalToolRefusedError,
  resolveLocalAiRoute,
} from "./pages/local-ai-routing"

/**
 * Which engine answers Help, for the Help chat and its palette command. Only
 * a local tool chosen for Help in Settings › AI leaves the live-site route
 * (`production`, the Convex action). Observe the same connection and saved
 * model admission as the Block creator before enabling a local question.
 */
export async function loadDevGroundedHelpRoute(): Promise<EffectiveHelpRoute> {
  if (!isLocalDevelopment()) return { kind: "production" }
  try {
    const route = await resolveLocalAiRoute("grounded-help")
    if (route.engine === "off") return { kind: "production" }
    if (route.engine === "claude" || route.engine === "codex") {
      const { resolveLocalBlockCreatorReadiness } = await import("@/lib/ai/local-block-creator-readiness.server")
      const readiness = await resolveLocalBlockCreatorReadiness({
        engine: route.engine, model: route.model, effort: route.effort,
      })
      if (!readiness.ready) return { kind: "selected-needs-setup", engine: route.engine, recovery: readiness.recovery }
    }
    return { kind: "selected-ready", engine: route.engine }
  } catch (error) {
    const recovery = setupRecovery(error)
    if (recovery) return { kind: "selected-needs-setup", engine: recovery.provider, recovery }
    // A local tool refused for another device, or a malformed local file:
    // Help stays visible and cannot answer. It never switches to the live-site
    // route, which would bill an API key the owner did not choose for Help.
    return error instanceof LocalToolRefusedError
      ? { kind: "selected-other-device" }
      : { kind: "selected-needs-setup" }
  }
}
