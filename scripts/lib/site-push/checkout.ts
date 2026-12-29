import { chmod, copyFile, lstat, mkdir, mkdtemp, rmdir } from "node:fs/promises"
import { join } from "node:path"
import { LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST } from "../../../lib/site/list-source"
import { parseBlockList, type CodeBlocks } from "./block-uses"

type Run = (label: string, command: string, args: string[], cwd?: string, privateFiles?: boolean, childEnv?: NodeJS.ProcessEnv) => Promise<string>

/** The code of one commit in its own private folder, ready to build. The folder and the branch of the owner stay as they are. */
export async function addCheckout({ root, directory, env, run, name, sha, onFolder, assertRunning = () => {} }: {
  root: string; directory: string; env: NodeJS.ProcessEnv; run: Run; name: string; sha: string
  onFolder: (path: string) => Promise<void> | void; assertRunning?: () => void
}): Promise<string> {
  const work = join(directory, "work")
  await mkdir(work, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error })
  if (!(await lstat(work)).isDirectory() || (await lstat(work)).isSymbolicLink()) throw new Error("Restore work folder must be a real directory.")
  await chmod(work, 0o700)
  const path = await mkdtemp(join(work, `${name}-`))
  await onFolder(path)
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

export async function removeCheckout(run: Run, path: string): Promise<void> {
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

/** The blocks that the code of a commit has. Its files are not needed in the folder. */
export async function blocksOfCommit(run: Run, sha: string): Promise<CodeBlocks> {
  const siteList = await run("Block list lookup", "git", ["ls-tree", "--name-only", sha, SITE_BLOCK_MANIFEST])
  return parseBlockList(await run("Block list lookup", "git", ["show", `${sha}:${siteList || LIBRARY_BLOCK_MANIFEST}`]))
}
