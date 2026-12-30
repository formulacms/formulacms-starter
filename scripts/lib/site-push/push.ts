import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "dotenv"
import { readManifestSync } from "../../../lib/blocks/authoring/registration"
import { readPlace } from "../../../lib/place"
import { readRemovals } from "../../../lib/site/removed-fields"
import { assertBlocksInstalled, codeBlocks, SiteStoppedError } from "./block-uses"
import { checkedCommand, runCommand, unsureLine, CommandError, type CommandRunner } from "./process"
import { PushStore, readKeepBackups, versionName, type PushRecord, type StepResult } from "./store"
import { assertPushIdentity, backendUrl, convexSelector, readBackendIdentity, selectPushTarget } from "./target"
import { readBackup, type BackupTables } from "./zip"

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
    throw new Error("VERCEL_PROJECT_ID or VERCEL_ORG_ID does not match .vercel/project.json. Correct it or remove it.")
  }
  return value.projectId
}

async function assertGenerated(root: string): Promise<void> {
  for (const file of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) {
    try {
      if ((await lstat(join(root, "convex/_generated", file))).isFile()) continue
    } catch { /* One actionable refusal, never a deploy/codegen before backup. */ }
    throw new Error("convex/_generated is not complete. Run pnpm dev once on this computer to make it, commit it, then run pnpm site:prod again.")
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

/** The address for visitors, found as the pages find it (lib/seo/site-url.ts): the address of one deployment can ask for a Vercel login. */
export async function publicAddress(root: string, tables: BackupTables): Promise<unknown> {
  const [settings] = tables.get("siteSettings")?.values() ?? []
  return settings?.siteUrl || parse(await readFile(join(root, ".vercel/.env.production.local"), "utf8").catch(() => "")).NEXT_PUBLIC_SITE_URL
}

/** Owner app -> checks -> Vercel settings -> identity + backup -> Convex's build/push -> pages -> record.
 * Every external step is replaceable; tests never select a hosted deployment.
 */
export async function pushSite(options: PushOptions): Promise<PushRecord> {
  const { root } = options
  if (readPlace(root) !== "child") throw new Error("site:prod only runs in your own site, never in the source repository of formulacms.")
  const runner = options.runner ?? runCommand
  const print = options.print ?? console.log
  const env = { ...options.env, FORMULACMS_PUSH_BUILD: "" }
  const commandOptions = { cwd: root, env }
  const run = (label: string, command: string, args: string[]) =>
    checkedCommand(runner, label, command, args, commandOptions)
  const assertClean = async () => {
    if (await run("Git status", "git", ["status", "--porcelain", "--untracked-files=all"])) {
      throw new Error("Some changes are not saved in Git yet. Commit them, then run pnpm site:prod again.")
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
  // Its pages were online: going back to it brings back a site that worked.
  const previous = records.findLast((record) => record.kind !== "backup" && record.steps.pages === "passed")
  const backupPath = store.newBackupPath()
  const steps: Record<string, StepResult> = { checks: "passed", backup: "not_run", backend: "not_run", pages: "not_run" }
  const record: Omit<PushRecord, "number"> = {
    kind: "push", utcTime: new Date().toISOString(), commitSha, backend, vercelProjectId,
    backupPath, deploymentUrl: null, steps,
  }
  let backedUp = false
  let saved = false
  let address: unknown
  let active: "backup" | "backend" | "pages" | "words" = "backup"
  try {
    print("Backing up the data of the live site…")
    await checkedCommand(runner, "Backend backup", "pnpm", [
      "exec", "convex", "export", ...convexSelector(target, "export"), "--include-file-storage", "--path", backupPath,
    ], { ...commandOptions, privateFiles: true })
    const size = await store.finishBackup(backupPath)
    backedUp = true
    steps.backup = "passed"
    print(`Backup saved: ${backupPath} (${size} bytes). It holds visitor messages and password hashes. Keep it private.`)
    // Before anything can refuse this push: trying again must not fill the disk,
    // and it must not cost the backups that the owner can go back to.
    await store.retainBackups(keep, [backupPath])
    const tables = await (options.readZip ?? readBackup)(backupPath)
    // New code must not meet pages that are half moved to another language.
    const [language] = tables.get("siteLanguageAuthority")?.values() ?? []
    if (language?.activeTransitionId || language?.activeDefaultMigrationId) {
      throw new SiteStoppedError("The change of the default language is not finished. Finish it in the admin under Languages, then run pnpm site:prod again. Nothing was put online.")
    }
    assertBlocksInstalled("push", tables, codeBlocks(readManifestSync(root)))
    const removals = readRemovals(root)
    // Loaded here: the type check above names a broken block file better.
    const { checkFields } = await import("./field-check")
    checkFields(tables, removals).forEach((line) => print(line))
    address = await publicAddress(root, tables)
    await store.assertNoRestore()
    await assertClean()
    active = "backend"
    print("Building the pages, then updating the backend…")
    // Not `convex deploy` itself: deploy:backend first checks the block files, so a
    // broken block never reaches the live site.
    // Convex runs --cmd first, and only pushes functions after it succeeds.
    await checkedCommand(runner, "Build of the pages and update of the backend", "pnpm", [
      "deploy:backend", ...convexSelector(target, "deploy"), "-y", "--cmd", "pnpm exec tsx scripts/site-push-build.ts",
      "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL",
    ], { cwd: root, env: pushBuildEnvironment(env, hasEarlierPush(records), backend.url) })
    steps.backend = "passed"
    active = "pages"
    print("Putting your site online…")
    record.deploymentUrl = deploymentUrl(await run("Page deployment", "vercel", ["deploy", "--prebuilt", "--prod"]))
    steps.pages = "passed"
    if (removals.length > 0) {
      // Last: a push that stops halfway deletes nothing.
      active = "words"
      await run("Deleting the words of removed fields", "pnpm", ["exec", "convex", "run", ...convexSelector(target, "run"),
        "cms/removedFields:run", JSON.stringify({ removals })])
      steps.words = "passed"
    }
    const result = await store.append(record)
    saved = true
    print(`Your site is online: ${address || result.deploymentUrl}. This is the ${versionName(result)}.`)
    if (records.some((row) => row.kind !== "backup" && row.steps.pages === "passed" && row.commitSha !== commitSha)) print("To go back to the previous code, run pnpm site:rollback.")
    return result
  } catch (error) {
    if (steps[active] !== "passed") steps[active] = "failed"
    const result = active === "backend" && error instanceof CommandError ? error.result : undefined
    if (result?.unsent) steps.backend = "not_run"
    if (!backedUp) {
      try { await store.discardIncompleteBackup(backupPath) }
      catch { print(`An incomplete backup remains at ${backupPath}. It is not a restore backup.`) }
    }
    if (backedUp && !saved) {
      try { await store.append(record) }
      catch { print(`This version could not be saved in the list of your versions. Its backup remains at ${backupPath}.`) }
    }
    if (result?.unsure) throw new SiteStoppedError(unsureLine("pnpm site:prod"), { cause: error })
    const cause = error instanceof Error ? error.message : "The command did not finish."
    if (steps.pages === "passed") {
      throw new SiteStoppedError(`Your site is online: ${address || record.deploymentUrl}. ${cause}${
        steps.words === "failed" ? " The words of the removed fields may still be there. Run pnpm site:prod again to delete them." : ""}`, { cause: error })
    }
    if (steps.backend === "passed") {
      throw new SiteStoppedError(`The backend of your site is updated. It is not known which version of the pages is online. ${cause} Correct the problem, then run pnpm site:prod again. ${previous
        ? `Or go back to the code of the ${versionName(previous)}: run pnpm site:rollback ${previous.number}.`
        : "There is no earlier version to go back to."}`, { cause: error })
    }
    throw error
  }
}
