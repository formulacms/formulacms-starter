import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import type { RichTextBlock } from "@/convex/lib/blocks/richText"
import { richTextDef } from "@/convex/lib/blocks/richText"
import type { BlockRenderContext } from "@/lib/blocks/links"
import {
  bindBlockFields,
  keepsEmptyRequiredSlot,
  RichText,
} from "@/components/block-kit"

export function RichTextSection({
  block,
  ctx,
}: {
  block: RichTextBlock
  ctx?: BlockRenderContext
}) {
  const fields = bindBlockFields(richTextDef, block)
  // Each visible field renders; the block disappears only when both are empty,
  // except in the editor preview, which keeps the required Body's slot.
  const hasHeading = isOutlineFieldVisible(block.primary.heading)
  if (
    !hasHeading &&
    !isOutlineFieldVisible(block.primary.body, {
      kind: "body",
      profile: "full",
    }) &&
    !keepsEmptyRequiredSlot(fields, "primary.body", ctx)
  )
    return null
  const headingId = `${block.id}-heading`
  const content = (
    <section
      aria-labelledby={hasHeading ? headingId : undefined}
      className="[&_mark]:bg-mark-background [&_mark]:text-mark-foreground"
    >
      {hasHeading && (
        <header className="mx-auto mb-stack max-w-prose-content">
          <RichText
            fields={fields}
            fieldPath="primary.heading"
            id={headingId}
            className="font-public-heading text-title font-medium tracking-tight text-balance text-on-surface"
            ctx={ctx}
          />
        </header>
      )}
      <RichText
        fields={fields}
        ctx={ctx}
        fieldPath="primary.body"
        className="mx-auto max-w-prose-content"
      />
    </section>
  )
  return ctx?.previewKitBlock ? ctx?.previewKitBlock(content) : content
}
