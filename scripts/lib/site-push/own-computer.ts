import { readRemovals } from "../../../lib/site/removed-fields"
import { checkedCommand, runCommand, type CommandRunner } from "./process"
import { PushStore } from "./store"
import { readBackendIdentity } from "./target"

/** `pnpm dev` does on this computer what `site:prod` does on the live site: first a backup, then the words of removed fields go. */
export async function deleteRemovedWords({ root, env, print = console.log, runner = runCommand, home }: {
  root: string; env: NodeJS.ProcessEnv; print?: (line: string) => void; runner?: CommandRunner; home?: string
}): Promise<void> {
  // Only the own backend of `convex dev`: a live one gets its backup from `site:prod`.
  if (!/^(?:dev|local|anonymous):/.test(env.CONVEX_DEPLOYMENT ?? "") || env.CONVEX_DEPLOY_KEY || env.CONVEX_SELF_HOSTED_URL) return
  const convex = (label: string, ...args: string[]) =>
    checkedCommand(runner, label, "pnpm", ["exec", "convex", ...args], { cwd: root, env, privateFiles: true })
  try {
    const removals = readRemovals(root)
    if (removals.length === 0) return
    const input = JSON.stringify({ removals })
    if (JSON.parse(await convex("Reading the removed fields", "run", "cms/removedFields:pending", input)) !== true) return
    const backend = readBackendIdentity(await convex("Backend identity check", "function-spec"), { selector: [] })
    const store = await PushStore.create({ root, vercelProjectId: "own-computer", backend, home })
    const path = store.newBackupPath()
    await convex("Backend backup", "export", "--include-file-storage", "--path", path)
    await store.finishBackup(path)
    await convex("Deleting the words", "run", "cms/removedFields:run", input)
    print(`[formulacms] The words of the removed fields are deleted on this computer. The backup from before: ${path}`)
  } catch (error) {
    print(`[formulacms] The words of removed fields are not deleted: ${error instanceof Error ? error.message : "the command did not finish."} The next start of pnpm dev tries it again.`)
  }
}
