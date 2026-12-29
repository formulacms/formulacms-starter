import { unlinkSync } from "node:fs"
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { setTimeout } from "node:timers/promises"
import { readPlace } from "../../../lib/place"
import { LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST } from "../../../lib/site/list-source"
import { tableOfFile } from "../../../lib/site/own-tables"
import { assertBlocksInstalled, failureLine, parseBlockList } from "./block-uses"
import { checkedCommand, pageBuildEnvironment, runCommand, type CommandRunner } from "./process"
import { deploymentUrl, readVercelProject, type PushOptions } from "./push"
import { PushStore, readKeepBackups, RESTORE_PENDING, versionName, type PushRecord, type StepResult } from "./store"
import { assertPushIdentity, convexSelector, readBackendIdentity, selectPushTarget } from "./target"
import { diffBackups, ownTableLines, readBackup, restoreWarning, type BackupTables } from "./zip"
import { schemaValidation } from "./schema"
import { assertPaused, PAUSE_TEXT, pausedServer } from "./pause"
import { readMarker, removeMarker, writeMarker, type RestoreMarker } from "./marker"
import { checkPages, PageCheckError, type PageCheckOptions } from "./checks"

export const RESTORE_INTERRUPTED = "The backend may still be working. Run `pnpm site:restore` to finish the restore or undo it."
type SiteCode = Record<"sha" | "path" | "schema" | "off" | "on" | "server" | "paused", string>
const reportedFailures = new WeakSet<Error>()

export function reportRestoreFailure(error: unknown, print: (line: string) => void = console.error): void {
  if (error instanceof Error && reportedFailures.has(error)) return
  print(failureLine("Restore", error))
  if (error instanceof Error) reportedFailures.add(error)
}

export type RestoreOptions = PushOptions & {
  number?: number
  choose: (question: string) => Promise<string>
  pageChecks?: (options: PageCheckOptions) => Promise<void>
  pauseCheck?: (backendUrl: string) => Promise<void>
  signals?: Pick<NodeJS.Process, "on" | "removeListener">
}
export type RestoreResult = { outcome: "restored" | "undone" | "cancelled" | "downloaded"; record?: PushRecord }

export function parseRestoreArgs(args: string[]): number | undefined {
  if (!args.length) return undefined
  if (args.length !== 1 || !/^[1-9][0-9]*$/.test(args[0]) || !Number.isSafeInteger(Number(args[0]))) {
    throw new Error("Usage: pnpm site:restore [<number of a version>]")
  }
  return Number(args[0])
}

export async function restoreSite(options: RestoreOptions): Promise<RestoreResult> {
  const { root, number } = options
  if (readPlace(root) !== "child") throw new Error("site:restore only runs in a separate owner app, never the source repository.")
  const runner: CommandRunner = options.runner ?? runCommand
  const output = options.print ?? console.log
  let lastPrintedLine: string | undefined
  const print = (line: string) => {
    lastPrintedLine = line
    output(line)
  }
  const env: NodeJS.ProcessEnv = { ...options.env, FORMULACMS_PUSH_BUILD: "" }
  const run = (label: string, command: string, args: string[], cwd = root, privateFiles = false, childEnv = env) =>
    checkedCommand(runner, label, command, args, { cwd, env: childEnv, privateFiles, onFaults: (faults) => faults.forEach((fault) => print(fault)) })
  if (await run("Git status", "git", ["status", "--porcelain", "--untracked-files=all"])) {
    throw new Error("Some changes are not saved in Git yet. Commit them, then run pnpm site:restore again.")
  }
  const vercelProjectId = await readVercelProject(root, env)
  const target = selectPushTarget(env)
  /** Only a question, so it is asked again: for some time after an import the backend can be too busy to answer. */
  const identityOf = async (label: string, cwd: string, tries = 5): Promise<ReturnType<typeof readBackendIdentity>> => {
    let answer: string
    try { answer = await run(label, "pnpm", ["exec", "convex", "function-spec", ...convexSelector(target, "function-spec")], cwd) }
    catch (error) {
      if (tries === 1) throw error
      await setTimeout(6000)
      return identityOf(label, cwd, tries - 1)
    }
    return readBackendIdentity(answer, target)
  }
  const backend = await identityOf("Backend identity check", root)
  const store = await PushStore.create({ root, vercelProjectId, backend, home: options.home })
  // Kept outside backups/: listing and retention can never treat it as one.
  const comparisonPath = join(store.directory, "restore-comparison.tmp")
  const discardComparison = async () => {
    try { await unlink(comparisonPath) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  }
  await discardComparison() // A killed command may not have reached finally.
  let marker: RestoreMarker | null = null
  let interrupted = false
  let interruptWarningPrinted = false
  let completed = false
  const signals = options.signals ?? process
  // Readline can close on Ctrl-C without settling its pending question. Exit
  // cleanup must be synchronous; SIGKILL leftovers are removed at next start.
  const discardComparisonSync = () => {
    try { unlinkSync(comparisonPath) }
    catch { /* Signal/exit cleanup must never replace the restore message. */ }
  }
  const interrupt = () => {
    if (completed) return
    interrupted = true
    discardComparisonSync()
    if (marker && !interruptWarningPrinted) {
      interruptWarningPrinted = true
      if (marker.backendState && marker.phase !== "opening") print(PAUSE_TEXT.unfinished)
      print(RESTORE_INTERRUPTED)
    }
  }
  signals.on("SIGINT", interrupt)
  signals.on("SIGTERM", interrupt)
  signals.on("exit", discardComparisonSync)
  const assertRunning = () => { if (interrupted) throw new Error(RESTORE_INTERRUPTED) }
  try {
    marker = await readMarker(store)
    const resuming = marker !== null
    if (marker && number !== undefined) throw new Error(RESTORE_PENDING)
    const records = await store.readRecords()
    for (const record of records) assertPushIdentity({ backend, vercelProjectId }, record)
    // Unlike push's deploy --cmd, restore builds after the backend push. Supply
    // that verified backend URL explicitly rather than inheriting a dev URL.
    env.NEXT_PUBLIC_CONVEX_URL = backend.url
    const chosenNumber = marker?.chosenRecordNumber ?? number
    const chosen = chosenNumber === undefined
      ? records.findLast((row) => row.kind === "push" && row.steps.backend === "passed")
      : records.find((row) => row.number === chosenNumber && row.kind !== "backup" && row.steps.backend === "passed")
    if (!chosen) throw new Error(`${chosenNumber === undefined ? "There is no version to restore yet."
      : `There is no version with the number ${chosenNumber} that can be restored.`} Nothing was restored.`)
    const live = marker
      ? records.findLast((row) => row.kind !== "backup" && row.commitSha === marker!.liveCommitSha && row.steps.backend === "passed")
      : records.findLast((row) => row.kind !== "backup" && row.steps.backend === "passed")
    if (!live) throw new Error("The code that was live before this restore is not in the list of your versions. Nothing was restored.")
    const keep = await readKeepBackups(root)
    const readZip = options.readZip ?? readBackup
    const pageChecks = options.pageChecks ?? checkPages
    const privacy = (path: string, size: number) =>
      print(`Backup saved: ${path} (${size} bytes). It holds visitor messages and password hashes. Keep it private.`)
    const recordBackup = async (backupPath: string, size: number) => {
      await store.append({
        kind: "backup", utcTime: new Date().toISOString(), commitSha: live.commitSha, backend, vercelProjectId,
        backupPath, deploymentUrl: live.deploymentUrl, steps: { backup: "passed" },
      })
      privacy(backupPath, size)
      await store.retainBackups(keep, [chosen.backupPath, backupPath])
    }
    let listed: BackupTables | undefined
    let ownTables: string[] = []
    const saveBackup = async () => {
      const backupPath = store.newBackupPath()
      let size: number
      try {
        await run("Pre-restore backup", "pnpm", ["exec", "convex", "export", ...convexSelector(target, "export"),
          "--include-file-storage", "--path", backupPath], root, true)
        size = await store.finishBackup(backupPath)
      } catch (error) { await store.discardIncompleteBackup(backupPath); throw error }
      await recordBackup(backupPath, size)
      return backupPath
    }

    if (!marker) {
      await store.finishBackup(chosen.backupPath)
      // Read/validate the chosen layout before taking any new backup.
      const chosenTables = await readZip(chosen.backupPath)
      // The code of that version comes back with its data, so today's list does not count.
      const siteList = await run("Block list lookup", "git", ["ls-tree", "--name-only", chosen.commitSha, SITE_BLOCK_MANIFEST])
      const list = await run("Block list lookup", "git", ["show", `${chosen.commitSha}:${siteList || LIBRARY_BLOCK_MANIFEST}`])
      assertBlocksInstalled("restore", chosenTables, parseBlockList(list))
      assertRunning()
      await run("Pre-restore backup", "pnpm", ["exec", "convex", "export", ...convexSelector(target, "export"),
        "--include-file-storage", "--path", comparisonPath], root, true)
      assertRunning()
      if (!(await lstat(comparisonPath)).isFile()) throw new Error("The list of your versions and each backup must be a file, not a link.")
      await chmod(comparisonPath, 0o600)
      const size = (await lstat(comparisonPath)).size
      if (!size) throw new Error("The backend export produced an empty backup.")
      listed = await readZip(comparisonPath)
      const diff = diffBackups(chosenTables, listed)
      // The two versions can have other tables, and the rows of both are replaced.
      const files = await Promise.all([chosen, live].map(({ commitSha }) =>
        run("Table list lookup", "git", ["ls-tree", "--name-only", commitSha, "site/tables/"])))
      ownTables = [...new Set(files.join("\n").split("\n").flatMap((path) => tableOfFile(basename(path.trim())) ?? []))].sort()
      print(restoreWarning(chosen, diff, ownTables))
      const answer = (await options.choose(diff.hasChanges ? "Choose d, r or c [c]: " : "Choose r or c [c]: ")).trim().toLowerCase()
      assertRunning()
      if (answer === "d" && diff.hasChanges) {
        const backupPath = store.newBackupPath()
        await rename(comparisonPath, backupPath)
        await recordBackup(backupPath, size)
        return { outcome: "downloaded" }
      }
      if (answer !== "r") { print("Restore cancelled."); return { outcome: "cancelled" } }
      marker = {
        chosenRecordNumber: chosen.number, liveCommitSha: live.commitSha, phase: "restoring", lastStep: "confirmed", worktrees: [],
      }
      await writeMarker(store, marker, true)
    } else {
      if (marker.freshBackupPath) await store.finishBackup(marker.freshBackupPath)
      if (marker.phase === "restoring") await store.finishBackup(chosen.backupPath)
      print(`Resuming the ${marker.phase === "undoing" || marker.opens === "live" ? "undo" : "restore"}.`)
    }
    const state: RestoreMarker = marker
    const steps: Record<string, StepResult> = {}
    const step = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
      assertRunning()
      state.lastStep = name
      await writeMarker(store, state)
      print(`${state.phase === "undoing" || state.opens === "live" ? "Undo" : "Restore"}: ${name}…`)
      try {
        const result = await work()
        steps[`${state.phase}.${name}`] = "passed"
        if (!completed) {
          assertRunning()
          await writeMarker(store, state)
        }
        return result
      } catch (error) { steps[`${state.phase}.${name}`] = "failed"; throw error }
    }
    let settingsPath: string | undefined
    const prepareSettings = async (path: string) => {
      if (settingsPath !== path) await run("Vercel settings", "vercel", ["pull", "--yes", "--environment=production"], path, true)
      settingsPath = path
    }
    const checkout = async (sha: string): Promise<string> => {
      const work = join(store.directory, "work")
      await mkdir(work, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error })
      if (!(await lstat(work)).isDirectory() || (await lstat(work)).isSymbolicLink()) throw new Error("Restore work folder must be a real directory.")
      await chmod(work, 0o700)
      const path = await mkdtemp(join(work, `${state.phase}-`))
      state.worktrees.push(path)
      await writeMarker(store, state)
      await run("Temporary checkout", "git", ["worktree", "add", "--detach", path, sha], root, true)
      const installEnv = { ...env, CI: "true" }
      try { await run("Offline dependency install", "pnpm", ["install", "--frozen-lockfile", "--offline"], path, true, installEnv) }
      catch { assertRunning(); await run("Dependency install", "pnpm", ["install", "--frozen-lockfile"], path, true, installEnv) }
      await mkdir(join(path, ".vercel"), { mode: 0o700, recursive: true })
      if (!(await lstat(join(path, ".vercel"))).isDirectory()) throw new Error("Checkout .vercel must be a real directory.")
      await copyFile(join(root, ".vercel/project.json"), join(path, ".vercel/project.json"))
      await chmod(join(path, ".vercel/project.json"), 0o600)
      return path
    }
    const verifyCheckoutTarget = async (path: string) => {
      const actual = await identityOf("Checkout backend identity", path)
      assertPushIdentity({ backend: actual, vercelProjectId: await readVercelProject(path, env) }, chosen)
    }
    const codes = new Map<string, SiteCode>()
    /** A temporary checkout with its changed files, all checked here: before the site is touched. */
    const codeOf = async (sha: string): Promise<SiteCode> => {
      const ready = codes.get(sha)
      if (ready) return ready
      const path = await step("checkout", () => checkout(sha))
      const read = async (file: string) => {
        if (!(await lstat(join(path, file))).isFile()) throw new Error(`Checkout ${file} must be a regular file, not a link.`)
        return readFile(join(path, file), "utf8")
      }
      for (const folder of ["convex", "convex/_generated"]) {
        if (!(await lstat(join(path, folder))).isDirectory()) throw new Error(`Checkout ${folder} must be a real directory.`)
      }
      const schema = await read("convex/schema.ts"), server = await read("convex/_generated/server.js")
      const code: SiteCode = {
        sha, path, schema, server, paused: pausedServer(server),
        // Proof: typed ROOT tables only. Published payload text is checked by
        // real page responses below. Component schema changes are NOT supported.
        // https://docs.convex.dev/database/schemas#schemavalidation-boolean
        // "on" also when an owner had validation disabled in the saved source.
        off: schemaValidation(schema, false), on: schemaValidation(schema, true),
      }
      // Here only: right after an import a busy backend can miss this question,
      // and that would undo a restore that went well.
      await verifyCheckoutTarget(path)
      codes.set(sha, code)
      return code
    }
    const updateBackend = async (code: SiteCode, validation: "off" | "on", server: string, schema: string) => {
      const write = async (server: string, schema: string) => {
        await writeFile(join(code.path, "convex/_generated/server.js"), server)
        await writeFile(join(code.path, "convex/schema.ts"), schema)
      }
      await write(server, schema)
      state.backendState = { commitSha: code.sha, validation: "unknown" }
      await writeMarker(store, state)
      // Without codegen: Convex would write server.js again.
      await run(`Update of the backend with validation ${validation}`, "pnpm",
        ["deploy:backend", ...convexSelector(target, "deploy"), "-y", "--codegen", "disable"], code.path)
      state.backendState.validation = validation
      // The recorded source again, for the page build and the opening.
      await write(code.server, code.schema)
    }
    /** Close, back up, replace, check. The live code closes: only it knows every block of today's content. */
    const replaceContent = async (record: PushRecord) => {
      const now = await codeOf(live.commitSha), next = await codeOf(record.commitSha)
      // Hosting settings can be missing in an undo: only its pages need them.
      if (state.phase === "restoring") await prepareSettings(next.path)
      await step("close", async () => {
        await updateBackend(now, "off", now.paused, now.off)
        await (options.pauseCheck ?? assertPaused)(backend.url)
        print(PAUSE_TEXT.closed)
      })
      if (!state.freshBackupPath) await step("backup", async () => {
        const backupPath = await saveBackup()
        if (listed) {
          const late = diffBackups(listed, await readZip(backupPath))
          state.late = { pages: late.pagesAdded.length + late.pagesChanged.length, messages: late.messages, ownTables: ownTableLines(late, ownTables) }
        }
        state.freshBackupPath = backupPath
      })
      const backup = state.phase === "restoring" ? chosen.backupPath : state.freshBackupPath!
      await step("import", async () => {
        // An interrupted CLI does not cancel an import. Convex does imports one
        // after the other, so the same import again also waits for the first.
        state.importStarted = true
        state.dataBackupPath = undefined
        await writeMarker(store, state)
        await run("Backup import", "pnpm", [
          "exec", "convex", "import", ...convexSelector(target, "import"), "--replace-all", "-y", backup,
        ], next.path)
        state.dataBackupPath = backup
      })
      await step("validation-on", async () => {
        await updateBackend(next, "on", next.paused, next.on)
        state.backendComplete = true
      })
    }
    const pages = async (record: PushRecord): Promise<void> => {
      const { path } = await codeOf(record.commitSha)
      await step("pages-build", async () => {
        await prepareSettings(path)
        const buildEnv = await pageBuildEnvironment(root, env, backend.url, path)
        await run("Page build", "vercel", ["build", "--prod", "--yes"], path, false, buildEnv)
      })
      const url = deploymentUrl(await step("pages-deploy", async () => {
        // Written first, and kept after a failure: Vercel can finish a deployment that got no answer here.
        state.pagesOnline ??= "unknown"
        await writeMarker(store, state)
        return run("Page deployment", "vercel", ["deploy", "--prebuilt", "--prod"], path)
      }))
      state.pagesOnline = url
      await step("page-checks", async () => {
        try { await pageChecks({ backendUrl: backend.url, env, deploymentUrl: url }) }
        catch (error) {
          assertRunning()
          if (state.phase !== "undoing" || !(error instanceof PageCheckError) ||
            error.kind !== "non-public" || error.finalPage?.path !== "/setup") throw error
          print(`The site before this restore was not set up yet. Open ${error.finalPage.origin}/setup to finish setting it up.`)
        }
        state.failedPageCheck = undefined
        await writeMarker(store, state)
      })
    }
    /** Before an import can have started there is nothing to put back but code. */
    const undo = async (error: unknown): Promise<void> => {
      assertRunning()
      print(error instanceof Error ? error.message : String(error))
      print(`Restore did not pass. Undoing it${state.importStarted ? " with the pre-restore backup" : ""}…`)
      state.failedPageCheck = undefined
      if (!state.importStarted) { state.opens = "live"; return }
      state.phase = "undoing"
      state.backendComplete = undefined
      state.lastStep = "starting-undo"
      await writeMarker(store, state)
      await replaceContent(live)
    }
    const removeCheckout = async (path: string) => {
      try { await lstat(path) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return
        throw error
      }
      try { await run("Remove temporary checkout", "git", ["worktree", "remove", "--force", path]) }
      catch (error) {
        // worktree add may have failed after mkdtemp but before registration.
        // rmdir only removes an empty directory; it cannot erase any checkout.
        try { await rmdir(path) } catch { throw error }
      }
    }
    try {
      if (state.phase === "restoring") {
        try {
          if (!state.backendComplete) await replaceContent(chosen)
          await pages(chosen)
        } catch (error) {
          assertRunning()
          if (!state.backendState) throw error
          // Nothing was touched in this run, and an undo needs the same preparation.
          if (state.importStarted && state.lastStep === "checkout") throw error
          if (state.backendComplete) {
            // The first failure of the pages stops, the same one again undoes.
            const check = error instanceof PageCheckError ? error.check : state.lastStep
            if (!(error instanceof PageCheckError && error.kind === "non-public") && !(resuming && state.failedPageCheck === check)) {
              state.failedPageCheck = check
              await writeMarker(store, state)
              throw error
            }
          }
          await undo(error)
        }
      } else if (state.phase === "undoing" && !state.backendComplete) await replaceContent(live)
      // Outside the restoring catch: undo pages can stop, never undo again. Pages
      // that never changed need nothing, so the site also opens without Vercel.
      if (state.phase === "undoing" && state.pagesOnline) await pages(live)
      // From here on the site can take new messages: going on only opens it.
      state.opens ??= state.phase === "undoing" ? "live" : "chosen"
      state.phase = "opening"
      const opened = state.opens === "live" ? live : chosen
      const code = await codeOf(opened.commitSha)
      await step("open", () => updateBackend(code, "on", code.server, code.schema))
      const result = await step("record", async () => {
        const record = state.opens === "live" && !state.importStarted ? undefined : await store.append({
          kind: "restore", utcTime: new Date().toISOString(), commitSha: opened.commitSha, backend, vercelProjectId,
          backupPath: state.opens === "chosen" ? chosen.backupPath : state.freshBackupPath!,
          deploymentUrl: state.pagesOnline ?? live.deploymentUrl, steps: { ...steps, backend: "passed",
            ...(state.pagesOnline ? { pages: "passed", pageChecks: "passed" } : { pages: live.steps.pages ?? "not_run" }) },
        })
        await removeMarker(store)
        completed = true
        return record
      })
      // These are our detached checkouts only. Generated files and installs are
      // disposable; --force is bounded to marker paths validated by readMarker.
      for (const worktree of [...state.worktrees]) {
        try { await removeCheckout(worktree) }
        catch { print(`Warning: temporary checkout left at ${worktree}.`) }
      }
      try { await store.retainBackups(keep, [state.freshBackupPath ?? chosen.backupPath, chosen.backupPath]) }
      catch { print(`Pre-restore backup: ${state.freshBackupPath}`) }
      if (result && state.opens === "chosen") {
        print(`Restore finished. ${PAUSE_TEXT.finished(versionName(chosen))} This restore is saved as the ${versionName(result)}.`)
        if (state.late && (state.late.pages || state.late.messages)) print(PAUSE_TEXT.late(state.late, state.freshBackupPath!))
        if (state.late?.ownTables?.length) [PAUSE_TEXT.lateTables(state.freshBackupPath!), ...state.late.ownTables].forEach(print)
        return { outcome: "restored", record: result }
      }
      print(result ? `The restore was undone. The pre-restore code and data are back. ${PAUSE_TEXT.undone} ${PAUSE_TEXT.signIn}`
        : `The restore was undone. Your content was not replaced. ${PAUSE_TEXT.undone}`)
      return { outcome: "undone", record: result }
    } catch (error) {
      // A preparation refusal has changed no backend. Do not strand the owner
      // behind a marker that can only repeat that same refusal.
      if (!interrupted && !state.backendState) {
        await removeMarker(store)
        for (const path of state.worktrees) {
          try { await removeCheckout(path) }
          catch { print(`Warning: temporary checkout left at ${path}.`) }
        }
        print("Restore stopped before changing the site.")
        throw error
      }
      if (interrupted) throw error
      const failure = error instanceof Error ? error : new Error("The command did not finish.")
      reportRestoreFailure(failure, print)
      print(`Restore stopped at ${state.phase}: ${state.lastStep}.`)
      if (state.phase === "undoing") {
        const code = state.backendState?.validation === "unknown" ? "unknown (an update of the backend did not finish)" : state.backendState?.commitSha ?? "unknown"
        print(`Undo did not finish. Last confirmed code: ${code}, schema validation ${state.backendState?.validation ?? "unknown"}; data = ${state.dataBackupPath ?? "unknown (an interrupted import may still be running)"}.`)
      } else print("The restore is not complete. The backend may still be working; pages may still show the previous code.")
      if (state.freshBackupPath) print(`Pre-restore backup: ${state.freshBackupPath}`)
      if (state.phase !== "opening") print(PAUSE_TEXT.unfinished)
      print(state.phase === "undoing" && ["pages-build", "pages-deploy", "page-checks"].includes(state.lastStep)
        ? "Run `pnpm site:restore` to try the pages again."
        : "Run `pnpm site:restore` to finish it.")
      throw failure
    }
  } catch (error) {
    if (interrupted && marker) {
      const failure = error instanceof Error ? error : new Error("The command did not finish.")
      if (failure.message === RESTORE_INTERRUPTED) reportedFailures.add(failure)
      else reportRestoreFailure(failure, print)
      if (lastPrintedLine !== RESTORE_INTERRUPTED) print(RESTORE_INTERRUPTED)
      throw failure
    }
    throw error
  } finally {
    signals.removeListener("SIGINT", interrupt)
    signals.removeListener("SIGTERM", interrupt)
    signals.removeListener("exit", discardComparisonSync)
    await discardComparison()
  }
}
