import { existsSync, lstatSync, readdirSync, rmSync, rmdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { PLACE_PATH, readPlace, type Place } from "../place"
import { rootFile } from "../blocks/authoring/paths"
import { generatedPaths } from "./adoption"
import { LinkedPathError, assertWritable } from "./linked-paths"
import { RECORD_PATH, isKnownKind, readRecord, RecordFormatError, withDeletedItem, writeRecord, type FirstCopyRecord, type RecordItem } from "./record"
import type { Runners } from "./first-copies"
import { REMOVE_SOURCE, lockTargets, withSiteStepLock } from "./step-lock"

/**
 * `pnpm site:remove <name>` removes one optional part of a child's `site/`
 * folder (owner point 4). A block is removed only through the admin delete,
 * which counts its uses and rolls back a failed delete. The admin has no
 * delete for a content type: the refusal names the steps by hand.
 * A required item is never removed.
 *
 * Recovery order, as the existing registration-aware deletion does it
 * (`lib/blocks/authoring/persist.ts`): mark the item "removing" in the record;
 * run the syncs, so no generated file imports the item any more; delete its
 * files; move it to `deleted` (which keeps its asset paths). A rerun finishes
 * a marked item from the first step it has not done. Nothing outside the
 * item's own paths under `site/` is ever touched. A target behind a link is
 * refused before anything changes (`linked-paths.ts`), and an item of a kind
 * this release does not know is left alone.
 */

export type RemoveStep = "marked" | "synced" | "files-deleted" | "moved"

export class RemoveRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RemoveRefusal"
  }
}

const NOTHING_CHANGED = "Nothing was changed."

function refuse(message: string): never {
  throw new RemoveRefusal(message)
}

/** A target that sits behind a link, or is not a plain file, is a refusal. Nothing has been changed yet. */
function assertTargets(root: string, targets: readonly string[]): void {
  try {
    assertWritable(root, targets)
  } catch (error) {
    if (error instanceof LinkedPathError) refuse(error.message)
    throw error
  }
}

type Target = { record: FirstCopyRecord; item: RecordItem } | { record: FirstCopyRecord; done: true }

function decide(root: string, name: string): Target {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) refuse(`"${name}" is not a valid name. ${NOTHING_CHANGED}`)
  // The place file is the first thing read, and it sits in .formulacms/. A link there is named, not "cannot tell".
  // The lock folder is checked here too: every path of the run takes the lock, also one that has nothing to write.
  assertTargets(root, [PLACE_PATH, ...lockTargets(root)])
  let place: Place
  try {
    place = readPlace(root)
  } catch {
    refuse(`formulacms cannot tell what this folder is, because .formulacms/place.json is missing or damaged. ${NOTHING_CHANGED}`)
  }
  if (place === "mother") refuse(`This folder is the formulacms source, not a site. ${NOTHING_CHANGED}`)
  // A record behind a link is never read, trusted or written.
  assertTargets(root, [RECORD_PATH])
  let record: FirstCopyRecord | null
  try {
    record = readRecord(root)
  } catch (error) {
    if (error instanceof RecordFormatError) refuse(error.message)
    throw error
  }
  if (!record) refuse(`This site has no first-copy record (site/.formulacms/first-copies.json), so there is nothing to remove. ${NOTHING_CHANGED}`)
  const named = record.items.filter((entry) => entry.name === name)
  // An item of a kind this release does not know is ignored: it never counts, and it is never removed.
  const matches = named.filter((entry) => isKnownKind(entry.kind))
  if (matches.length === 0) {
    if (named.length > 0) {
      refuse(`The record lists "${name}" with the kind "${named[0].kind}", which this release does not know, so this command leaves it alone. ${NOTHING_CHANGED}`)
    }
    if (record.deleted.some((entry) => entry.kind === "part" && entry.name === name)) return { record, done: true }
    refuse(`The record of this site has no item named "${name}". ${NOTHING_CHANGED}`)
  }
  if (matches.length > 1) refuse(`More than one item is named "${name}" (${matches.map((entry) => entry.kind).join(", ")}). ${NOTHING_CHANGED}`)
  const item = matches[0]
  if (item.kind === "block") {
    refuse(`"${name}" is a block. Delete a block in the admin, on the Blocks page: the admin counts the pages that use it and undoes a delete that fails. This command only removes optional parts. ${NOTHING_CHANGED}`)
  }
  if (item.kind === "content-type" && !item.required) {
    refuse(`"${name}" is a content type. This command only removes optional parts, and the admin has no delete for a content type. To remove it by hand, first delete all its entries in the admin, also from the Trash. Then take it out of site/content-types.manifest.json, run \`pnpm content-types:sync\` and delete its folder site/content-types/${name}. ${NOTHING_CHANGED}`)
  }
  if (item.required) refuse(`"${name}" is required: your site does not build without it. This command only removes optional parts. ${NOTHING_CHANGED}`)
  if (item.kind !== "part") refuse(`"${name}" is a ${item.kind}, not an optional part. This command only removes optional parts. ${NOTHING_CHANGED}`)
  // Every file this run may write or delete: the item's own files, the record and the generated files of the two syncs.
  assertTargets(root, [...item.paths, RECORD_PATH, ...generatedPaths(root)])
  return { record, item }
}

function removeEmptyDirectories(root: string, path: string): void {
  let directory = dirname(path)
  while (directory.startsWith("site/") && directory !== "site/.formulacms" && !directory.startsWith("site/.formulacms/")) {
    const absolute = join(root, directory)
    try {
      if (readdirSync(absolute).length > 0) return
      rmdirSync(absolute)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        directory = dirname(directory)
        continue
      }
      throw error
    }
    directory = dirname(directory)
  }
}

export async function removePart(options: {
  root?: string
  name: string
  runners: Pick<Runners, "syncBlocks" | "syncContentTypes">
  log?: (line: string) => void
  step?: (name: RemoveStep) => void | Promise<void>
}): Promise<string[]> {
  const root = options.root ?? process.cwd()
  const lines: string[] = []
  const log = (line: string) => {
    lines.push(line)
    options.log?.(line)
  }
  const step = async (name: RemoveStep) => {
    await options.step?.(name)
  }
  decide(root, options.name)
  return withSiteStepLock(root, REMOVE_SOURCE, async () => {
    const target = decide(root, options.name)
    if ("done" in target) {
      log(`"${options.name}" was removed already.`)
      return lines
    }
    const { record, item } = target
    if (item.state !== "removing") {
      writeRecord(root, { ...record, items: record.items.map((entry) => (entry === item ? { ...entry, state: "removing" as const } : entry)) })
    }
    await step("marked")

    await options.runners.syncBlocks(root)
    await options.runners.syncContentTypes(root)
    await step("synced")

    for (const path of item.paths) {
      const absolute = rootFile(root, path)
      if (existsSync(absolute) && lstatSync(absolute).isFile()) rmSync(absolute)
      removeEmptyDirectories(root, path)
    }
    await step("files-deleted")

    writeRecord(root, withDeletedItem(readRecord(root)!, item))
    await step("moved")
    log(`Removed "${item.name}" from site/. It stays removed: the first-copy step does not bring it back.`)
    return lines
  })
}
