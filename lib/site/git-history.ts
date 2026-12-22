import { spawnSync } from "node:child_process"

/**
 * What Git knows about a path of a site, for the first-copy step and the site
 * check. Every call runs in the child's own folder, so a child that is a
 * subfolder of a larger repository gets answers about its own `site/` only.
 *
 * Git exit code 128 ("not a repository", "no commits yet") and a missing Git
 * program both mean "no history". Any other failure means Git could not tell:
 * the callers refuse and print what to check. Nothing here writes to the
 * repository (`--no-optional-locks` keeps `git status`-like reads from
 * rewriting the index).
 */

type GitResult = { status: number | null; stdout: string; missing: boolean }

/** `literal: false` is for commands that refuse pathspec options (`check-ignore`). */
function git(root: string, args: string[], literal = true): GitResult {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" } as NodeJS.ProcessEnv
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[name]
  const result = spawnSync("git", ["--no-optional-locks", ...(literal ? ["--literal-pathspecs"] : []), "-C", root, ...args], {
    encoding: "utf8",
    env,
    maxBuffer: 64 * 1024 * 1024,
  })
  const missing = (result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT"
  return { status: result.status, stdout: result.stdout ?? "", missing }
}

/** Git answered something that is neither a result nor "no history". */
export class GitUnknownError extends Error {
  constructor(readonly args: string[]) {
    super(`Git could not answer \`git ${args.join(" ")}\`.`)
    this.name = "GitUnknownError"
  }
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.length > 0)
}

/** `status` 0 gives the output; 128 (or no Git program) gives `null`; anything else throws. */
function ask(root: string, args: string[]): string | null {
  const result = git(root, args)
  if (result.missing || result.status === 128) return null
  if (result.status !== 0) throw new GitUnknownError(args)
  return result.stdout
}

export type GitFacts = { repository: boolean; head: boolean; shallow: boolean }

export function gitFacts(root: string): GitFacts {
  const inside = ask(root, ["rev-parse", "--is-inside-work-tree"])
  if (inside === null || inside.trim() !== "true") return { repository: false, head: false, shallow: false }
  const head = git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
  if (head.status !== 0 && head.status !== 1 && head.status !== 128) throw new GitUnknownError(["rev-parse", "--verify", "HEAD"])
  const shallow = ask(root, ["rev-parse", "--is-shallow-repository"])
  return { repository: true, head: head.status === 0, shallow: shallow?.trim() === "true" }
}

export type GitCopy =
  | { kind: "none" }
  | { kind: "found"; command: string }
  | { kind: "unknown"; command: string }

function quote(path: string): string {
  return /^[A-Za-z0-9._/-]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`
}

function treeFiles(root: string, rev: string, pathspec: string): string[] {
  return lines(ask(root, ["ls-tree", "-r", "--name-only", rev, "--", pathspec]) ?? "")
}

/**
 * Whether Git has `pathspec` (a file or `site/`) although it is gone from the
 * disk, and the exact command that brings it back:
 * - HEAD has it and the index still lists all of it (the deletion is not
 *   staged): `git restore <path>`;
 * - HEAD has it and the deletion is staged: plain `git restore` would find
 *   nothing, so the command names HEAD and both places;
 * - only the index has it (added, never committed): `git restore <path>`;
 * - only an earlier commit has it: the newest commit whose tree still has it,
 *   which is the one before the deletion and never the deletion itself.
 * The caller runs the command in the child's folder.
 */
export function findGitCopy(root: string, pathspec: string): GitCopy {
  const spec = pathspec
  try {
    const facts = gitFacts(root)
    if (!facts.repository) return { kind: "none" }
    const indexed = new Set(lines(ask(root, ["ls-files", "--", spec]) ?? ""))
    if (facts.head) {
      const committed = treeFiles(root, "HEAD", spec)
      if (committed.length > 0) {
        const indexKeepsAll = committed.every((file) => indexed.has(file))
        return {
          kind: "found",
          command: indexKeepsAll
            ? `git restore ${quote(spec)}`
            : `git restore --source=HEAD --staged --worktree ${quote(spec)}`,
        }
      }
    }
    if (indexed.size > 0) return { kind: "found", command: `git restore ${quote(spec)}` }
    if (facts.head) {
      const commits = lines(ask(root, ["log", "--format=%H", "-n", "200", "--", spec]) ?? "")
      for (const commit of commits) {
        if (treeFiles(root, commit, spec).length > 0) return { kind: "found", command: `git restore --source=${commit} ${quote(spec)}` }
      }
    }
    return { kind: "none" }
  } catch (error) {
    if (error instanceof GitUnknownError) return { kind: "unknown", command: `git log -- ${quote(spec)}` }
    throw error
  }
}

/** True while HEAD has at least one file under `site/`. No Git, no commit: false. */
export function siteHasCommit(root: string): boolean {
  try {
    const facts = gitFacts(root)
    return facts.repository && facts.head && treeFiles(root, "HEAD", "site/").length > 0
  } catch (error) {
    if (error instanceof GitUnknownError) return false
    throw error
  }
}

/**
 * Files under `site/` that Git lists as changed, staged or untracked (so not
 * committed as they are on the disk), sorted. `null` when Git cannot tell: no
 * repository, no Git program, or any Git failure. Read-only.
 */
export function uncommittedSiteFiles(root: string): string[] | null {
  const result = git(root, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "site/"])
  if (result.missing || result.status !== 0) return null
  return result.stdout
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3))
    .sort()
}

/**
 * Whether Git ignores `path` (`git check-ignore`). `true` for ignored, `false`
 * for not ignored (a tracked file is never ignored), `null` when Git cannot
 * tell. Read-only.
 */
export function isIgnoredByGit(root: string, path: string): boolean | null {
  const result = git(root, ["check-ignore", "-q", "--", path], false)
  if (result.missing) return null
  if (result.status === 0) return true
  if (result.status === 1) return false
  return null
}

export function isShallowRepository(root: string): boolean {
  try {
    return gitFacts(root).shallow
  } catch (error) {
    if (error instanceof GitUnknownError) return false
    throw error
  }
}

export const SHALLOW_NOTE =
  "This copy has no full Git history, so formulacms cannot see whether this site already had a site/ folder. If it had one, remove nothing. Run `git fetch --unshallow`, then `git log -- site/`."
