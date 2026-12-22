import { bindBlockFields, RichText } from "@/components/block-kit"
import { contactFormDef, type ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { contactFormPresentation } from "@/lib/forms/contact-presentation"
import { ContactFormClient } from "./contact-form-client"

export function ContactForm({ block, ctx }: { block: ContactFormBlock; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(contactFormDef, block)
  const { copy, slots, thankYouMessage, preview, labelledBy, publicPath, blockKey, formAvailable } = contactFormPresentation(block, ctx)
  if (!formAvailable) return preview ? null : <ContactFormClient locale={ctx.locale} copy={copy} slots={slots}
    thankYouMessage={thankYouMessage} preview={preview} labelledBy={labelledBy}
    publicPath={publicPath} blockKey={blockKey} statusOnly />
  const headingId = `${block.id}-heading`
  const heading = isOutlineFieldVisible(block.primary.heading) ? (
    <RichText fields={fields} fieldPath="primary.heading" id={headingId}
      className="mt-stack text-title font-medium tracking-tight text-balance text-on-surface" ctx={ctx} />
  ) : null
  const content = (
    <section className="bg-surface">
      <div className="mx-auto max-w-content">
        <ContactFormClient locale={ctx.locale} copy={copy} slots={slots}
          thankYouMessage={thankYouMessage} preview={preview} labelledBy={labelledBy}
          publicPath={publicPath} blockKey={blockKey} heading={heading} />
      </div>
    </section>
  )
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
