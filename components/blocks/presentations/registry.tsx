import { readBlock } from "@/convex/lib/blocks/identity"
import type { ReactNode } from "react"
import type { Block } from "@/convex/lib/blocks"
import type { RenderPresentationResolution } from "./resolution"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { BLOCK_COMPONENTS } from "../block-registry"

/** Installed dispatch availability, separate from catalog qualification. */
export function hasBlockPresentationRenderer(
  type: string,
  id: string
): boolean {
  return id === "default" && Object.hasOwn(BLOCK_COMPONENTS, type)
}

export type BlockPresentationRenderResult =
  | {
      status: "rendered"
      resolution: Exclude<RenderPresentationResolution, { status: "refused" }>
      node: ReactNode
    }
  | {
      status: "refused"
      reason: "resolution-refused" | "type-mismatch" | "renderer-unavailable"
      resolution: RenderPresentationResolution
    }

/**
 * Consume the whole resolver result so retained requested IDs/fallback reasons
 * survive dispatch. This is an explicit internal source adapter, not public
 * registration, Page acceptance or support for a legacy custom registry.
 */
export function renderBlockPresentation(
  block: Block,
  ctx: BlockRenderContext,
  resolution: RenderPresentationResolution
): BlockPresentationRenderResult {
  if (resolution.status === "refused")
    return { status: "refused", reason: "resolution-refused", resolution }
  if (readBlock(block).type !== resolution.type)
    return { status: "refused", reason: "type-mismatch", resolution }
  if (
    !hasBlockPresentationRenderer(readBlock(block).type, resolution.resolvedId)
  )
    return { status: "refused", reason: "renderer-unavailable", resolution }
  // The discriminator selects the existing generated, type-complete registry.
  // Keep its current dispatch rather than duplicating the renderers.
  const rendererReads: Readonly<
    Partial<
      Record<string, (block: never, context: BlockRenderContext) => ReactNode>
    >
  > = BLOCK_COMPONENTS
  const renderDefault = rendererReads[readBlock(block).type] as (
    value: Block,
    context: BlockRenderContext
  ) => ReactNode
  return { status: "rendered", resolution, node: renderDefault(block, ctx) }
}
