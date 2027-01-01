import { isBlockModuleRendered, readBlock, type BlockStructure } from "@/convex/lib/blocks/identity"
import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { withPublicFormTexts } from "@/convex/lib/blocks/current"
import {
  visibleOutlineBlocks,
  type PageOutline,
} from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { needsForms } from "@/lib/forms/contact-block"
import { ContactFormResult } from "@/lib/forms/contact-presentation"
import { formPlace, sendsForms } from "@/lib/forms/form-place"
import { FormResult } from "@/lib/forms/form-sender"
import { RichTextContent } from "./render-helpers"
import { BLOCK_COMPONENTS } from "./block-registry"
import { resolveRenderedBlockPresentation } from "@/components/blocks/presentations/resolution"
import { SITE_PRESENTATION_DEFAULTS } from "@/components/blocks/presentations/site-defaults"
import { renderBlockPresentation } from "@/components/blocks/presentations/registry"

export type BlockRendererRegistry = Partial<{
  [T in Block["type"]]: (
    block: Extract<Block, { type: T }>,
    ctx: BlockRenderContext
  ) => React.ReactNode
}>

/**
 * Fallback for a block type with no registered component yet (e.g. freshly
 * generated and not styled). Renders recognizable fields so the page is never
 * broken, with a dev hint.
 */
function FallbackBlock({ block }: { block: Block }) {
  const primary = "primary" in block ? readBlock(block).primary : undefined
  const title =
    primary && "title" in primary ? (primary.title as string) : undefined
  const content =
    primary && "content" in primary ? (primary.content as string) : undefined

  return (
    <section className="border-y border-dashed px-6 py-10">
      <div className="mx-auto max-w-2xl space-y-2">
        <p className="font-mono text-xs text-muted-foreground">
          Unstyled block: {readBlock(block).type}
        </p>
        {title && <p className="text-2xl font-semibold">{title}</p>}
        {content && <RichTextContent value={content} profile="basic" />}
      </div>
    </section>
  )
}

function isModuleVisible(block: BlockStructure, ctx: BlockRenderContext): boolean {
  return isBlockModuleRendered(readBlockDefinition(block.type), ctx)
}

/** The occurrences this registry can render on the public page. */
export function blocksForOutline(
  blocks: Block[],
  ctx: BlockRenderContext,
  registry: BlockRendererRegistry = BLOCK_COMPONENTS
): Block[] {
  return visibleOutlineBlocks(blocks).filter((block) => {
    const { type } = readBlock(block)
    return (
      isModuleVisible(block, ctx) &&
      Object.hasOwn(registry, type) &&
      typeof registry[type as keyof typeof registry] === "function" &&
      (!ctx.presentationCatalog ||
        ctx.presentationCatalog.installedTypes.includes(type))
    )
  })
}

export function BlockList({
  blocks,
  ctx,
  outline,
  registry = BLOCK_COMPONENTS,
}: {
  blocks: Block[]
  ctx: BlockRenderContext
  outline: PageOutline
  registry?: BlockRendererRegistry
}) {
  const registryReads: Readonly<
    Partial<
      Record<string, (block: never, ctx: BlockRenderContext) => React.ReactNode>
    >
  > = registry
  if (ctx.publicLinksOnly) blocks = blocks.map((block) => withPublicFormTexts(block, ctx.locale))
  const visible = visibleOutlineBlocks(blocks)
  const installed = blocksForOutline(blocks, ctx, registry)
  const installedIds = new Set(installed.map((block) => readBlock(block).id))
  return (
    <>
      {visible.map((block) => {
        const { id, type, presentationIdV1 } = readBlock(block)
        if (!isModuleVisible(block, ctx)) {
          // While Forms is off, the module prints the result of a sent message
          // (nothing when idle), outside any block layout.
          const definition = readBlockDefinition(type)
          if (!needsForms(definition) || registry !== BLOCK_COMPONENTS || ctx.previewBlock) return null
          if (definition?.inputs) {
            if (!sendsForms(ctx)) return null
            const { address, words } = formPlace(id, ctx)
            return <FormResult key={id} address={address} words={words} />
          }
          return <ContactFormResult key={id} block={block as never} ctx={ctx} />
        }
        if (!installedIds.has(id)) {
          if (!ctx.previewBlock) return null
          return (
            <div key={id}>
              {ctx.previewBlock(block, () => (
                <FallbackBlock block={block} />
              ))}
            </div>
          )
        }
        const renderDefault = registryReads[type]!
        const usesSiteDefault =
          registry === BLOCK_COMPONENTS &&
          Object.hasOwn(SITE_PRESENTATION_DEFAULTS, type)
        const resolution =
          ctx.presentationCatalog &&
          (presentationIdV1 !== undefined || usesSiteDefault)
            ? resolveRenderedBlockPresentation(ctx.presentationCatalog, {
                type,
                presentationId: presentationIdV1,
              })
            : null
        const renderOccurrence = (context: BlockRenderContext) => {
          context = {
            ...context,
            outline: outline.fieldsByBlockId[id],
          }
          // A supplied registry always owns its Default. Resolve a recorded
          // choice once, and dispatch only a qualified non-default choice.
          if (
            registry === BLOCK_COMPONENTS &&
            resolution &&
            resolution.status !== "refused" &&
            resolution.resolvedId !== "default"
          ) {
            const result = renderBlockPresentation(block, context, resolution)
            if (result.status === "rendered") return result.node
          }
          return renderDefault(block as never, context)
        }
        // This div marks where the shared block space applies (app/globals.css,
        // `[data-block-space]`). The page preview marks its own occurrence div
        // instead, because that div also holds the editor controls.
        // `data-block` names the block type for the block's own style file
        // (`<type>.custom.css`, layer `site-blocks`).
        return (
          <div
            key={id}
            className="@container"
            data-block={type}
            {...(ctx.previewBlock ? {} : { "data-block-space": "" })}
          >
            {ctx.previewBlock
              ? ctx.previewBlock(block, renderOccurrence)
              : ctx.placeBlock
                ? ctx.placeBlock(block, () => renderOccurrence({ ...ctx, placeBlock: undefined }))
                : renderOccurrence(ctx)}
          </div>
        )
      })}
    </>
  )
}
