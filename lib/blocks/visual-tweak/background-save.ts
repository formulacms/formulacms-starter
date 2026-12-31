import { readFile } from "node:fs/promises"
import type { readBlockDefinition } from "@/convex/lib/blocks"
import { loadCurrentBlockDefinition } from "../authoring/despec"
import { rootFile } from "../authoring/paths"
import { readManifest } from "../authoring/registration"
import { BlockArchiveNotTakenError, withConfirmedBlockWrite } from "../authoring/write-lock"
import { blockPaths } from "../../site/paths"
import { blockFilesWarning } from "./block-files"
import { isOnlyBackgroundAdded } from "./background-picture"
import {
  applyClassOperationFileBatch,
  undoClassOperationCheckpoint,
  type ApplyClassOperationFileResult,
  type UndoClassOperationCheckpointResult,
} from "./class-operation-files"
import { hashTweakSource } from "./class-operations"

// Save and Undo of a background picture change the fields of the block. They count only when the code is right and
// Convex has the same fields; else all files go back, so no page can lose a photo to a field that is not there.

type BackgroundState = { fields: string | null; photos: boolean }
export type BackgroundBackend = {
  address: string | undefined
  /** The fields that Convex has and, when asked, whether a page can have a photo in the background. */
  read: (withPhotos: boolean) => Promise<BackgroundState>
}
/** What the write put into the two files. */
type Written = { sourceHash: string; sampleSourceHash?: string }
type Failure = Extract<ApplyClassOperationFileResult, { ok: false }>

/** Ends the write, so that every file goes back. */
class BackgroundRefusal extends Error {
  constructor(readonly result: Failure) {
    super(result.error)
  }
}
const refuse = (code: string, error: string): never => { throw new BackgroundRefusal({ ok: false, code, error }) }
const orThrow = <T extends { ok: boolean }>(result: T | Failure) => {
  if (!result.ok) throw new BackgroundRefusal(result as Failure)
  return result as Extract<T, { ok: true }>
}

async function changeFields<T>(
  { root, type, source, backend }: { root: string; type: string; source: string; backend: BackgroundBackend },
  write: (steps: {
    loadDefinition: () => Promise<NonNullable<ReturnType<typeof readBlockDefinition>>>
    /** Stops when somebody else changed one of the two files after the write: that file is kept as it is. */
    checkFiles: (written: Written) => Promise<void>
    take: (written: Written) => Promise<void>
  }) => Promise<T>
): Promise<T | Failure> {
  const loadDefinition = async () => {
    const entry = (await readManifest(root)).find((one) => one.type === type)
    if (!entry) throw new Error(`Unknown Block Type "${type}".`)
    return loadCurrentBlockDefinition(root, entry)
  }
  const { renderer, descriptor } = blockPaths(type, root)
  const isAsWritten = async ({ sourceHash, sampleSourceHash }: Written) => {
    const [code, definition] = await Promise.all([renderer, descriptor].map(async (path) => hashTweakSource(await readFile(rootFile(root, path), "utf8"))))
    return code === sourceHash && definition === sampleSourceHash
  }
  const checkFiles = async (written: Written) => { if (!(await isAsWritten(written))) throw new BlockArchiveNotTakenError("earlier") }
  let before = ""
  try {
    return await withConfirmedBlockWrite(
      root,
      { block: type, source },
      { address: backend.address, read: () => backend.read(false) },
      async (confirm) => {
        before = JSON.stringify(await loadDefinition())
        return write({ loadDefinition, checkFiles, take: async (written) => {
          const fields = JSON.stringify(await loadDefinition())
          await checkFiles(written)
          await confirm((answer) => (answer as BackgroundState | undefined)?.fields === fields, () => isAsWritten(written))
        } })
      },
      (answer) => (answer as BackgroundState | undefined)?.fields === before
    )
  } catch (error) {
    if (error instanceof BackgroundRefusal) return error.result
    // The terminal shows it. Without it nobody knows which of the two files to correct.
    const warning = error instanceof BlockArchiveNotTakenError && error.reason === "kept" && await blockFilesWarning(root, type)
    if (warning) error.message += ` ${warning}`
    throw error
  }
}

export function saveBackground(
  batch: Parameters<typeof applyClassOperationFileBatch>[0],
  { backend, runGate }: { backend: BackgroundBackend; runGate: (type: string, root: string) => Promise<void> }
): Promise<ApplyClassOperationFileResult> {
  const { root, type } = batch
  return changeFields({ root, type, source: "block-lab:background", backend }, async ({ take, checkFiles, loadDefinition }) => {
    // Without an answer of Convex nothing is written.
    await backend.read(false)
    const before = await loadDefinition()
    const saved = orThrow(await applyClassOperationFileBatch(batch))
    if (!isOnlyBackgroundAdded(before, await loadDefinition()))
      refuse("renderer-lint", "The definition would change in more than its background picture.")
    try {
      await runGate(type, root)
    } catch (error) {
      await checkFiles(saved)
      // The screen says only that the block would be invalid. The reason can be in another file of the site.
      ;(await import("../authoring/convex-push")).sayInTerminal(root, "The background picture was not saved", error)
      refuse("renderer-lint", error instanceof Error ? error.message : String(error))
    }
    await take(saved)
    return saved
  })
}

/** Undo is refused while a page has a photo in the field: it would leave the page. Asked again when Convex has no
 * such field any more, because from then on no page can get one. */
export function undoBackground(
  receipt: { root: string; type: string; checkpointId: string },
  backend: BackgroundBackend
): Promise<UndoClassOperationCheckpointResult> {
  const { root, type } = receipt
  const checkPhotos = async () => {
    if ((await backend.read(true)).photos)
      refuse("hash-mismatch", "A page has a photo in the background of this block, so Undo was refused.")
  }
  return changeFields({ root, type, source: "block-lab:background-undo", backend }, async ({ take, checkFiles }) => {
    await checkPhotos()
    const undone = orThrow(await undoClassOperationCheckpoint(receipt))
    await take(undone)
    await checkPhotos()
    // The question takes time, and a file can change meanwhile.
    await checkFiles(undone)
    return undone
  })
}
