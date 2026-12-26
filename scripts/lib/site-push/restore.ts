import { unlinkSync } from "node:fs"
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readPlace } from "../../../lib/place"
import { LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST } from "../../../lib/site/list-source"
import { assertBlocksInstalled, failureLine, parseBlockList } from "./block-uses"
import { checkedCommand, pageBuildEnvironment, runCommand, type CommandRunner } from "./process"
import { deploymentUrl, readVercelProject, type PushOptions } from "./push"
import { PushStore, readKeepBackups, RESTORE_PENDING, type PushRecord, type StepResult } from "./store"
import { assertPushIdentity, convexSelector, readBackendIdentity, selectPushTarget } from "./target"
import { diffBackups, readBackup, restoreWarning } from "./zip"
import { schemaValidation } from "./schema"
import { readMarker, removeMarker, writeMarker, type RestoreMarker } from "./marker"
import { checkPages, PageCheckError, type PageCheckOptions } from "./checks"

export const RESTORE_INTERRUPTED = "The backend may still be working. Run `pnpm site:restore` to finish the restore or undo it."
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
  signals?: Pick<NodeJS.Process, "on" | "removeListener">
}
export type RestoreResult = { outcome: "restored" | "undone" | "cancelled" | "downloaded"; record?: PushRecord }

export function parseRestoreArgs(args: string[]): number | undefined {
  if (!args.length) return undefined
  if (args.length !== 1 || !/^[1-9][0-9]*$/.test(args[0]) || !Number.isSafeInteger(Number(args[0]))) {
    throw new Error("Usage: pnpm site:restore [<push number>]")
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
    checkedCommand(runner, label, command, args, { cwd, env: childEnv, privateFiles })
  if (await run("Git status", "git", ["status", "--porcelain", "--untracked-files=all"])) {
    throw new Error("The working tree has uncommitted changes. Commit them before running pnpm site:restore.")
  }
  const vercelProjectId = await readVercelProject(root, env)
  const target = selectPushTarget(env)
  const backend = readBackendIdentity(await run("Backend identity check", "pnpm", [
    "exec", "convex", "function-spec", ...convexSelector(target, "function-spec"),
  ]), target)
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
    if (!chosen) throw new Error("That push record is not available. Nothing was restored.")
    const live = marker
      ? records.findLast((row) => row.kind !== "backup" && row.commitSha === marker!.liveCommitSha && row.steps.backend === "passed")
      : records.findLast((row) => row.kind !== "backup" && row.steps.backend === "passed")
    if (!live) throw new Error("The code live before restore has no push record. Nothing was restored.")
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
    const saveBackup = async () => {
      const backupPath = store.newBackupPath()
      let size: number
      try {
        await run("Pre-restore backup", "pnpm", ["exec", "convex", "export", ...convexSelector(target, "export"),
          "--include-file-storage", "--path", backupPath], root, true)
        size = await store.finishBackup(backupPath)
      } catch (error) { await store.discardIncompleteBackup(backupPath); throw error }
      await recordBackup(backupPath, size)
      return { backupPath, size }
    }

    if (!marker) {
      await store.finishBackup(chosen.backupPath)
      // Read/validate the chosen layout before taking any new backup.
      const chosenTables = await readZip(chosen.backupPath)
      // The code of that push comes back with its data, so today's list does not count.
      const siteList = await run("Block list lookup", "git", ["ls-tree", "--name-only", chosen.commitSha, SITE_BLOCK_MANIFEST])
      const list = await run("Block list lookup", "git", ["show", `${chosen.commitSha}:${siteList || LIBRARY_BLOCK_MANIFEST}`])
      assertBlocksInstalled("restore", chosenTables, parseBlockList(list))
      assertRunning()
      await run("Pre-restore backup", "pnpm", ["exec", "convex", "export", ...convexSelector(target, "export"),
        "--include-file-storage", "--path", comparisonPath], root, true)
      assertRunning()
      if (!(await lstat(comparisonPath)).isFile()) throw new Error("A push record or backup must be a regular file, not a link.")
      await chmod(comparisonPath, 0o600)
      const size = (await lstat(comparisonPath)).size
      if (!size) throw new Error("The backend export produced an empty backup.")
      const diff = diffBackups(chosenTables, await readZip(comparisonPath))
      print(restoreWarning(chosen, diff))
      const answer = (await options.choose(diff.hasChanges ? "Choose d, r or c [c]: " : "Choose r or c [c]: ")).trim().toLowerCase()
      assertRunning()
      if (answer === "d" && diff.hasChanges) {
        const backupPath = store.newBackupPath()
        await rename(comparisonPath, backupPath)
        await recordBackup(backupPath, size)
        return { outcome: "downloaded" }
      }
      if (answer !== "r") { print("Restore cancelled."); return { outcome: "cancelled" } }
      // The warning may wait indefinitely. Only this post-confirmation export
      // is recent enough to be the undo source.
      const fresh = await saveBackup()
      assertRunning()
      marker = {
        chosenRecordNumber: chosen.number, freshBackupPath: fresh.backupPath, liveCommitSha: live.commitSha,
        phase: "restoring", lastStep: "confirmed", worktrees: [],
        backendState: { commitSha: live.commitSha, validation: "on" }, dataBackupPath: fresh.backupPath,
      }
      await writeMarker(store, marker, true)
    } else {
      await store.finishBackup(marker.freshBackupPath)
      if (marker.phase === "restoring") await store.finishBackup(chosen.backupPath)
      print(`Resuming the ${marker.phase === "undoing" ? "undo" : "restore"}.`)
    }
    const state: RestoreMarker = marker
    const steps: Record<string, StepResult> = {}
    let backendTouched = false
    const step = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
      assertRunning()
      state.lastStep = name
      await writeMarker(store, state)
      print(`${state.phase === "undoing" ? "Undo" : "Restore"}: ${name}…`)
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
    const prepareSettings = async (path: string) => {
      await run("Vercel settings", "vercel", ["pull", "--yes", "--environment=production"], path, true)
      state.settingsPrepared = { checkoutPath: path, ready: true }
      await writeMarker(store, state)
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
      state.settingsPrepared = { checkoutPath: path, ready: false }
      await writeMarker(store, state)
      try { await prepareSettings(path) }
      catch (error) {
        assertRunning()
        // Undo's backend target is supplied by the owner env and explicit flags.
        // A hosting settings failure must not prevent recovering code and data.
        if (state.phase !== "undoing") throw error
      }
      return path
    }
    const verifyCheckoutTarget = async (path: string) => {
      const actual = readBackendIdentity(await run("Checkout backend identity", "pnpm", [
        "exec", "convex", "function-spec", ...convexSelector(target, "function-spec"),
      ], path), target)
      assertPushIdentity({ backend: actual, vercelProjectId: await readVercelProject(path, env) }, chosen)
    }
    const backendSequence = async (record: PushRecord, backup: string): Promise<string> => {
      const path = await step("checkout", () => checkout(record.commitSha))
      if (!(await lstat(join(path, "convex"))).isDirectory()) throw new Error("Checkout convex must be a real directory.")
      const schemaPath = join(path, "convex/schema.ts")
      if (!(await lstat(schemaPath)).isFile()) throw new Error("Checkout convex/schema.ts must be a regular file, not a link.")
      const schema = await readFile(schemaPath, "utf8")
      // Proof: typed ROOT tables only. Published payload text is checked by
      // real page responses below. Component schema changes are NOT supported.
      // https://docs.convex.dev/database/schemas#schemavalidation-boolean
      const off = schemaValidation(schema, false)
      const on = schemaValidation(schema, true)
      await step("validation-off", async () => {
        await verifyCheckoutTarget(path)
        await writeFile(schemaPath, off)
        backendTouched = true
        state.backendState = { commitSha: record.commitSha, validation: "unknown" }
        await writeMarker(store, state)
        await run("Validation-off backend push", "pnpm", ["deploy:backend", ...convexSelector(target, "deploy"), "-y"], path)
        state.backendState.validation = "off"
      })
      await step("import", async () => {
        state.dataBackupPath = undefined // An interrupted CLI does not cancel an import.
        await writeMarker(store, state)
        await run("Backup import", "pnpm", [
          "exec", "convex", "import", ...convexSelector(target, "import"), "--replace-all", "-y", backup,
        ], path)
        state.dataBackupPath = backup
      })
      await step("validation-on", async () => {
        // Set true even if an owner had validation disabled in the saved source.
        await writeFile(schemaPath, on)
        await verifyCheckoutTarget(path)
        await run("Validation-on backend push", "pnpm", ["deploy:backend", ...convexSelector(target, "deploy"), "-y"], path)
        state.backendState = { commitSha: record.commitSha, validation: "on" }
        // Preserve the recorded source for the page build and clean removal.
        await writeFile(schemaPath, schema)
        state.backendComplete = { phase: state.phase, checkoutPath: path }
        await writeMarker(store, state)
      })
      return path
    }
    const pages = async (path: string): Promise<string> => {
      await step("pages-build", async () => {
        if (state.settingsPrepared?.checkoutPath !== path || !state.settingsPrepared.ready) {
          await prepareSettings(path)
        }
        const buildEnv = await pageBuildEnvironment(root, env, backend.url, path)
        await run("Page build", "vercel", ["build", "--prod", "--yes"], path, false, buildEnv)
      })
      const url = deploymentUrl(await step("pages-deploy", () => run("Page deployment", "vercel", ["deploy", "--prebuilt", "--prod"], path)))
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
      return url
    }
    const undo = async (): Promise<string> => {
      assertRunning()
      print("Restore did not pass. Undoing it with the pre-restore backup…")
      state.phase = "undoing"
      state.backendComplete = undefined
      state.failedPageCheck = undefined
      state.lastStep = "starting-undo"
      await writeMarker(store, state)
      return backendSequence(live, state.freshBackupPath)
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
      let path: string
      if (state.backendComplete) {
        // Reuse the completed backend for pages. Only a failed check below can
        // require the one-time undo over writes made since it finished.
        path = state.backendComplete.checkoutPath
        let exists = false
        try { exists = (await lstat(path)).isDirectory() }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
        if (!exists) {
          path = await step("checkout", () => checkout(state.phase === "restoring" ? chosen.commitSha : live.commitSha))
          state.backendComplete.checkoutPath = path
          await writeMarker(store, state)
        }
      } else if (state.phase === "restoring") {
        try { path = await backendSequence(chosen, chosen.backupPath) }
        catch (error) {
          assertRunning()
          if (!backendTouched) throw error
          // One undo, including an import failure; never clear tables or loop.
          path = await undo()
        }
      } else { path = await backendSequence(live, state.freshBackupPath) }
      let url: string
      try { url = await pages(path) }
      catch (error) {
        assertRunning()
        if (state.phase !== "restoring" || state.lastStep !== "page-checks") throw error
        const check = error instanceof PageCheckError ? error.check : "page-checks"
        if ((error instanceof PageCheckError && error.kind === "non-public") ||
          (resuming && state.failedPageCheck === check)) {
          print(error instanceof Error ? error.message : String(error))
          path = await undo()
          // Outside the restoring catch: undo pages can stop, never undo again.
          url = await pages(path)
        } else {
          state.failedPageCheck = check
          await writeMarker(store, state)
          throw error
        }
      }
      const restored = state.phase === "restoring" ? chosen : live
      const result = await step("record", async () => {
        const record = await store.append({
          kind: "restore", utcTime: new Date().toISOString(), commitSha: restored.commitSha, backend, vercelProjectId,
          backupPath: state.phase === "restoring" ? chosen.backupPath : state.freshBackupPath,
          deploymentUrl: url, steps: { ...steps, backend: "passed", pages: "passed", pageChecks: "passed" },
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
      try { await store.retainBackups(keep, [state.freshBackupPath, chosen.backupPath]) }
      catch { print(`Pre-restore backup: ${state.freshBackupPath}`) }
      print(state.phase === "restoring" ? `Restore ${result.number} finished.` : "The restore was undone. The pre-restore code and data are back.")
      return { outcome: state.phase === "restoring" ? "restored" : "undone", record: result }
    } catch (error) {
      // A first-run preparation refusal has changed no backend. Do not strand
      // the owner behind a marker that can only repeat that same refusal.
      if (!interrupted && !resuming && !backendTouched) {
        await removeMarker(store)
        for (const path of state.worktrees) {
          try { await removeCheckout(path) }
          catch { print(`Warning: temporary checkout left at ${path}.`) }
        }
        print("Restore stopped before changing the site. The pre-restore backup was kept.")
        throw error
      }
      if (interrupted) throw error
      const failure = error instanceof Error ? error : new Error("The command did not finish.")
      reportRestoreFailure(failure, print)
      print(`Restore stopped at ${state.phase}: ${state.lastStep}.`)
      if (state.phase === "undoing") {
        const code = state.backendState?.validation === "unknown" ? "unknown (a backend push did not finish)" : state.backendState?.commitSha ?? "unknown"
        print(`Undo did not finish. Last confirmed code: ${code}, schema validation ${state.backendState?.validation ?? "unknown"}; data = ${state.dataBackupPath ?? "unknown (an interrupted import may still be running)"}.`)
      } else print("The restore is not complete. The backend may still be working; pages may still show the previous code.")
      print(`Pre-restore backup: ${state.freshBackupPath}`)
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
