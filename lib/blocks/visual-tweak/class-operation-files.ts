import { blockPaths, assertBlockNotArchived, assertSiteBlockWritable } from "../../site/paths"
import type { SpacingScreenSizes } from "./responsive-spacing"
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rename as renameFile,
  stat,
  unlink,
} from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { dirname, join, relative } from "node:path"
import {
  blockWriteLocalStateDirectory,
  recordBlockFile,
  writeBlockFileAtomically,
  withBlockWrite,
} from "@/lib/blocks/authoring/write-lock"
import {
  applyClassOperationBatch,
  hashTweakSource,
  type ClassTweakDiff,
  type ClassTweakOperation,
} from "./class-operations"

import {
  patchSampleValues,
  sampleDefinitionFile,
  type SampleValueBatch,
} from "../authoring/sample-values"
import { rootFile } from "../authoring/paths"
import { siteCss } from "../../site/generated-outputs"
import { refusedColour } from "./own-colours"
import { backgroundPlaces, defineBackground, drawBackground, type BackgroundBatch } from "./background-picture"
import { readBackgroundFiles } from "./background-files"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"
import { asBlockWriteRefusal } from "../../place"

type Rename = (from: string, to: string) => Promise<void>

type FileOperationFailure = {
  ok: false
  code: string
  error: string
  targets?: string[]
}

export type ApplyClassOperationFileResult =
  | {
      ok: true
      applied: number
      file: string
      checkpointId: string
      sourceHash: string
      sampleSourceHash?: string
      diffs: ClassTweakDiff[]
    }
  | FileOperationFailure

export type UndoClassOperationCheckpointResult =
  | { ok: true; file: string; sourceHash: string; previousSourceHash: string; sampleSourceHash?: string; picturesRestored?: boolean; picturesBefore?: { desktop: boolean; mobile: boolean } }
  | FileOperationFailure

type Checkpoint = {
  version: 1
  id: string
  type: string
  file: string
  beforeSource: string
  beforeHash: string
  afterHash: string
  createdAt: number
  pictures?: Record<string, string | null>
  capturedPictures?: Record<string, string | null>
  /** This Save added the background picture, so its Undo takes a field away. */
  background?: true
  definition?: {
    file: string
    beforeSource: string
    beforeHash: string
    afterHash: string
  }
}

function picturePaths(type: string): string[] {
  rendererFile(type) // Validate before deriving any path.
  return ["", ".mobile", ".full", ".mobile.full"].flatMap((variant) =>
    ["", ".before"].map((slot) => `public/block-sim/${type}${variant}${slot}.png`))
}
async function readPictures(root: string, type: string): Promise<Record<string, string | null>> {
  const pictures: Record<string, string | null> = {}
  for (const path of picturePaths(type)) {
    try { pictures[path] = (await readFile(rootFile(root, path))).toString("base64") }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; pictures[path] = null }
  }
  return pictures
}
function validPictures(value: unknown, type: string): value is Record<string, string | null> {
  if (!value || typeof value !== "object") return false
  const paths = picturePaths(type)
  const entries = Object.entries(value)
  return entries.length === paths.length && entries.every(([path, data]) => paths.includes(path) && (data === null || typeof data === "string"))
}
/** Called under the capture action's existing block-write lease. */
export async function sealCheckpointPictures(root: string, type: string, id: string): Promise<void> {
  assertSiteBlockWritable(type, root)
  const path = checkpointPath(root, type, id)
  const record: unknown = JSON.parse(await readFile(path, "utf8"))
  if (!isCheckpoint(record) || record.type !== type || record.id !== id || !validPictures(record.pictures, type)) throw new Error("Invalid picture checkpoint")
  record.capturedPictures = await readPictures(root, type)
  writeBlockFileAtomically(root, relative(root, path), JSON.stringify(record) + "\n")
}

function rendererFile(type: string, root = process.cwd()): string {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type)) {
    throw new Error(`Invalid block type: ${type}`)
  }
  return blockPaths(type, root).renderer
}

function checkpointPath(
  root: string,
  type: string,
  checkpointId: string
): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      checkpointId
    )
  ) {
    throw new Error("Invalid visual tweak checkpoint id.")
  }
  const suffix = join("visual-tweak-checkpoints", type, `${checkpointId}.json`)
  return join(blockWriteLocalStateDirectory(root), suffix)
}

async function writeSyncedFile(
  root: string,
  path: string,
  source: string,
  mode?: number
): Promise<void> {
  writeBlockFileAtomically(root, relative(root, path), source, {
    exclusive: true,
    mode,
  })
}

async function removeIfPresent(root: string, path: string): Promise<void> {
  try {
    await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  recordBlockFile(root, relative(root, path), null)
  try {
    await unlink(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
}

/** Recover the original renderer only through hash-linked, existing Save receipts.
 * No tab storage, guessed zero, new checkpoint format or write is involved.
 */
export async function readOriginalClassSource(root: string, type: string, source: string): Promise<string> {
  const file = rendererFile(type, root)
  const directory = join(blockWriteLocalStateDirectory(root), "visual-tweak-checkpoints", type)
  let names: string[]
  try { names = await readdir(directory) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return source; throw error }
  const records: Checkpoint[] = []
  for (const name of names) {
    if (!/^[0-9a-f-]+\.json$/.test(name)) continue
    try {
      const record: unknown = JSON.parse(await readFile(join(directory, name), "utf8"))
      if (isCheckpoint(record) && record.type === type && record.file === file &&
          hashTweakSource(record.beforeSource) === record.beforeHash)
        records.push(record)
    } catch { /* An incomplete/foreign receipt grants no provenance. */ }
  }
  let current = source
  let beforeTime = Infinity
  const seen = new Set<string>()
  for (;;) {
    const hash = hashTweakSource(current)
    // A valid Save/set-back cycle revisits content, but never the same receipt.
    const matches = records.filter((record) => !seen.has(record.id) && record.afterHash === hash && record.beforeHash !== hash && record.createdAt <= beforeTime)
    if (!matches.length) break
    matches.sort((a, b) => b.createdAt - a.createdAt)
    const latest = matches[0]
    // Equally recent contradictory receipts cannot establish a source baseline.
    if (matches.some((record) => record.createdAt === latest.createdAt && record.beforeHash !== latest.beforeHash)) break
    seen.add(latest.id)
    current = latest.beforeSource
    beforeTime = latest.createdAt
  }
  return current
}

/** With `background` the block gets a field, so only `saveBackground` calls it with one: Convex has to take it too. */
export async function applyClassOperationFileBatch(
  {
    root,
    type,
    operations,
    samples,
    screenSizes,
    background,
    instead,
  }: {
    root: string
    type: string
    operations: ClassTweakOperation[]
    screenSizes?: SpacingScreenSizes | (() => Promise<SpacingScreenSizes>)
    samples?: SampleValueBatch
    background?: BackgroundBatch
    /** The checkpoint of a Save. These operations take the place of that Save: they start from the file before it. */
    instead?: string
  },
  dependencies: { rename?: Rename } = {}
): Promise<ApplyClassOperationFileResult> {
  try {
    assertSiteBlockWritable(type, root)
    return await withBlockWrite(
      root,
      { block: type, source: "block-lab:save" },
      async () => {
        assertBlockNotArchived(type, root)
        let file: string
        try {
          file = rendererFile(type, root)
        } catch (error) {
          return { ok: false, code: "invalid-operation", error: String(error) }
        }
        const absolute = join(root, file)
        let onDisk: string
        try {
          onDisk = await readFile(absolute, "utf8")
        } catch (error) {
          return { ok: false, code: "read-failed", error: String(error) }
        }
        let first: Checkpoint | undefined
        if (instead) {
          const read = await readCheckpoint(root, type, file, instead)
          if (!read.ok) return read
          first = read.record
          // A picture comes with a Save of its own and goes with the Undo of that Save: both look at its field and its pages.
          if (!background !== !first.background)
            return { ok: false, code: "invalid-operation", error: "A Save takes the place of another one only with the same background picture." }
          if (hashTweakSource(onDisk) !== first.afterHash)
            return { ok: false, code: "hash-mismatch", error: "The renderer changed after this Save." }
        }
        const source = first?.beforeSource ?? onDisk
        if (
          operations.some(
            (operation) => !operation.target.startsWith(`${file}:`)
          )
        ) {
          return {
            ok: false,
            code: "invalid-operation",
            error: `Every operation must target ${file}.`,
          }
        }
        if (operations.some(({ group }) => /^(?:colour|line):/.test(group))) {
          const refused = refusedColour(operations, source, await readOriginalClassSource(root, type, source), siteCss(root))
          if (refused)
            return { ok: false, code: "invalid-operation", error: `${refused} is not a class of this block, or a colour of the site.` }
        }
        let definition: Checkpoint["definition"]
        let definitionSource: string | undefined
        if (samples?.edits.length) {
          try {
            const sampleFile = sampleDefinitionFile(type, root)
            const beforeSource = await readFile(
              rootFile(root, sampleFile),
              "utf8"
            )
            if (hashTweakSource(beforeSource) !== samples.sourceHash)
              return {
                ok: false,
                code: "hash-mismatch",
                error: "The sample source changed. Reload before saving.",
              }
            definitionSource = patchSampleValues(beforeSource, samples.edits)
            definition = {
              file: sampleFile,
              beforeSource,
              beforeHash: samples.sourceHash,
              afterHash: hashTweakSource(definitionSource),
            }
          } catch (error) {
            return {
              ok: false,
              code: "invalid-sample",
              error: error instanceof Error ? error.message : String(error),
            }
          }
        }
        let index = -1
        let files: Awaited<ReturnType<typeof readBackgroundFiles>> | undefined
        if (background) {
          files = await readBackgroundFiles(root, type)
          if (first?.definition) files = { ...files, definition: first.definition.beforeSource }
          index = enumerateTweakLocations(source, file).findIndex(({ loc }) => loc === background.target)
          const descriptor = definitionSource ?? files.definition
          definitionSource = defineBackground(descriptor)
          if (hashTweakSource(source) !== background.sourceHash ||
              backgroundPlaces(source, file, files)[index] !== "can" || definitionSource === undefined)
            return { ok: false, code: "hash-mismatch", error: "This part cannot take a background picture." }
          if (first) definitionSource = undefined
          else definition = {
            file: sampleDefinitionFile(type, root),
            beforeSource: files.definition,
            beforeHash: hashTweakSource(files.definition),
            afterHash: hashTweakSource(definitionSource!),
          }
        }
        const screens = typeof screenSizes === "function" ? await screenSizes() : screenSizes
        const candidate = operations.length
          ? applyClassOperationBatch({ source, file, operations, screenSizes: screens })
          : {
              ok: true as const,
              source,
              applied: 0,
              diffs: [] as ClassTweakDiff[],
            }
        if (!candidate.ok) return candidate
        if (background) {
          // A class edit moves no tag, so the part keeps its number in the list. The CSS of the block can reach its new classes.
          const drawn = drawBackground(candidate.source, file, index, background.strength, files)
          if (drawn === undefined)
            return { ok: false, code: "hash-mismatch", error: "This part cannot take a background picture." }
          candidate.source = drawn
        }
        if (
          candidate.source === onDisk &&
          (!definition || definition.afterHash === definition.beforeHash)
        ) {
          return {
            ok: false,
            code: "no-change",
            error: "No source change to save.",
          }
        }

        const id = randomUUID()
        const checkpoint = checkpointPath(root, type, id)
        const checkpointDir = dirname(checkpoint)
        const temporary = join(
          dirname(absolute),
          `.${type}.formulacms-tweak-${id}.tmp`
        )
        const beforeHash = hashTweakSource(source)
        const afterHash = hashTweakSource(candidate.source)
        // The receipt that takes the place of another one goes back to the same start.
        const record: Checkpoint = {
          version: 1,
          id,
          type,
          file,
          beforeSource: source,
          beforeHash,
          afterHash,
          createdAt: Date.now(),
          pictures: first ? first.pictures : await readPictures(root, type),
          ...(first ? { capturedPictures: await readPictures(root, type) } : {}),
          ...(definition ?? first?.definition ? { definition: definition ?? first?.definition } : {}),
          ...((first ? first.background : background) ? { background: true } : {}),
        }

        try {
          await mkdir(checkpointDir, { recursive: true })
          await writeSyncedFile(root, checkpoint, `${JSON.stringify(record)}\n`)
          const mode = (await stat(absolute)).mode
          await writeSyncedFile(root, temporary, candidate.source, mode)

          const current = await readFile(absolute, "utf8")
          if (hashTweakSource(current) !== hashTweakSource(onDisk)) {
            await Promise.all([
              removeIfPresent(root, temporary),
              removeIfPresent(root, checkpoint),
            ])
            return {
              ok: false,
              code: "hash-mismatch",
              error:
                "The renderer changed while this batch was being promoted.",
            }
          }
          if (
            definition &&
            hashTweakSource(
              await readFile(rootFile(root, definition.file), "utf8")
            ) !== definition.beforeHash
          )
            throw new Error(
              "The sample source changed while Save was being prepared."
            )
          recordBlockFile(root, file, candidate.source)
          recordBlockFile(root, relative(root, temporary), null)
          await (dependencies.rename ?? renameFile)(temporary, absolute)
          if (definition && definitionSource !== undefined)
            writeBlockFileAtomically(root, definition.file, definitionSource)
          // The file is written: a receipt that stays behind restores nothing, its hash is gone.
          if (first) await removeIfPresent(root, checkpointPath(root, type, first.id)).catch(() => {})
        } catch (error) {
          await Promise.all([
            removeIfPresent(root, temporary),
            removeIfPresent(root, checkpoint),
          ])
          throw error
        }

        return {
          ok: true,
          applied: candidate.applied + (samples?.edits.length ?? 0) + (background ? 1 : 0),
          file,
          checkpointId: id,
          sourceHash: afterHash,
          ...(definition ? { sampleSourceHash: definition.afterHash } : {}),
          diffs: candidate.diffs,
        }
      }
    )
  } catch (error) {
    if (asBlockWriteRefusal(error)) throw error
    return {
      ok: false,
      code: "promotion-failed",
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function isCheckpoint(value: unknown): value is Checkpoint {
  if (!value || typeof value !== "object") return false
  const record = value as Partial<Checkpoint>
  return (
    record.version === 1 &&
    typeof record.id === "string" &&
    typeof record.type === "string" &&
    typeof record.file === "string" &&
    typeof record.beforeSource === "string" &&
    typeof record.beforeHash === "string" &&
    typeof record.afterHash === "string" &&
    typeof record.createdAt === "number" &&
    (record.definition === undefined ||
      (typeof record.definition === "object" &&
        record.definition !== null &&
        typeof record.definition.file === "string" &&
        typeof record.definition.beforeSource === "string" &&
        typeof record.definition.beforeHash === "string" &&
        typeof record.definition.afterHash === "string"))
  )
}

async function readCheckpoint(root: string, type: string, file: string, checkpointId: string): Promise<{ ok: true; record: Checkpoint } | FileOperationFailure> {
  let path: string
  try {
    path = checkpointPath(root, type, checkpointId)
  } catch (error) {
    return { ok: false, code: "invalid-checkpoint", error: String(error) }
  }
  let record: Checkpoint
  try {
    const parsed: unknown = JSON.parse(await readFile(/* turbopackIgnore: true */ path, "utf8"))
    if (!isCheckpoint(parsed))
      throw new Error("Malformed visual tweak checkpoint.")
    record = parsed
  } catch (error) {
    return { ok: false, code: "checkpoint-missing", error: String(error) }
  }
  if (
    record.id !== checkpointId ||
    record.type !== type ||
    record.file !== file ||
    (record.definition &&
      (record.definition.file !== sampleDefinitionFile(type, root) ||
        hashTweakSource(record.definition.beforeSource) !==
          record.definition.beforeHash)) ||
    hashTweakSource(record.beforeSource) !== record.beforeHash
  ) {
    return {
      ok: false,
      code: "invalid-checkpoint",
      error: "The visual tweak checkpoint does not match this renderer.",
    }
  }
  return { ok: true, record }
}

/** Whether the Save of this receipt added the background picture. An unreadable receipt says no: Undo then refuses it. */
export async function addedBackground(root: string, type: string, checkpointId: string): Promise<boolean> {
  try {
    const record: unknown = JSON.parse(await readFile(/* turbopackIgnore: true */ checkpointPath(root, type, checkpointId), "utf8"))
    return isCheckpoint(record) && record.background === true
  } catch {
    return false
  }
}

export async function undoClassOperationCheckpoint(
  {
    root,
    type,
    checkpointId,
  }: { root: string; type: string; checkpointId: string },
  dependencies: { rename?: Rename } = {}
): Promise<UndoClassOperationCheckpointResult> {
  try {
    assertSiteBlockWritable(type, root)
    return await withBlockWrite(
      root,
      { block: type, source: "block-lab:undo" },
      async () => {
        assertBlockNotArchived(type, root)
        let file: string
        let checkpoint: string
        try {
          file = rendererFile(type, root)
          checkpoint = checkpointPath(root, type, checkpointId)
        } catch (error) {
          return { ok: false, code: "invalid-checkpoint", error: String(error) }
        }
        const absolute = join(root, file)
        const read = await readCheckpoint(root, type, file, checkpointId)
        if (!read.ok) return read
        const { record } = read
        let current: string
        try {
          current = await readFile(absolute, "utf8")
        } catch (error) {
          return { ok: false, code: "read-failed", error: String(error) }
        }
        if (hashTweakSource(current) !== record.afterHash) {
          return {
            ok: false,
            code: "hash-mismatch",
            error:
              "The renderer changed after Save, so this checkpoint cannot be restored safely.",
          }
        }

        if (
          record.definition &&
          hashTweakSource(
            await readFile(rootFile(root, record.definition.file), "utf8")
          ) !== record.definition.afterHash
        )
          return {
            ok: false,
            code: "hash-mismatch",
            error: "The sample source changed after Save, so Undo was refused.",
          }

        // A failed capture rolls its pictures back under the capture lease.
        // Such a Save still owns its original picture receipt: restoring it
        // must not trigger a new capture (and new before-pictures) after Undo.
        const expectedPictures = record.capturedPictures ?? record.pictures
        if (expectedPictures && (!validPictures(record.pictures, type) || !validPictures(expectedPictures, type) || JSON.stringify(await readPictures(root, type)) !== JSON.stringify(expectedPictures)))
          return { ok: false, code: "hash-mismatch", error: "The block pictures changed after Save, so Undo was refused." }

        const temporary = join(
          dirname(absolute),
          `.${type}.formulacms-undo-${checkpointId}.tmp`
        )
        try {
          const mode = (await stat(absolute)).mode
          await writeSyncedFile(root, temporary, record.beforeSource, mode)
          const latest = await readFile(absolute, "utf8")
          if (hashTweakSource(latest) !== record.afterHash) {
            await removeIfPresent(root, temporary)
            return {
              ok: false,
              code: "hash-mismatch",
              error:
                "The renderer changed while Undo was being prepared, so the saved source was kept.",
            }
          }
          if (
            record.definition &&
            hashTweakSource(
              await readFile(rootFile(root, record.definition.file), "utf8")
            ) !== record.definition.afterHash
          )
            throw new Error(
              "The sample source changed while Undo was being prepared."
            )
          recordBlockFile(root, file, record.beforeSource)
          recordBlockFile(root, relative(root, temporary), null)
          await (dependencies.rename ?? renameFile)(temporary, absolute)
          if (record.definition)
            writeBlockFileAtomically(
              root,
              record.definition.file,
              record.definition.beforeSource
            )
          if (record.pictures) {
            for (const [path, bytes] of Object.entries(record.pictures)) {
              if (bytes === null) { recordBlockFile(root, path, null); await removeIfPresent(root, rootFile(root, path)) }
              else writeBlockFileAtomically(root, path, Buffer.from(bytes, "base64"))
            }
          }
          await removeIfPresent(root, checkpoint)
        } catch (error) {
          await removeIfPresent(root, temporary)
          throw error
        }
        return {
          ok: true,
          file,
          sourceHash: record.beforeHash,
          previousSourceHash: record.afterHash,
          picturesRestored: !!record.pictures,
          picturesBefore: {
            desktop: !!record.pictures?.[`public/block-sim/${type}.full.before.png`],
            mobile: !!record.pictures?.[`public/block-sim/${type}.mobile.full.before.png`],
          },
          ...(record.definition
            ? { sampleSourceHash: record.definition.beforeHash }
            : {}),
        }
      }
    )
  } catch (error) {
    if (asBlockWriteRefusal(error)) throw error
    return {
      ok: false,
      code: "promotion-failed",
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
