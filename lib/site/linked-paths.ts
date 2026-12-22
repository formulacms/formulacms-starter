import { lstatSync, statSync } from "node:fs"
import { join } from "node:path"
import { rootFile } from "../blocks/authoring/paths"

/**
 * The one door through which the site commands write. No code under `lib/site`
 * writes, moves or deletes a file or folder through a link: it asks
 * `guardedPath` first. The check itself is the repository's existing
 * root-relative guard (`rootFile`), which refuses a link anywhere on the path,
 * a path that leaves the project, a hard link and a file that is not plain.
 * This module only turns its answer into a message for the site owner, naming
 * the path that is wrong. The words of the guard itself never reach the owner.
 *
 * A command checks every target of its run before it changes anything (see
 * `decide` in `first-copies.ts` and `remove-part.ts`), and each writer checks
 * again at the moment it writes. A refused run changes nothing.
 */

export const NOTHING_CHANGED = "Nothing was changed."

/** A path that formulacms will not write. The message is plain, names the path and ends with "Nothing was changed." */
export class LinkedPathError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LinkedPathError"
  }
}

function placeOf(path: string): string {
  return path === "site" || path.startsWith("site/") ? "inside site/" : "of this project"
}

function whatIsAt(root: string, path: string): "folder" | "file" | "file or folder" {
  try {
    const info = statSync(join(root, path))
    if (info.isDirectory()) return "folder"
    if (info.isFile()) return "file"
  } catch {
    /* a link to nothing: the link has no kind */
  }
  return "file or folder"
}

/** The plain message for a path that the guard refused: the first part of the path that is wrong. Undefined when nothing on the path is a link, a hard link or the wrong kind of entry. */
function explain(root: string, path: string): string | undefined {
  const parts = path.split("/")
  for (let index = 1; index <= parts.length; index += 1) {
    const prefix = parts.slice(0, index).join("/")
    let info
    try {
      info = lstatSync(join(root, prefix))
    } catch {
      break
    }
    if (info.isSymbolicLink()) {
      return `${prefix} is a link to another place. formulacms writes only to real files and folders ${placeOf(prefix)}. Replace the link with a real ${whatIsAt(root, prefix)}, then run this again. ${NOTHING_CHANGED}`
    }
    if (index < parts.length) {
      if (!info.isDirectory()) {
        return `${prefix} is not a folder, but ${path} needs it to be one. formulacms writes only to real files and folders ${placeOf(prefix)}. Replace it with a real folder, then run this again. ${NOTHING_CHANGED}`
      }
      continue
    }
    if (!info.isFile()) {
      return `${prefix} is not a plain file. formulacms writes only to real files and folders ${placeOf(prefix)}. Replace it with a real file, then run this again. ${NOTHING_CHANGED}`
    }
    if (info.nlink > 1) {
      return `${prefix} has more than one name (it is a hard link). formulacms writes only to plain files that have one name. Replace it with a plain copy of the file, then run this again. ${NOTHING_CHANGED}`
    }
  }
  return undefined
}

/** The code of an error from the system (EACCES, ENOENT, ELOOP), or undefined for any other error. */
function systemCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code
  return typeof code === "string" && /^E[A-Z0-9]+$/.test(code) ? code : undefined
}

/** The message when nothing specific is wrong with the path: a system error says what happened, any other error keeps the general advice. */
function unexplained(path: string, error: unknown): string {
  const code = systemCode(error)
  if (code !== undefined) return `${path} could not be read (${code}). Check that you may read it, then run this again. ${NOTHING_CHANGED}`
  return `${path} cannot be written safely, because it is not a plain file or folder inside this project. Replace it with a real file or folder, then run this again. ${NOTHING_CHANGED}`
}

/** The absolute path of a project-relative target, or a `LinkedPathError`. Reads nothing but the path's own entries. */
export function guardedPath(root: string, path: string): string {
  try {
    return rootFile(root, path)
  } catch (error) {
    throw new LinkedPathError(explain(root, path) ?? unexplained(path, error))
  }
}

/** Check every target now. Throws the first problem; changes nothing. */
export function assertWritable(root: string, paths: readonly string[]): void {
  for (const path of paths) guardedPath(root, path)
}

/** The same check for a folder that a run will empty or create (the staging folder). */
export function guardedFolder(root: string, folder: string): string {
  guardedPath(root, `${folder}/.folder-check`)
  return join(root, folder)
}
