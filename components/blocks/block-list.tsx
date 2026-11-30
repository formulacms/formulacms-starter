import { isBlockModuleRendered, readBlock, type BlockStructure } from "@/convex/lib/blocks/identity"
import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"
import { readFieldText } from "@/convex/lib/richtext/transitions"
import { richTextToDocument } from "@/lib/rich-text/render"
import {
  isOutlineFieldVisible,
  resolvePageOutline,
  visibleOutlineBlocks,
  type PageOutline,
} from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"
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

const REGION_HEADING_FIELDS: Record<string, "title" | "heading"> = {
  "faq-simple": "heading",
  "faq-accordion-two-column": "title",
  "features-icon-grid": "heading",
  "cta-band": "heading",
  "contact-form": "heading",
  "site-search": "heading",
  "starter-steps-numbered": "heading",
}

function regionNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase()
}

/** Match the shipped renderers, including retained starter-only block types. */
function renderedRegionNames(block: BlockStructure, outline: PageOutline) {
  const names: string[] = []
  const field = REGION_HEADING_FIELDS[block.type]
  const hero = [
    "hero-with-image",
    "hero-agency",
    "hero-with-testimonial-overlay",
  ].includes(block.type)
  const heading = hero
    ? outline.fieldsByBlockId[block.id]?.pageHeading
    : field
      ? block.primary[field]
      : undefined
  if (typeof heading === "string" && isOutlineFieldVisible(heading)) {
    // Kit titles and legacy HeadingSlot content both use this tolerant reader.
    // Project its document, never the stored HTML (inline joins and entities).
    names.push(
      richTextToPlainText(JSON.stringify(richTextToDocument(heading, "inline")))
    )
  }
  if (
    block.type === "faq-simple" ||
    block.type === "faq-accordion-two-column"
  ) {
    const items =
      block.type === "faq-simple" ? block.items : block.primary.items
    const fieldPath =
      block.type === "faq-simple" ? "items.question" : "primary.items.question"
    if (Array.isArray(items)) {
      for (const item of items) {
        if (typeof item?.question !== "string") continue
        // FAQ Simple transitions recognized title documents; plain questions
        // and the two-column renderer's questions remain literal text.
        const name = readFieldText(
          { blockType: block.type, fieldPath },
          item.question
        )
        if (name.trim()) names.push(name)
      }
    }
  }
  return names.map((name) => ({
    id: block.id,
    name,
    key: regionNameKey(name),
    hero,
  }))
}

/** One inventory owns collision counts and reservations; only Heroes rename. */
function collisionRegionLabels(
  blocks: Block[],
  outline: PageOutline
): Map<string, string> {
  const regions = blocks.flatMap((block) => renderedRegionNames(block, outline))
  const counts = new Map<string, number>()
  for (const { key } of regions) counts.set(key, (counts.get(key) ?? 0) + 1)
  const reserved = new Set(
    regions
      .filter(({ key, hero }) => !hero || counts.get(key) === 1)
      .map(({ key }) => key)
  )
  const labels = new Map<string, string>()
  const ordinals = new Map<string, number>()
  for (const { id, name, key, hero } of regions) {
    if (!hero || counts.get(key) === 1) continue
    let ordinal = ordinals.get(key) ?? 1
    while (reserved.has(regionNameKey(`${name} ${ordinal}`))) ordinal++
    const label = `${name} ${ordinal}`
    labels.set(id, label)
    reserved.add(regionNameKey(label))
    ordinals.set(key, ordinal + 1)
  }
  return labels
}

function isModuleVisible(block: BlockStructure, ctx: BlockRenderContext): boolean {
  const descriptor = readBlockDefinition(block.type)
  return descriptor?.renderWithoutModule === true || isBlockModuleRendered(descriptor, ctx)
}

/** The host and block zone must agree on which occurrences can own the Heading. */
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
  const visible = visibleOutlineBlocks(blocks)
  const installed = blocksForOutline(blocks, ctx, registry)
  // Unavailable occurrences cannot claim headings or reserve region names.
  const renderedOutline =
    installed.length === visible.length
      ? outline
      : resolvePageOutline({
          blocks: installed,
          locale: outline.locale,
          mode: outline.mode,
          pageHeading: outline.pageHeading,
        })
  const regionLabels = collisionRegionLabels(installed, renderedOutline)
  const installedIds = new Set(installed.map((block) => readBlock(block).id))
  return (
    <>
      {visible.map((block) => {
        const { id, type, presentationIdV1 } = readBlock(block)
        if (!isModuleVisible(block, ctx)) return null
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
            outline: renderedOutline.fieldsByBlockId[id],
            regionLabel: regionLabels.get(id),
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
        return (
          <div key={id}>
            {ctx.previewBlock
              ? ctx.previewBlock(block, renderOccurrence)
              : renderOccurrence(ctx)}
          </div>
        )
      })}
    </>
  )
}
