import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** What is at a path that the release names. It opens no file and does not ask Git, so call it before any read.
 * A path outside the project and a private file throw. Links and directories (including submodules) are unsupported. */
export function shippedKind(root: string, path: string): "file" | "absent" | "unsupported" {
  if (!path || path.startsWith("/") || path.split("/").some((p) => p === ".." || p === ".")) {
    throw new Error(`Expected a relative path: ${path}`)
  }
  if (path.split("/").some((part) => part === ".env" || part === ".env.local" || part === "private-state.json")) throw new Error("Refusing to hash a private file")
  let current = root
  const parts = path.split("/")
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index])
    let stats
    try {
      stats = lstatSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent"
      throw error
    }
    if (stats.isSymbolicLink()) return "unsupported"
    if (index < parts.length - 1) {
      if (!stats.isDirectory() || existsSync(join(current, ".git"))) return "unsupported"
    } else if (!stats.isFile()) return "unsupported"
  }
  return "file"
}

/** Hash committed bytes for a clean tracked file, working bytes otherwise. */
export function shippedHash(root: string, path: string): string | null | "unsupported" {
  const kind = shippedKind(root, path)
  if (kind !== "file") return kind === "absent" ? null : kind
  // Literal paths: to Git, `app/[id]/page.tsx` is also a pattern.
  const git = (args: string[]) => spawnSync("git", ["--literal-pathspecs", "-C", root, ...args], { encoding: "buffer", maxBuffer: 201 * 1024 * 1024 })
  const repo = git(["rev-parse", "--is-inside-work-tree"])
  let bytes: Buffer
  if (repo.status === 0 && repo.stdout.toString().trim() === "true") {
    const status = git(["status", "--porcelain=v1", "--untracked-files=all", "--", path])
    if (status.status !== 0) throw new Error(`Cannot inspect git status for ${path}`)
    const tracked = git(["ls-files", "--error-unmatch", "--", path])
    if (tracked.status === 0 && status.stdout.length === 0) {
      // `HEAD:./path` is relative to the child's own folder. Plain `HEAD:path` is
      // relative to the top of the repository, which is wrong for a child that
      // sits in a subfolder of a larger repository (B576).
      const blob = git(["show", `HEAD:./${path}`])
      if (blob.status !== 0) throw new Error(`Cannot read committed file ${path}`)
      bytes = blob.stdout
    } else bytes = readFileSync(join(root, path))
  } else bytes = readFileSync(join(root, path))
  return createHash("sha256").update(bytes).digest("hex")
}
