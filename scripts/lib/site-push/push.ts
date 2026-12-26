import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { readManifestSync } from "../../../lib/blocks/authoring/registration"
import { readPlace } from "../../../lib/place"
import { assertBlocksInstalled, codeBlocks } from "./block-uses"
import { checkedCommand, runCommand, type CommandRunner } from "./process"
import { PushStore, readKeepBackups, type PushRecord, type StepResult } from "./store"
import { assertPushIdentity, backendUrl, convexSelector, readBackendIdentity, selectPushTarget } from "./target"
import { readBackup } from "./zip"

export type PushOptions = {
  root: string
  env: NodeJS.ProcessEnv
  runner?: CommandRunner
  home?: string
  print?: (line: string) => void
  readZip?: typeof readBackup
}

export function hasEarlierPush(records: readonly PushRecord[]): boolean {
  return records.some((record) => record.kind === "push" && record.steps.backend === "passed")
}

export function pushBuildEnvironment(env: NodeJS.ProcessEnv, strict: boolean, url: string): NodeJS.ProcessEnv {
  return {
    ...env,
    // An explicit empty value also prevents .env files from turning it on for
    // a first push. Only this build and its descendants receive strict mode.
    FORMULACMS_PUSH_BUILD: strict ? "strict" : "",
    FORMULACMS_PUSH_BACKEND_URL: url,
  }
}

export async function readVercelProject(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  let value: { projectId?: unknown; orgId?: unknown }
  try { value = JSON.parse(await readFile(join(root, ".vercel/project.json"), "utf8")) }
  catch { throw new Error("The Vercel project is missing. Link this owner app to its Vercel project first.") }
  if (typeof value?.projectId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(value.projectId)) {
    throw new Error("The Vercel project id is missing or invalid in .vercel/project.json.")
  }
  if ((env.VERCEL_PROJECT_ID && env.VERCEL_PROJECT_ID !== value.projectId) ||
    (env.VERCEL_ORG_ID && env.VERCEL_ORG_ID !== value.orgId)) {
    throw new Error("The Vercel environment does not match .vercel/project.json. Nothing was pushed.")
  }
  return value.projectId
}

async function assertGenerated(root: string): Promise<void> {
  for (const file of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) {
    try {
      if ((await lstat(join(root, "convex/_generated", file))).isFile()) continue
    } catch { /* One actionable refusal, never a deploy/codegen before backup. */ }
    throw new Error("convex/_generated is incomplete. Generate and commit the Convex bindings before pushing.")
  }
}

export function deploymentUrl(stdout: string): string {
  const last = stdout.trim().split(/\r?\n/).at(-1)?.trim()
  try {
    const url = backendUrl(last)
    if (!url.startsWith("https://")) throw new Error()
    return url
  } catch { throw new Error("Vercel did not return a deployment URL.") }
}

/** Owner app -> checks -> Vercel settings -> identity + backup -> Convex's build/push -> pages -> record.
 * Every external step is replaceable; tests never select a hosted deployment.
 */
export async function pushSite(options: PushOptions): Promise<PushRecord> {
  const { root } = options
  if (readPlace(root) !== "child") throw new Error("site:push only runs in a separate owner app, never the source repository.")
  const runner = options.runner ?? runCommand
  const print = options.print ?? console.log
  const env = { ...options.env, FORMULACMS_PUSH_BUILD: "" }
  const commandOptions = { cwd: root, env }
  const run = (label: string, command: string, args: string[]) =>
    checkedCommand(runner, label, command, args, commandOptions)
  const assertClean = async () => {
    if (await run("Git status", "git", ["status", "--porcelain", "--untracked-files=all"])) {
      throw new Error("The working tree has uncommitted changes. Commit them before running pnpm site:push.")
    }
  }
  await assertClean()
  const commitSha = await run("Git commit lookup", "git", ["rev-parse", "HEAD"])
  if (!/^[a-f0-9]{40}$/.test(commitSha)) throw new Error("Could not read the current Git commit.")
  const vercelProjectId = await readVercelProject(root, env)
  const target = selectPushTarget(env)
  const keep = await readKeepBackups(root)
  await assertGenerated(root)
  print("Checking the site…")
  await run("Typecheck", "pnpm", ["typecheck"])
  await run("Factory checks", "pnpm", ["check:factories"])
  await assertClean()
  await checkedCommand(runner, "Vercel settings", "vercel", ["pull", "--yes", "--environment=production"],
    { ...commandOptions, privateFiles: true })

  // Read-only identity immediately before export. All backend calls share
  // this selector; deploy --cmd checks its injected URL before any write.
  const backend = readBackendIdentity(
    await run("Backend identity check", "pnpm", ["exec", "convex", "function-spec", ...convexSelector(target, "function-spec")]), target
  )
  const store = await PushStore.create({ root, vercelProjectId, backend, home: options.home })
  await store.assertNoRestore()
  const records = await store.readRecords()
  for (const record of records) assertPushIdentity({ backend, vercelProjectId }, record)
  const previous = records.findLast((record) => record.kind !== "backup" && record.steps.backend === "passed")
  const backupPath = store.newBackupPath()
  const steps: Record<string, StepResult> = { checks: "passed", backup: "not_run", backend: "not_run", pages: "not_run" }
  const record: Omit<PushRecord, "number"> = {
    kind: "push", utcTime: new Date().toISOString(), commitSha, backend, vercelProjectId,
    backupPath, deploymentUrl: null, steps,
  }
  let backedUp = false
  let saved = false
  let active: "backup" | "backend" | "pages" = "backup"
  try {
    print("Backing up code's current data…")
    await checkedCommand(runner, "Backend backup", "pnpm", [
      "exec", "convex", "export", ...convexSelector(target, "export"), "--include-file-storage", "--path", backupPath,
    ], { ...commandOptions, privateFiles: true })
    const size = await store.finishBackup(backupPath)
    backedUp = true
    steps.backup = "passed"
    print(`Backup saved: ${backupPath} (${size} bytes). It holds visitor messages and password hashes. Keep it private.`)
    // Before old backups are removed: a refused push must not cost the last
    // backup that can be restored.
    assertBlocksInstalled("push", await (options.readZip ?? readBackup)(backupPath), codeBlocks(readManifestSync(root)))
    await store.retainBackups(keep, [backupPath])
    await store.assertNoRestore()
    await assertClean()
    active = "backend"
    print("Building pages, then pushing the backend…")
    // deploy:backend is supplied by Block checks (#288). Do not bypass it.
    // Convex runs --cmd first, and only pushes functions after it succeeds.
    await checkedCommand(runner, "Build and backend push", "pnpm", [
      "deploy:backend", ...convexSelector(target, "deploy"), "-y", "--cmd", "pnpm exec tsx scripts/site-push-build.ts",
      "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL",
    ], { cwd: root, env: pushBuildEnvironment(env, hasEarlierPush(records), backend.url) })
    steps.backend = "passed"
    active = "pages"
    print("Pushing prebuilt pages…")
    record.deploymentUrl = deploymentUrl(await run("Page deployment", "vercel", ["deploy", "--prebuilt", "--prod"]))
    steps.pages = "passed"
    const result = await store.append(record)
    saved = true
    print(`Push ${result.number} saved: ${result.deploymentUrl}`)
    return result
  } catch (error) {
    if (steps[active] !== "passed") steps[active] = "failed"
    if (!backedUp) {
      try { await store.discardIncompleteBackup(backupPath) }
      catch { print(`An incomplete backup remains at ${backupPath}. It is not a restore backup.`) }
    }
    if (backedUp && !saved) {
      try { await store.append(record) }
      catch { print(`The push record could not be saved. The backup remains at ${backupPath}.`) }
    }
    if (steps.backend === "passed") {
      print(previous
        ? `The backend was pushed. Fix and push again, or re-push the previous commit ${previous.commitSha}.`
        : "The backend was pushed. Fix and push again. There is no earlier recorded push.")
    }
    throw error
  }
}
