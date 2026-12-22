import {
  assertNameUnused, isBlockNameError, type NameHistoryReader,
} from "./name-reservation"
import { assertSiteBlockWritable } from "../../site/paths"
import { withBlockWrite } from "./write-lock"
import { existsSync } from "node:fs"
import { isAbsolute } from "node:path"
import { withFileRollback } from "../../factories/file-rollback"
import { rootFile } from "./paths"
import {
  parseBlockSpecJson,
  persistBlockSpec,
  previewBlockSpecPersistence,
  blockCreationPersistencePaths,
  type PersistedBlock,
  type BlockPersistencePreview,
} from "./persist"
import { scaffoldBlock } from "./scaffold"

export type ReviewedBlockCreation = {
  specJson: string
  expectedType: string
  expectedCatalogSourceRevision: string
}

/** Trusted controller adapters, not an authorization boundary. The caller must
 * qualify the finite catalog's complete source coverage, installation receipt,
 * ordinary owner session and current backend contracts before entry. The catalog
 * reader is source-only; the gate uses the installed ordinary typecheck/SSR path.
 * External source writers must remain quiescent throughout apply and rollback. */
export type BlockCreationAdapters = {
  readUsage?: NameHistoryReader
  readCatalog: (root: string) => Promise<{
    sourceRevision: string
    registeredTypes: readonly string[]
  }>
  runCreationGate: (type: string, root: string) => Promise<void>
}

type CreationRefusal = {
  status: "refused"
  reason: "wrong_type" | "stale_catalog" | "conflict"
  conflicts?: string[]
}

type CreationReview = BlockPersistencePreview & {
  status: "reviewed"
  normalizedSpecJson: string
  scaffold: ReturnType<typeof scaffoldBlock>
}

const SHA256 = /^[a-f0-9]{64}$/
// The ordinary emitter maps dash-before-letter to camel/Pascal identifiers.
// Numeric dash segments cannot become valid generated identifiers today.
const TYPE = /^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*$/

function matchesWhole(pattern: RegExp, value: unknown): value is string {
  // JavaScript's $ also matches before a final newline. Review identities must
  // match the complete literal string, including its final character.
  return typeof value === "string" && pattern.exec(value)?.[0] === value
}

function captureRequest(request: ReviewedBlockCreation): ReviewedBlockCreation {
  const { specJson, expectedType, expectedCatalogSourceRevision } = request
  if (typeof specJson !== "string")
    throw new Error("BlockSpec JSON must be a string.")
  return { specJson, expectedType, expectedCatalogSourceRevision }
}

function parseRequest(request: ReviewedBlockCreation, root: string) {
  if (!isAbsolute(root))
    throw new Error("A selected absolute application root is required.")
  if (
    !matchesWhole(TYPE, request.expectedType) ||
    !matchesWhole(SHA256, request.expectedCatalogSourceRevision)
  )
    throw new Error(
      "A valid new Type and catalog source revision are required."
    )
  // Only the real model parser and deterministic scaffold are admitted. There
  // is no custom renderer, asset, AI execution or arbitrary source option.
  return parseBlockSpecJson(request.specJson, { newBlock: true })
}

async function catalogRefusal(
  request: ReviewedBlockCreation,
  readCatalog: BlockCreationAdapters["readCatalog"],
  root: string
): Promise<CreationRefusal | null> {
  const { sourceRevision, registeredTypes } = await readCatalog(root)
  if (!Array.isArray(registeredTypes))
    throw new Error("The trusted catalog reader returned an invalid catalog.")
  const types = [...registeredTypes]
  if (
    !matchesWhole(SHA256, sourceRevision) ||
    types.some((type) => !matchesWhole(TYPE, type)) ||
    new Set(types).size !== types.length
  )
    throw new Error("The trusted catalog reader returned an invalid catalog.")
  if (sourceRevision !== request.expectedCatalogSourceRevision)
    return { status: "refused", reason: "stale_catalog" }
  if (types.includes(request.expectedType))
    return {
      status: "refused",
      reason: "conflict",
      conflicts: [`Block "${request.expectedType}" is already registered.`],
    }
  return null
}

/** Zero-write review of the actual model validation and persistence projection. */
export async function previewBlockModelCreation(
  request: ReviewedBlockCreation,
  adapters: Pick<BlockCreationAdapters, "readCatalog">,
  root: string
): Promise<CreationReview | CreationRefusal> {
  const captured = captureRequest(request)
  const spec = parseRequest(captured, root)
  if (spec.type !== captured.expectedType)
    return { status: "refused", reason: "wrong_type" }
  for (const path of blockCreationPersistencePaths(spec, root)) rootFile(root, path)
  const refusal = await catalogRefusal(captured, adapters.readCatalog, root)
  if (refusal) return refusal
  const preview = await previewBlockSpecPersistence(spec, { root })
  return {
    ...preview,
    status: "reviewed",
    normalizedSpecJson: JSON.stringify(spec, null, 2),
    scaffold: scaffoldBlock(spec, { root }),
  }
}

function nameConflict(error: unknown): CreationRefusal {
  if (!isBlockNameError(error))
    throw error
  return { status: "refused", reason: "conflict", conflicts: [error.message] }
}

export async function reviewBlockModelCreation(
  request: ReviewedBlockCreation,
  adapters: Pick<BlockCreationAdapters, "readCatalog" | "readUsage">,
  root: string
): Promise<CreationReview | CreationRefusal> {
  const preview = await previewBlockModelCreation(request, adapters, root)
  if (preview.status === "refused" || preview.conflicts.length) return preview
  try {
    await assertNameUnused(preview.type, adapters.readUsage)
    return preview
  } catch (error) {
    return nameConflict(error)
  }
}

/** Apply only the trusted deterministic scaffold to an explicitly reviewed
 * catalog. Source origin and optional tools projections remain persistence's
 * ordinary behavior; the controller must refuse the source/blueprint itself. */
export async function createReviewedBlockModel(
  request: ReviewedBlockCreation,
  adapters: BlockCreationAdapters,
  root: string
): Promise<({ status: "created" } & PersistedBlock) | CreationRefusal> {
  assertSiteBlockWritable(request.expectedType, root, true)
  return withBlockWrite(
    root,
    {
      block: request.expectedType ?? "blocks",
      source: "createReviewedBlockModel",
    },
    async () => {
      const captured = captureRequest(request)
      const review = await previewBlockModelCreation(captured, adapters, root)
      if (review.status === "refused") return review
      if (review.conflicts.length)
        return {
          status: "refused",
          reason: "conflict",
          conflicts: review.conflicts,
        }
      const spec = parseBlockSpecJson(review.normalizedSpecJson, { newBlock: true })
      const paths = [
        ...new Set([
          ...blockCreationPersistencePaths(spec, root),
          ...review.files.map(({ path }) => path),
        ]),
      ]
      for (const path of paths) rootFile(root, path)
      const sourceConflicts = (): CreationRefusal | null => {
        const conflicts = [review.scaffold.descriptorPath, review.scaffold.rendererPath]
          .filter((path) => existsSync(rootFile(root, path)))
          .map((path) => `Source already exists: ${path}`)
        return conflicts.length ? { status: "refused", reason: "conflict", conflicts } : null
      }
      // An error before the first write leaves the rollback untouched, so a file
      // another process added during the run is never removed.
      const beforeWrite: { error?: unknown } = {}
      try {
        const outcome = await withFileRollback(root, paths, async () => {
          let ready = false
          let refusal: CreationRefusal | null = null
          const checkName = async () => {
            await assertNameUnused(spec.type, adapters.readUsage)
            if (ready) return // Cleanup checks usage only, after registration.
            // No backend call between this final catalog read and the first write.
            refusal = await catalogRefusal(captured, adapters.readCatalog, root)
            if (refusal) throw refusal
            for (const path of paths) rootFile(root, path)
            refusal = sourceConflicts()
            if (refusal) throw refusal
            ready = true
          }
          try {
            const result = await persistBlockSpec(spec, { root, assertNameUnused: checkName })
            await adapters.runCreationGate(spec.type, root)
            return { ...result, status: "created" as const }
          } catch (error) {
            // Preserve late owner edits on refusal before writing. Cleanup errors
            // must escape both rollback boundaries before becoming conflicts.
            if (refusal && error === refusal) return refusal
            if (!ready) {
              beforeWrite.error = error
              return null
            }
            throw error
          }
        })
        if (outcome) return outcome
      } catch (error) {
        return nameConflict(error)
      }
      if (isBlockNameError(beforeWrite.error)) return nameConflict(beforeWrite.error)
      const conflict = sourceConflicts()
      if (conflict) return conflict
      throw beforeWrite.error
    }
  )
}
