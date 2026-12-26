import { bindBlockFields, Text } from "@/components/block-kit"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import { isBlockModuleRendered } from "@/convex/lib/blocks/identity"
import { CONTACT_EDITABLE_DEFAULTS } from "./contact"
import { CONTACT_TEXTS, FORM_MODULE, type ContactBlock } from "./contact-block"
import { ContactFormClient } from "./contact-form-client"
import { getPublicMessages } from "@/lib/i18n/public-messages"

export function contactFormPresentation(block: ContactBlock, ctx: BlockRenderContext) {
  const preview = ctx.publicLinksOnly !== true || Boolean(ctx.isPreview || ctx.previewKitBlock)
  if (!preview && !ctx.publicPath)
    throw new Error("publicPath is required for a public contact form render.")
  const locale = (ctx.presentationLocale ?? ctx.locale).toLowerCase().split("-")[0]
  const defaults = CONTACT_EDITABLE_DEFAULTS[locale as keyof typeof CONTACT_EDITABLE_DEFAULTS] ?? CONTACT_EDITABLE_DEFAULTS.en
  const submitLabel = block.primary.submitLabel?.trim() || defaults.submitLabel
  const thankYouMessage = block.primary.thankYouMessage?.trim() || defaults.thankYouMessage
  const copy = { ...getPublicMessages(ctx.presentationLocale ?? ctx.locale).contactForm, submitLabel }
  const fields = bindBlockFields({ type: block.type, primary: CONTACT_TEXTS }, { ...block, primary: { ...block.primary, submitLabel, thankYouMessage } })
  const slots = {
    submitLabel: <Text fields={fields} fieldPath="primary.submitLabel" ctx={ctx} />,
    thankYouMessage: <Text fields={fields} fieldPath="primary.thankYouMessage" ctx={ctx} />,
  }
  return {
    copy, slots, thankYouMessage,
    blockKey: block.id,
    formAvailable: isBlockModuleRendered({ requiresModule: FORM_MODULE }, ctx),
    preview,
    // Where the form posts, and the Inbox's source page. The public route always
    // sets it. Admin previews and the simulator have no public address and never
    // submit (G11): "#" keeps a valid, non-empty action for the current document.
    publicPath: ctx.publicPath ?? "#",
    labelledBy: isOutlineFieldVisible(block.primary.heading) ? `${block.id}-heading` : undefined,

  }
}

/** While Forms is off: only the result of a message that was sent from an open
 * page. The block's own renderer is not asked, because the site owner can edit it. */
export function ContactFormResult({ block, ctx }: { block: ContactBlock; ctx: BlockRenderContext }) {
  const { copy, slots, thankYouMessage, preview, labelledBy, publicPath, blockKey } = contactFormPresentation(block, ctx)
  return preview ? null : <ContactFormClient locale={ctx.locale} copy={copy} slots={slots}
    thankYouMessage={thankYouMessage} preview={preview} labelledBy={labelledBy}
    publicPath={publicPath} blockKey={blockKey} statusOnly />
}
