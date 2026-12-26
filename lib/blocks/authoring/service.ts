import { blockPaths, assertSiteBlockWritable, isSiteBlockSource } from "../../site/paths"
import { readListSource } from "../../site/list-source"
import { BlockArchiveNotTakenError, withBlockWrite, withConfirmedBlockWrite } from "./write-lock"
import { ConvexError } from "convex/values"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import type { BlockUsageDetail } from "./usage-types"
import { assertAuthoringPaths } from "./paths"
import {
  deleteBlockType,
  parseBlockSpecJson,
  blockDeletionSnapshotPaths,
  updateBlockType,
  type DeletedBlock,
  type UpdatedBlock,
} from "./persist"
import { blockTypeToCurrentSpecs } from "./despec"
import { readBlockModelSourceRevision } from "./model-source-revision"
import { readManifest } from "./registration"
import { assertSeedFreeRetirement } from "./retirement-source"

export { BlockArchiveNotTakenError }

type FileSnapshot = { path: string; content: Buffer | null }
type BlockDependencyDetail = BlockUsageDetail & {
  /** One entry per language: what holds the block there and how many times. */
  uses: { locale: string; status: string; count: number }[]
}

/** The live uses of a Block Type (drafts, the published version, a withdrawn
 * base, Trash, AI copies). Old publish history is not part of it. */
export type BlockRetirementUsage = {
  archived: boolean
  usageCount: number
  /** False when the backend could not finish its scan; never treat as 0 uses. */
  complete: boolean
  /** Retained publish history still holds the type. Only Update reads it. */
  hasHistory: boolean
  pageCount: number
  deletedPageCount: number
  pages: BlockDependencyDetail[]
}

export type DeleteBlockResult =
  | ({ status: "deleted" } & DeletedBlock)
  | (BlockRetirementUsage & {
      status: "blocked"
      reason: "active" | "in_use"
      message: string
    })
  | { status: "blocked"; reason: "system"; message: string }

export type ReviewedBlockSource = {
  expectedType: string
  expectedSourceRevision: string
}

/** A block with origin "system" (a shipped reference block, or an entry with no
 * origin) can never be deleted. Server action and CLI map `code`. */
export class SystemBlockDeletionError extends Error {
  readonly code = "BLOCK_TYPE_SYSTEM"
  constructor(type: string) {
    super(
      `"${type}" is a system block. System blocks are never deleted; archive it instead.`
    )
    this.name = "SystemBlockDeletionError"
  }
}

export class BlockSourceConflictError extends Error {
  constructor() {
    super(
      "The Block Type source changed or is unavailable. Review the current source before trying again. No deletion was performed."
    )
    this.name = "BlockSourceConflictError"
  }
}

/** Trusted adapters must use the caller's ordinary authenticated owner policy.
 * Callers enforce local/owner/installation authority before entering this
 * source-only service; these callbacks are not an authorization bypass. */
export type BlockModelAdapters = {
  /** `usageCount` is the live uses; `hasHistory` includes first use and retained publication history. */
  readUsage: (
    type: string
  ) => Promise<{ usageCount: number; hasHistory: boolean }>
  runModelGate: (type: string, root: string) => Promise<void>
}

/** The use of a block and whether the backend still has it. */
type BlockDeleteState = { complete: boolean; used: boolean; installed: boolean }

export type BlockRetirementAdapters = {
  assertRetirementAllowed: (type: string) => Promise<unknown>
  /** Must include current owner, publication references, archive and all usage. */
  readRetirementUsage: (type: string) => Promise<BlockRetirementUsage>
  runDeletionGate: (root: string) => Promise<void>
  /** The block types that the backend has now (`getBlockAuthoringState`). */
  readBackendTypes: () => Promise<unknown>
  /** The address that the reads here ask. Without it nothing is pushed. */
  backendAddress: string | undefined
  /** Replaces the two reads above once the gate has run, for a caller whose login
   * can end during the gate. One transaction answers use and installed. */
  readStateAfterGate?: (type: string) => Promise<BlockDeleteState>
  forceGateFailure?: () => boolean
}

function assertStillUnused({ complete, used }: Omit<BlockDeleteState, "installed">): void {
  if (!complete) throw new ConvexError("BLOCK_USAGE_CHECK_INCOMPLETE")
  if (used) throw new ConvexError("BLOCK_TYPE_REFERENCED_BY_PUBLICATION")
}

async function fileContent(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

async function snapshotFiles(
  root: string,
  paths: string[]
): Promise<FileSnapshot[]> {
  assertAuthoringPaths(root, paths)
  return Promise.all(
    paths.map(async (path) => ({ path, content: await fileContent(path) }))
  )
}

async function snapshotIsCurrent(snapshots: FileSnapshot[]): Promise<boolean> {
  const current = await Promise.all(
    snapshots.map(({ path }) => fileContent(path))
  )
  return snapshots.every(({ content }, index) => {
    const next = current[index]
    return content === null
      ? next === null
      : next !== null && next !== undefined && content.equals(next)
  })
}

async function reviewedSourceIsCurrent(
  source: ReviewedBlockSource,
  type: string,
  root: string
) {
  if (
    source.expectedType !== type ||
    !/^[a-f0-9]{64}$/.test(source.expectedSourceRevision ?? "")
  )
    return false
  try {
    return (
      (await readBlockModelSourceRevision(type, root)) ===
      source.expectedSourceRevision
    )
  } catch {
    return false
  }
}

/** The block as its files are now, for the parse of an update. */
export async function readStoredBlockSpec(type: string, root = process.cwd()) {
  const entry = (await readManifest(root)).find((item) => item.type === type)
  return entry && (await blockTypeToCurrentSpecs(root, entry)).spec
}

export async function updateBlockModel(
  request: { specJson: string } & ReviewedBlockSource,
  adapters: BlockModelAdapters,
  root = process.cwd()
): Promise<UpdatedBlock | { status: "refused"; reason: "stale_source" }> {
  assertSiteBlockWritable(request.expectedType, root)
  return withBlockWrite(
    root,
    { block: request.expectedType, source: "updateBlockModel" },
    async () => {
      const stored = (await reviewedSourceIsCurrent(request, request.expectedType, root))
        ? await readStoredBlockSpec(request.expectedType, root)
        : undefined
      const spec = parseBlockSpecJson(request.specJson, { stored })
      const modules = blockPaths(spec.type, root)
      const paths = [modules.descriptor, modules.renderer, "lib/blocks/builder.ts", readListSource(root).blocks].map((path) => join(/* turbopackIgnore: true */ root, path))
      assertAuthoringPaths(root, paths)
      const refusal = { status: "refused", reason: "stale_source" } as const
      if (!(await reviewedSourceIsCurrent(request, spec.type, root)))
        return refusal
      // Structural edits need both zero live uses and no recorded first use or history.
      const { usageCount: liveCount, hasHistory } = await adapters.readUsage(
        spec.type
      )
      const usageCount = liveCount + (hasHistory ? 1 : 0)
      // A stale review ends here, before the first write.
      // No backend call intervenes between this final reread and the writer.
      if (!(await reviewedSourceIsCurrent(request, spec.type, root)))
        return refusal
      assertAuthoringPaths(root, paths)
      // From here an error makes withBlockWrite put back what this update wrote.
      // A file that somebody saved after that keeps its newer content.
      const result = await updateBlockType(spec, { usageCount }, root)
      await adapters.runModelGate(spec.type, root)
      // The source lock cannot serialize a Convex draft. Roll back a first
      // use observed during the write or gate, including retained history.
      if (usageCount === 0) {
        const latest = await adapters.readUsage(spec.type)
        if (latest.usageCount !== 0 || latest.hasHistory)
          throw new Error("Block use changed during the update. Review the fields again.")
      }
      return result
    }
  )
}

/** Developer CLI entry point: a reviewed Type and source revision are required. */
export async function deleteReviewedBlockModel(
  source: ReviewedBlockSource,
  adapters: BlockRetirementAdapters,
  root = process.cwd()
): Promise<DeleteBlockResult> {
  return deleteBlockModelForCurrentRequest(
    { type: source.expectedType },
    adapters,
    root,
    source
  )
}

/** Existing local-owner UI requests bind their complete deletion snapshot.
 * CLI callers use deleteReviewedBlockModel to bind a prior source review too. */
export async function deleteBlockModelForCurrentRequest(
  { type }: { type: string },
  adapters: BlockRetirementAdapters,
  root = process.cwd(),
  reviewedSource?: ReviewedBlockSource
): Promise<DeleteBlockResult> {
  if (isSiteBlockSource(root)) {
    const entry = (await readManifest(root)).find((item) => item.type === type)
    if (!entry || entry.origin === "system") throw new SystemBlockDeletionError(type)
    assertSiteBlockWritable(type, root)
  }
  const { readStateAfterGate } = adapters
  const readBackend = async (): Promise<BlockDeleteState | undefined> => {
    if (readStateAfterGate) return readStateAfterGate(type)
    const types = await adapters.readBackendTypes()
    // Here the use has its own read, just before the wait.
    return Array.isArray(types) ? { complete: true, used: false, installed: types.includes(type) } : undefined
  }
  return withConfirmedBlockWrite<DeleteBlockResult>(
    root,
    { block: type, source: "deleteBlockModelForCurrentRequest" },
    { address: adapters.backendAddress, read: readBackend },
    async (confirm) => {
      if (!(REGISTERED_BLOCK_TYPES as readonly string[]).includes(type))
        throw new Error(`Unknown Block Type "${type}".`)
      if (REGISTERED_BLOCK_TYPES.length <= 1)
        throw new Error("Create another block before deleting the last one.")
      // Before any backend call or file work, require explicit provenance.
      const entry = (await readManifest(root)).find((e) => e.type === type)
      if (!entry || entry.origin === "system")
        throw new SystemBlockDeletionError(type)
      if (
        reviewedSource &&
        !(await reviewedSourceIsCurrent(reviewedSource, type, root))
      )
        throw new BlockSourceConflictError()
      await assertSeedFreeRetirement(root)
      await adapters.assertRetirementAllowed(type)
      const paths = blockDeletionSnapshotPaths(type, root).map((path) =>
        join(/* turbopackIgnore: true */ root, path)
      )
      assertAuthoringPaths(root, paths)
      const snapshots = await snapshotFiles(root, paths)
      // This is the final asynchronous backend operation before source deletion.
      const usage = await adapters.readRetirementUsage(type)
      // The mark is in the manifest; the backend must already have it too.
      const archived = entry.archived === true && usage.archived
      const blockerBase = {
        archived,
        usageCount: usage.usageCount,
        complete: usage.complete,
        hasHistory: usage.hasHistory,
        pageCount: usage.pageCount,
        deletedPageCount: usage.deletedPageCount,
        pages: usage.pages,
      }
      if (!archived)
        return {
          ...blockerBase,
          status: "blocked",
          reason: "active",
          message: "Archive this Block Type before deleting it.",
        }
      if (!usage.complete)
        return {
          ...blockerBase,
          status: "blocked",
          reason: "in_use",
          message:
            "The backend could not finish checking where this Block Type is used (too many pages or AI jobs). Nothing was deleted.",
        }
      if (usage.usageCount > 0) {
        const trashedNote =
          usage.deletedPageCount > 0
            ? ` (${usage.deletedPageCount} in Trash or being erased)`
            : ""
        return {
          ...blockerBase,
          status: "blocked",
          reason: "in_use",
          message: `This Block Type is still used ${usage.usageCount} time${usage.usageCount === 1 ? "" : "s"} on ${usage.pageCount} Page${usage.pageCount === 1 ? "" : "s"}${trashedNote}: in drafts, published versions, withdrawn versions, Trash or unreviewed AI suggestions. Remove each use before deleting the type.`,
        }
      }
      // Local preflights stay before the first write and after the final backend
      // read. They may refuse newer source/seed work but may never overwrite it.
      await assertSeedFreeRetirement(root)
      assertAuthoringPaths(root, paths)
      if (
        !(await snapshotIsCurrent(snapshots)) ||
        (reviewedSource &&
          !(await reviewedSourceIsCurrent(reviewedSource, type, root)))
      )
        throw new BlockSourceConflictError()
      // From here an error makes withBlockWrite put back what this delete wrote.
      // A file that somebody saved after that keeps its newer content.
      const result = await deleteBlockType(type, root)
      if (adapters.forceGateFailure?.())
        throw new Error(
          "Verification fixture forced the post-delete typecheck gate to fail."
        )
      await adapters.runDeletionGate(root)
      // The lock does not stop a restore of an older page version in the meantime.
      let latest: BlockDeleteState | undefined
      if (readStateAfterGate) assertStillUnused(await readStateAfterGate(type))
      else {
        const { complete, usageCount } = await adapters.readRetirementUsage(type)
        assertStillUnused({ complete, used: usageCount !== 0 })
      }
      // A page that takes the block after that read ends the wait, or stops the
      // push of the schema.
      await confirm(
        (answer) => {
          latest = answer as BlockDeleteState | undefined
          return !!latest && (!latest.installed || latest.used || !latest.complete)
        },
        async () => {
          assertStillUnused(latest!)
          return !(await readManifest(root)).some((e) => e.type === type)
        }
      )
      return { ...result, status: "deleted" }
    },
    (answer) => !!(answer as BlockDeleteState | undefined)?.installed
  )
}
