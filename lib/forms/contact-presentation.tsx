import type { ReactNode } from "react"
import { bindBlockFields, RichText, Text } from "@/components/block-kit"
import { contactFormDef, type ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { fieldHeadingLevel, isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import { isBlockModuleRendered } from "@/convex/lib/blocks/identity"
import { resolveContactFormCopy, type ContactFormCopy } from "./contact"

export function contactFormPresentation(block: ContactFormBlock, ctx: BlockRenderContext) {
  const preview = ctx.publicLinksOnly !== true || Boolean(ctx.isPreview || ctx.previewKitBlock)
  if (!preview && !ctx.publicPath)
    throw new Error("publicPath is required for a public contact form render.")
  const copy = resolveContactFormCopy(block.primary, ctx.presentationLocale ?? ctx.locale)
  // Bind displayed defaults too: the first click edits what the owner sees.
  const fields = bindBlockFields(contactFormDef, { ...block, primary: { ...block.primary, ...copy } })
  const slots = Object.fromEntries(Object.keys(copy).map((key) => [key,
    <Text key={key} fields={fields} fieldPath={`primary.${key as keyof ContactFormCopy}`} ctx={ctx} />,
  ])) as Record<keyof ContactFormCopy, ReactNode>
  return {
    copy, slots,
    blockKey: block.id,
    formAvailable: isBlockModuleRendered(contactFormDef, ctx),
    preview,
    // Where the form posts, and the Inbox's source page. The public route always
    // sets it. Admin previews and the simulator have no public address and never
    // submit (G11): "#" keeps a valid, non-empty action for the current document.
    publicPath: ctx.publicPath ?? "#",
    headingLevel: Math.min(6, fieldHeadingLevel(ctx.outline, "primary.heading") + 1),
    labelledBy: isOutlineFieldVisible(block.primary.heading) ? `${block.id}-heading` : undefined,
    privacyNote: !fields.isEmpty("primary.privacyNote")
      ? <RichText fields={fields} fieldPath="primary.privacyNote" ctx={ctx} />
      : null,
  }
}
