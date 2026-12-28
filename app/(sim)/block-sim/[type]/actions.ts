"use server"

import { readFile, stat } from "node:fs/promises"
import { relative } from "node:path"
import {
  writeBlockFileAtomically,
  withBlockWrite,
} from "@/lib/blocks/authoring/write-lock"
import { blockWriteAdminMessage } from "@/lib/blocks/authoring/write-action"
import { revalidatePath } from "next/cache"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { requireInstallationOwner } from "@/lib/owner-server"
import { assertBlockNotArchived, assertSiteBlockWritable } from "@/lib/site/paths"
import {
  comparisonSnapshotFile,
  comparisonSnapshotUrl,
  type ThumbnailVariant,
} from "@/lib/blocks/thumbnails"
import type { BlockReferenceVariant } from "@/lib/blocks/authoring/reference"

export type CaptureResult =
  | {
      ok: true
      before: { desktop: boolean; mobile: boolean }
      version: number
    }
  | { ok: false; error: string }
export type ReplaceSourceImageResult =
  | { ok: true; url: string; note: string | null }
  | {
      ok: false
      error: string
      reason?: "refused" | "rolled-back" | "rollback-failed"
    }

/**
 * Re-capture the catalog thumbnail and full-page comparison snapshots for a
 * single block type. Dev-only — mirrors the simulator route's own
 * `process.env.NODE_ENV` gate. Returns a structured result so the client can
 * surface success/failure as a toast instead of failing silently.
 */
export async function captureBlockThumbnail(
  type: string,
  checkpointId?: string
): Promise<CaptureResult> {
  if (process.env.NODE_ENV === "production") {
    return { ok: false, error: "Snapshot capture is dev-only" }
  }
  try {
    await requireInstallationOwner(
      "Only the installation owner can update block thumbnails."
    )
    if (!(INSTALLED_BLOCK_TYPES as readonly string[]).includes(type)) {
      return { ok: false, error: `Unknown block type: ${type}` }
    }
    assertSiteBlockWritable(type)
    return await withBlockWrite(
      process.cwd(),
      { block: type, source: "block-lab:thumbnail" },
      async () => {
        assertBlockNotArchived(type)
        const { captureMany } =
          await import("@/scripts/capture-block-thumbnails")
        const before = await preserveCurrentSnapshots(type)
        await captureMany([type], { viewports: ["desktop", "mobile"] })
        if (checkpointId) {
          const { sealCheckpointPictures } = await import("@/lib/blocks/visual-tweak/class-operation-files")
          await sealCheckpointPictures(process.cwd(), type, checkpointId)
        }
        revalidatePath(`/block-sim/${type}`)
        revalidatePath(`/admin/blocks/${type}`)
        // Bust next/image cache for the catalog tiles.
        revalidatePath(`/block-sim/${type}.png`)
        revalidatePath(`/block-sim/${type}.mobile.png`)
        revalidatePath(`/block-sim/${type}.before.png`)
        revalidatePath(`/block-sim/${type}.mobile.before.png`)
        revalidatePath(comparisonSnapshotUrl(type))
        revalidatePath(comparisonSnapshotUrl(type, "mobile"))
        revalidatePath(comparisonSnapshotUrl(type, "desktop", "before"))
        revalidatePath(comparisonSnapshotUrl(type, "mobile", "before"))
        return { ok: true, before, version: Date.now() }
      }
    )
  } catch (err) {
    return {
      ok: false,
      error:
        (await blockWriteAdminMessage(err)) ??
        (err instanceof Error ? err.message : String(err)),
    }
  }
}

async function preserveCurrentSnapshots(
  type: string
): Promise<{ desktop: boolean; mobile: boolean }> {
  const [desktop, mobile] = await Promise.all([
    preserveCurrentSnapshot(type, "desktop"),
    preserveCurrentSnapshot(type, "mobile"),
  ])
  return { desktop, mobile }
}

async function preserveCurrentSnapshot(
  type: string,
  variant: ThumbnailVariant
): Promise<boolean> {
  const current = comparisonSnapshotFile(type, variant)
  const before = comparisonSnapshotFile(type, variant, "before")
  let bytes: Buffer
  try {
    const info = await stat(current)
    if (!info.isFile()) return false
    bytes = await readFile(current)
  } catch {
    return false
  }
  try {
    writeBlockFileAtomically(
      process.cwd(),
      relative(process.cwd(), before),
      bytes
    )
    return true
  } catch {
    return false
  }
}

/**
 * Replace the stored design for one block variant. Dev-only. Goes through the
 * single ingestion path (block-fidelity plan §5 B2), so the comparison
 * baseline, the preserved upload, and the tracked width contract are replaced
 * together or not at all. The returned URL embeds a cache-buster so the
 * on-page <Image> picks up the new bytes immediately.
 */
export async function replaceSourceImageAction(input: {
  type: string
  variant: BlockReferenceVariant
  dataUrl: string
  mediaType: string
  cssWidth: number
}): Promise<ReplaceSourceImageResult> {
  if (process.env.NODE_ENV === "production") {
    return { ok: false, error: "Source image edits are dev-only" }
  }
  try {
    await requireInstallationOwner(
      "Only the installation owner can update source images."
    )
    if (!(INSTALLED_BLOCK_TYPES as readonly string[]).includes(input.type)) {
      return { ok: false, error: `Unknown block type: ${input.type}` }
    }
    if (input.variant !== "desktop" && input.variant !== "mobile") {
      return {
        ok: false,
        error: `Unknown source image variant: ${input.variant}`,
      }
    }
    assertSiteBlockWritable(input.type)
    return await withBlockWrite(
      process.cwd(),
      { block: input.type, source: "block-lab:reference" },
      async () => {
        assertBlockNotArchived(input.type)
        const [
          {
            decodeBlockReferenceDataUrl,
            persistBlockReference,
            blockReferenceArtifactPaths,
          },
          { FileRollbackError },
        ] = await Promise.all([
          import("@/lib/blocks/authoring/reference"),
          import("@/lib/factories/file-rollback"),
        ])
        const source = decodeBlockReferenceDataUrl({
          dataUrl: input.dataUrl,
          mediaType: input.mediaType,
        })
        try {
          const result = await persistBlockReference({
            type: input.type,
            variant: input.variant,
            source,
            mediaType: input.mediaType,
            cssWidth: input.cssWidth,
            // Supplying a design through this flow asserts it is the section crop;
            // the width is the one the person just stated, so it is an accepted
            // baseline rather than a recovered historical value.
            provenance: "accepted-baseline",
            sectionCropAccepted: true,
          })
          revalidatePath(`/block-sim/${input.type}`)
          revalidatePath(`/admin/blocks/${input.type}`)
          return {
            ok: true,
            url: `${result.url}?v=${Date.now()}`,
            note: result.warning,
          }
        } catch (err) {
          const artifacts = blockReferenceArtifactPaths(
            input.type,
            input.variant,
            input.mediaType
          ).join(", ")
          if (err instanceof FileRollbackError) {
            return {
              ok: false,
              reason: "rollback-failed",
              error:
                "The design was not saved, and the earlier versions could not be put back. " +
                `These files may be half-updated, so check them before trying again: ${artifacts}. ` +
                `What went wrong: ${messageOf(err.operationError)}`,
            }
          }
          return {
            ok: false,
            reason: "rolled-back",
            error:
              "The design was not saved. Everything it would have changed was put " +
              `back exactly as it was: ${artifacts}. ` +
              `What went wrong: ${messageOf(err)}`,
          }
        }
      }
    )
  } catch (err) {
    return {
      ok: false,
      error: (await blockWriteAdminMessage(err)) ?? messageOf(err),
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface RefineBlockRendererArgs {
  readonly blockType: string
  readonly rendererSource: string
  readonly imageDataUrl?: string
  readonly imageMediaType?: string
  readonly target?: {
    readonly fieldPath: string
    readonly humanLabel: string
    readonly text?: string
  }
  readonly brief: string
  readonly previousAttempt?: string
  readonly previousError?: string
}

export interface RefineBlockRendererResult {
  readonly proposal: string
  readonly rendererBody: string | null
  readonly modelId: string
}

export async function refineBlockRendererDev(
  _args: RefineBlockRendererArgs
): Promise<RefineBlockRendererResult> {
  void _args
  assertLocalDevelopment("Renderer refine in the block simulator")
  await requireInstallationOwner(
    "Only the installation owner can refine the renderer."
  )

  throw new Error(
    "Whole-renderer changes are unavailable in the simulator. Structural changes require the reviewed developer workflow planned for Phase 4."
  )
}
