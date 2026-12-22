// Pure E2E run selection. Playwright re-imports the config in every worker
// with no CLI arguments, so the run is chosen from the environment only
// (inherited unchanged by workers). This module reads no process state; the
// caller passes the environment in.

export type E2EServerMode = "playwright" | "external"

type Env = Readonly<Record<string, string | undefined>>

/** The one Playwright project: every spec under `e2e/non-disposable/`. */
export function projectsFor(): { name: string; testMatch: RegExp }[] {
  return [{ name: "non-disposable", testMatch: /non-disposable\/.*\.spec\.ts$/ }]
}

export function serverModeFor(env: Env): E2EServerMode {
  const mode = env.FR6_E2E_SERVER
  if (mode === undefined || mode === "playwright") return "playwright"
  if (mode === "external") {
    if (!env.PUBLIC_BASE_URL) {
      throw new Error("FR6_E2E_SERVER=external requires PUBLIC_BASE_URL to name the running local origin")
    }
    return "external"
  }
  throw new Error("FR6_E2E_SERVER must be playwright or external")
}
