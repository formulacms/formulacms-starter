import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { tsImport } from "tsx/esm/api"
import { fieldAt, withoutField, type ReadDefinition } from "../../../convex/lib/blocks/keptFields"
import { humanize } from "../../../lib/humanize"
import { readPlace } from "../../../lib/place"
import { fieldName } from "../../../lib/site/removed-fields"
import { assertBlocksInstalled, blockPlaces, NOT_BACK, printable, SiteStoppedError, STAY_OR_CHOOSE } from "./block-uses"
import { addCheckout, blocksOfCommit, removeCheckout } from "./checkout"
import { checkedCommand, runCommand, unsureLine } from "./process"
import { deploymentUrl, publicAddress, pushBuildEnvironment, readVercelProject, type PushOptions } from "./push"
import { localTime, PushStore, readKeepBackups, versionName, type PushRecord, type StepResult } from "./store"
import { pages, strangeWords } from "./strange-words"
import { assertPushIdentity, convexSelector, readBackendIdentity, selectPushTarget } from "./target"
import { readBackup, type BackupTables } from "./zip"

export type RollbackOptions = PushOptions & { signals?: Pick<NodeJS.EventEmitter, "on" | "removeListener">; number?: number; confirm: (question: string) => Promise<string> }

export function parseRollbackArgs(args: string[]): number | undefined {
  if (args.length > 1 || !/^([1-9][0-9]{0,14})?$/.test(args[0] ?? "")) throw new SiteStoppedError("Usage: pnpm site:rollback [<number of a version>]")
  return args[0] ? Number(args[0]) : undefined
}

const isOnline = (row: PushRecord) => row.kind !== "backup" && row.steps.pages === "passed"

/** Reads only the list of the versions: a version whose backup is gone still has its code in Git. */
export function chooseVersion(records: readonly PushRecord[], number?: number): { live: PushRecord; chosen: PushRecord } {
  // Any value but "not_run": something was sent. Then only pages that went online make it certain what is live.
  const live = records.findLast((row) => row.kind !== "backup" && (row.steps.backend ?? "not_run") !== "not_run")
  const seen = records.findLast(isOnline)
  if (!live || !seen) throw new SiteStoppedError("There is no version to go back to yet.")
  if (number !== undefined) {
    const chosen = records.find((row) => row.number === number && isOnline(row))
    if (!chosen) throw new SiteStoppedError(`There is no version with the number ${number} that was online.`)
    if (chosen.commitSha === live.commitSha && isOnline(live)) throw new SiteStoppedError(`The code of the ${versionName(chosen)} is online already.`)
    return { live, chosen }
  }
  const other = records.filter((row) => isOnline(row) && row.commitSha !== seen.commitSha)
  if (!isOnline(live) || live.rollbackOf || live.kind === "restore") {
    // The newest other version can be the code that the owner went away from.
    const first = records.findIndex((row) => row.commitSha === seen.commitSha)
    const further = other.findLast((row) => row.number <= first), newer = other.findLast((row) => row.number > first)
    const line = (goal: string, row?: PushRecord) => row && row.number !== live.rollbackOf ? [`To ${goal}, run pnpm site:rollback ${row.number} (version of ${localTime(row.utcTime)}).`] : []
    throw new SiteStoppedError([...(isOnline(live) ? [`Earlier code is online already: the ${versionName(live)}. Give a number.`] : [
      `It is not known whether the last version is online. The last confirmed version is number ${seen.number}. To put that version online again, run pnpm site:rollback ${seen.number}.`,
      `To try the last command again, run pnpm ${live.rollbackOf ? `site:rollback ${live.rollbackOf}` : "site:prod"}.`]),
      ...line("go further back", further), ...line("return to the newer code", newer)].join("\n"))
  }
  const chosen = other.at(-1)
  if (!chosen) throw new SiteStoppedError("There is no earlier version with other code to go back to.")
  return { live, chosen }
}

/** Today's words against the fields of the earlier code: stops when they do not fit, and names what visitors will not see. */
export function checkEarlierFields(tables: BackupTables, read: ReadDefinition): string[] {
  const found = strangeWords(tables, read)
  const changed = found.filter(({ fault }) => fault !== "gone")
  if (changed.length > 0) throw new SiteStoppedError(printable([NOT_BACK, ...changed.map(({ block, path, value, fault, places }) =>
    `In that code, the field "${fieldName(path)}" of the block "${humanize(block)}" has ${fault === "other type" ? "another type, but there are words" : `no choice "${value}", but it is chosen`} on ${pages(places)}.`),
    STAY_OR_CHOOSE].join(" ")))
  const stored = [...blockPlaces(tables)].map((place) => place.block)
  const deleted = [...(tables.get("cmsRemovedFields")?.values() ?? [])].flatMap((row) => {
    const type = String(row.block), path = String(row.path)
    const def = row.done ? read(type) : undefined
    if (!def || !fieldAt(def, path) || stored.some((block) => block?.type === type && withoutField(block, path.split(".")) !== block)) return []
    return `The field "${fieldName(path)}" of the block "${humanize(type)}" comes back empty. Its words were deleted, and earlier code cannot bring them back.`
  })
  return [...found.map(({ block, path, places }) =>
    `The earlier code has no field "${fieldName(path)}" of the block "${humanize(block)}". Its words will not show on ${pages(places)}. They are not deleted.`), ...new Set(deleted)].map(printable)
}

/** The code of an earlier version goes online, backend and pages. Today's data and the folder of the owner stay. */
export async function rollbackSite(options: RollbackOptions): Promise<PushRecord | undefined> {
  const { root, runner = runCommand, print = console.log } = options
  if (readPlace(root) !== "child") throw new SiteStoppedError("site:rollback only runs in your own site, never in the source repository of formulacms.")
  const env: NodeJS.ProcessEnv = { ...options.env, FORMULACMS_PUSH_BUILD: "", FORMULACMS_ROLLBACK_ROOT: root }
  const run = (label: string, command: string, args: string[], cwd = root, privateFiles = false, childEnv = env) =>
    checkedCommand(runner, label, command, args, { cwd, env: childEnv, privateFiles })
  const vercelProjectId = await readVercelProject(root, env)
  const target = selectPushTarget(env)
  const keep = await readKeepBackups(root)
  const backend = readBackendIdentity(
    await run("Backend identity check", "pnpm", ["exec", "convex", "function-spec", ...convexSelector(target, "function-spec")]), target)
  const store = await PushStore.create({ root, vercelProjectId, backend, home: options.home })
  await store.assertNoRestore()
  const records = await store.readRecords()
  for (const record of records) assertPushIdentity({ backend, vercelProjectId }, record)
  const { live, chosen } = chooseVersion(records, options.number)
  const message = async ({ commitSha }: PushRecord) => printable(await run("Commit lookup", "git", ["log", "-1", "--format=%s", commitSha]))
  const chosenMessage = await message(chosen).catch(() => {
    throw new SiteStoppedError(`The code of the ${versionName(chosen)} is not in the Git history of this folder. The live site was not changed.`)
  })
  const liveMessage = await message(live).then((text) => `, "${text}"`, () => "")
  const backupPath = store.newBackupPath()
  const steps: Record<string, StepResult> = { backup: "not_run", backend: "not_run", pages: "not_run" }
  const record: Omit<PushRecord, "number"> = {
    kind: "push", rollbackOf: chosen.number, utcTime: new Date().toISOString(), commitSha: chosen.commitSha, backend, vercelProjectId, backupPath, deploymentUrl: null, steps,
  }
  let folder: string | undefined, agreed = false, interrupted = false
  const signals = options.signals ?? process, interrupt = () => { interrupted = true }
  const assertRunning = () => { if (interrupted) throw new Error("The command was interrupted.") }
  try {
    print("Backing up the data of the live site…")
    await run("Backend backup", "pnpm", ["exec", "convex", "export", ...convexSelector(target, "export"), "--include-file-storage", "--path", backupPath], root, true)
    const size = await store.finishBackup(backupPath)
    steps.backup = "passed"
    const tables = await (options.readZip ?? readBackup)(backupPath)
    assertBlocksInstalled("rollback", tables, await blocksOfCommit(run, chosen.commitSha))
    print("Checking the earlier code…")
    signals.on("SIGINT", interrupt).on("SIGTERM", interrupt)
    const path = await addCheckout({ root, directory: store.directory, env, run, name: "rollback", sha: chosen.commitSha, onFolder: (made) => { folder = made }, assertRunning })
      .finally(() => signals.removeListener("SIGINT", interrupt).removeListener("SIGTERM", interrupt))
    assertRunning()
    await run("Vercel settings", "vercel", ["pull", "--yes", "--environment=production"], path, true)
    // With its own tsconfig: "@/" is the earlier code, not the folder of the owner.
    const { readBlockDefinition } = await tsImport(pathToFileURL(join(path, "convex/lib/blocks/index.ts")).href,
      { parentURL: import.meta.url, tsconfig: join(path, "tsconfig.json") }) as { readBlockDefinition: ReadDefinition }
    const lines = checkEarlierFields(tables, readBlockDefinition)
    print(`${isOnline(live) ? "Online now" : "It is not known which version is online. The last command did not finish"}: ${versionName(live)}${liveMessage}.`)
    print(`Go back to the code of ${localTime(chosen.utcTime)} (number ${chosen.number}), "${chosenMessage}"? Today's pages, messages and bookings stay. Your folder and Git branch stay as they are.`)
    lines.forEach((line) => print(line))
    print("Do not change pages until this is finished.")
    if (!/^y(es)?$/i.test((await options.confirm("Continue? [y/N] ")).trim())) {
      print("Nothing was changed.")
      return undefined
    }
    agreed = true
    print(`Backup saved: ${backupPath} (${size} bytes). It holds visitor messages and password hashes. Keep it private.`)
    await store.assertNoRestore()
    print("Building the pages, then updating the backend…")
    steps.backend = "failed"
    const built = await runner("pnpm", ["deploy:backend", ...convexSelector(target, "deploy"), "-y",
      "--cmd", 'pnpm exec tsx "$FORMULACMS_ROLLBACK_ROOT/scripts/site-push-build.ts"', "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL"], { cwd: path, env: pushBuildEnvironment(env, true, backend.url) })
    if (built.unsent) steps.backend = "not_run"
    if (built.unsure) throw new SiteStoppedError(unsureLine(`pnpm site:rollback ${chosen.number}`))
    if (built.code !== 0) throw new SiteStoppedError([NOT_BACK,
      ...(built.misfit ? [`Today's data in the table "${built.misfit}" does not fit that code.`]
        : built.faults ? ["Its pages have an error.", ...built.faults]
        : [built.diagnostic?.split(" Put your site online")[0] ?? `Its pages could not be built, or the backend refused it (${built.code === null ? "interrupted" : `exit ${built.code}`}).`]),
      STAY_OR_CHOOSE].join(built.faults ? "\n" : " "))
    steps.backend = "passed"
    print("Putting the earlier code online…")
    steps.pages = "failed"
    record.deploymentUrl = await run("Page deployment", "vercel", ["deploy", "--prebuilt", "--prod"], path).then(deploymentUrl).catch((error: Error) => {
      throw new SiteStoppedError(`The backend of your site has the earlier code. It is not known which version of the pages is online. ${error.message} Run pnpm site:rollback ${chosen.number} again.`)
    })
    steps.pages = "passed"
    const result = await store.append(record).catch(() => print(`This version could not be saved in the list of your versions. Its backup remains at ${backupPath}.`))
    // Last: a rollback that was refused must not cost the last backup that can be restored.
    if (result) await store.retainBackups(keep, [backupPath]).catch(() => print(`Older backups could not be deleted. They are in ${store.backupsPath}.`))
    print(`Your earlier code is online: ${await publicAddress(path, tables) || record.deploymentUrl}.${result ? ` This is the ${versionName(result)}.` : ""}`)
    print("The next pnpm site:prod will put the code in your folder online again. Correct the block in your folder first, or the mistake comes back.")
    if (isOnline(live)) print(`To return to the code from before this rollback, run pnpm site:rollback ${live.number}.`)
    return result ?? undefined
  } catch (error) {
    if (agreed) await store.append(record).catch(() => print(`This version could not be saved in the list of your versions. Its backup remains at ${backupPath}.`))
    throw error
  } finally {
    if (!agreed) await store.discardIncompleteBackup(backupPath)
    if (folder) await removeCheckout(run, folder).catch(() => print(`Delete this temporary folder. It holds the settings of your live site: ${folder}`))
  }
}
