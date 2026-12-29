export type BackendIdentity = { deploymentName: string; url: string }
export type PushTarget = { selector: string[]; deploymentName?: string }

export function convexSelector(target: PushTarget, command: "function-spec" | "export" | "import" | "run" | "deploy"): string[] {
  // deploy's own implicitProd selection is the same production target, but
  // unlike the read/import/export commands its CLI accepts no --prod option.
  return command === "deploy" ? [] : [...target.selector]
}

/** The CLI selects a deploy key before self-hosted settings. Refuse ambiguity. */
export function selectPushTarget(env: Record<string, string | undefined>): PushTarget {
  const key = env.CONVEX_DEPLOY_KEY || env.CONVEX_DEPLOYMENT_TOKEN
  if (env.CONVEX_SELF_HOSTED_URL) {
    if (key || env.CONVEX_DEPLOYMENT || !env.CONVEX_SELF_HOSTED_ADMIN_KEY) {
      throw new Error(
        "A self-hosted backend needs CONVEX_SELF_HOSTED_ADMIN_KEY and no Convex deploy key or CONVEX_DEPLOYMENT."
      )
    }
    return { selector: [] }
  }
  if (env.CONVEX_SELF_HOSTED_ADMIN_KEY) {
    throw new Error("CONVEX_SELF_HOSTED_URL is missing.")
  }
  if (key) {
    // Convex's deploymentTypeFromAdminKey rule (convex 1.51): legacy keys
    // without a colon are production; dev/preview/project keys are refused.
    if ((key.includes(":") ? key.split(":")[0] : "prod") !== "prod") {
      throw new Error("The Convex deploy key is not a production key. Use the production deploy key of your site.")
    }
    const prefix = key.includes("|") ? key.split("|")[0] : undefined
    const deploymentName = prefix?.replace(/^prod:/, "")
    if (deploymentName && !/^[a-zA-Z0-9_-]+$/.test(deploymentName)) {
      throw new Error("The Convex deployment name is invalid.")
    }
    return { selector: [], deploymentName }
  }
  return { selector: ["--prod"] }
}

export function backendUrl(value: unknown): string {
  if (typeof value !== "string") throw new Error("The backend did not report its URL.")
  try {
    const url = new URL(value)
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/"
    ) throw new Error()
    return url.origin
  } catch {
    throw new Error("The backend did not report a valid URL.")
  }
}

export function readBackendIdentity(stdout: string, target: PushTarget): BackendIdentity {
  let value: { url?: unknown }
  try {
    value = JSON.parse(stdout) as { url?: unknown }
  } catch {
    throw new Error("Could not read the backend identity from Convex function-spec.")
  }
  const url = backendUrl(value?.url)
  const host = new URL(url).hostname
  // Self-hosted deployments have no cloud name. Their reported host:port is
  // their name; cloud deployment names come from the reported convex.cloud URL.
  const deploymentName = target.deploymentName ?? (
    host.endsWith(".convex.cloud") ? host.slice(0, -".convex.cloud".length) : new URL(url).host
  )
  if (!deploymentName) throw new Error("The Convex deployment name is missing.")
  if (target.deploymentName && host !== `${target.deploymentName}.convex.cloud`) {
    throw new Error("The Convex deployment name and reported backend URL do not match.")
  }
  return { deploymentName, url }
}

export function assertPushIdentity(
  actual: { backend: BackendIdentity; vercelProjectId: string },
  expected: { backend: BackendIdentity; vercelProjectId: string }
): void {
  if (
    actual.backend.url !== expected.backend.url ||
    actual.backend.deploymentName !== expected.backend.deploymentName ||
    actual.vercelProjectId !== expected.vercelProjectId
  ) throw new Error("The backend or the Vercel project does not match your saved versions. Check which Convex backend and Vercel project this folder uses.")
}

/** Runs inside deploy --cmd, before Convex's backend write. */
export function assertPushBuildTarget(env: Record<string, string | undefined>): void {
  if (
    !env.FORMULACMS_PUSH_BACKEND_URL ||
    backendUrl(env.NEXT_PUBLIC_CONVEX_URL) !== backendUrl(env.FORMULACMS_PUSH_BACKEND_URL)
  ) throw new Error("The backend of the build is not the backend of the backup. Nothing was put online.")
}
