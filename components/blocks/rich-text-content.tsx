import { type RichTextProfile } from "@/convex/lib/richtext/profiles"
import { richTextToDocument } from "@/lib/rich-text/render"
import { type BlockRenderContext } from "@/lib/blocks/links"
import { renderStaticRichTextDocument } from "@/lib/rich-text/static-render"
import { cn } from "@/lib/utils"
import { BASIC_PARAGRAPH_GAP, RICH_TEXT_LINK_CLASSES, RICH_TEXT_PROSE_CLASSES } from "@/lib/rich-text/basic-text-paste"

export { isRenderableRichTextImageSource } from "@/lib/rich-text/render"

/** Render profile-constrained rich text as React elements, never raw HTML. */
export function RichTextContent({
  value,
  profile,
  ctx,
  className,
  fieldPath,
}: {
  value: string
  profile: RichTextProfile
  ctx?: BlockRenderContext
  className?: string
  fieldPath?: string
}) {
  const document = richTextToDocument(value, profile, ctx)
  const classes =
    profile === "inline"
      ? cn(RICH_TEXT_LINK_CLASSES, className)
      : cn(
          RICH_TEXT_PROSE_CLASSES,
          RICH_TEXT_LINK_CLASSES,
          className,
          profile === "basic" && BASIC_PARAGRAPH_GAP
        )
  const rendered =
    profile === "inline" ? (
      <span className={classes}>
        {renderStaticRichTextDocument(document, profile)}
      </span>
    ) : (
      <div className={classes}>
        {renderStaticRichTextDocument(document, profile)}
      </div>
    )
  return fieldPath && ctx?.previewRichText
    ? ctx.previewRichText({
        fieldPath,
        value,
        profile,
        className: classes,
        rendered,
      })
    : rendered
}
