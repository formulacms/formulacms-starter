import { assertSiteBlockWritable } from "../../site/paths"
import { blockAssetPaths } from "../../site/asset-owner"
import { isBlockNameError } from "./name-reservation"
import { withBlockWrite } from "./write-lock"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { BlockSpec } from "./scaffold"
import type { ScriptFiles } from "./script-files"
import {
  persistBlockSpec,
  blockCreationPersistencePaths,
  type BodyRules,
  type PersistedBlock,
} from "./persist"
import { blockOriginalReferencePaths, blockReferencePaths } from "./reference"
import { referenceContractPath } from "./reference-contract"
import { withFileRollback } from "../../factories/file-rollback"

export type BlockCreationFinalizer = {
  run: () => unknown | Promise<unknown>
}

export type CreateBlockRecoverablyOptions = {
  assertNameUnused?: () => Promise<void>
  root?: string
  rendererBody?: string
  /** Already-built content of the block's own style file (default empty). */
  styleSource?: string
  finalizers?: readonly BlockCreationFinalizer[]
  bodyRules?: BodyRules
  /** The pasted script of the block. */
  script?: ScriptFiles
  /** The own CSS of the pasted section. */
  pastedCss?: string
  /** Additional root-relative files a finalizer may move, replace, or delete.
   *  Pending original-reference uploads are the primary caller. */
  extraRollbackPaths?: readonly string[]
}

async function existingPath(root: string, path: string): Promise<boolean> {
  try {
    await stat(join(root, path))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
}

export async function findBlockCreationReferenceConflicts(
  type: string,
  root = process.cwd()
): Promise<string[]> {
  const assetPaths = [
    ...blockAssetPaths(type),
    ...blockOriginalReferencePaths(type, root),
  ]
  const inspected = await Promise.all(
    assetPaths.map(async (path) => ({
      path,
      exists: await existingPath(root, path),
    }))
  )
  return inspected.filter(({ exists }) => exists).map(({ path }) => path)
}

/**
 * Persist and finalize one generated Block Type as a single recoverable unit.
 *
 * The inner persistence boundary rolls back every descriptor/registration
 * stage. This outer boundary extends the same exact pre-run snapshot across
 * source references and validation gates, so a later failure cannot strand a
 * complete-looking or partial Block Type.
 */
export async function createBlockRecoverably(
  spec: BlockSpec,
  options: CreateBlockRecoverablyOptions = {}
): Promise<PersistedBlock> {
  const root = options.root ?? process.cwd()
  assertSiteBlockWritable(spec.type, root, true)
  return withBlockWrite(
    root,
    { block: spec.type, source: "createBlockRecoverably" },
    async () => {
      const rollbackPaths = [
        ...blockCreationPersistencePaths(spec, root, options),
        ...blockReferencePaths(spec.type),
        ...blockOriginalReferencePaths(spec.type, root),
        // The tracked contract is written alongside the reference, so a failed
        // creation must be able to take it back out too.
        referenceContractPath(root),
        ...(options.extraRollbackPaths ?? []),
      ]
      const referenceConflicts = await findBlockCreationReferenceConflicts(
        spec.type,
        root
      )
      if (referenceConflicts[0]) {
        throw new Error(
          `Source reference already exists: ${referenceConflicts[0]}`
        )
      }

      let checked = false
      const result = await withFileRollback(root, rollbackPaths, async () => {
        const persisted = await persistBlockSpec(spec, {
          root,
          assertNameUnused: async () => {
            await options.assertNameUnused?.()
            checked = true
          },
          rendererBody: options.rendererBody,
          styleSource: options.styleSource,
          bodyRules: options.bodyRules,
          script: options.script,
          pastedCss: options.pastedCss,
        }).catch((error: unknown) => {
          // An initial refusal must not restore snapshots over intervening edits.
          if (!checked && isBlockNameError(error)) return error
          throw error
        })
        if (isBlockNameError(persisted)) return persisted
        for (const finalizer of options.finalizers ?? []) {
          await finalizer.run()
        }
        return persisted
      })
      if (isBlockNameError(result)) throw result
      return result
    }
  )
}
