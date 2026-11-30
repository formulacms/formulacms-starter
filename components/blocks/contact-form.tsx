import { bindBlockFields, RichText, Text } from "@/components/block-kit"
import { contactFormDef } from "@/convex/lib/blocks/contactForm"
import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import Link from "next/link"
import type { ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { linkToHref } from "@/lib/blocks/links"

import { ContactFormClient } from "./contact-form-client"
import { contactFormPresentation } from "@/lib/forms/contact-presentation"
import { stableItemKeys } from "@/lib/blocks/keys"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"

/**
 * Contact Form renderer — section heading with contact detail cards and a
 * static contact form, rewritten token-bound from the `contact-02` shadcn
 * block (ADR-0016, ADR-0020).
 *
 * Design source: eyebrow → heading → optional body intro → two-column layout:
 * a 2-col grid of contact detail cards on the left, a static contact form
 * card on the right.
 *
 * CSS drops (not modelled as fields):
 *   - Detail card icons (MailIcon, MessageCircle, MapPinIcon, PhoneIcon) →
 *     none are in the curated BLOCK_ICONS set; dropped entirely.
 *   - Icon container bg/border/size → dropped with the icons.
 *   - Card outer wrapper background/border/padding from source → CSS tokens
 *     (bg-surface-2, border-border, rounded-lg, p-gutter).
 *   - Form structure and validation rules are static renderer wiring; labels,
 *     placeholders, and confirmation copy are localized block content.
 *   - Layout widths from source block → container tokens
 *     (max-w-content, max-w-prose-content).
 *   - Raw spacing from source block → design-system tokens
 *     (py-section, px-gutter, mt-section, mt-stack, gap-gutter).
 *   - Raw type sizes from source block → type-scale tokens
 *     (text-title, text-heading, text-lead, text-body).
 *
 * Token discipline: ALL sizing, color, and spacing utilities bind to ADR-0020
 * design-system tokens (bg-surface, bg-surface-2, text-on-surface,
 * text-on-surface-muted, text-brand, text-title, text-heading, text-lead,
 * text-body, text-caption, py-section, px-gutter, mt-stack, mt-section,
 * gap-gutter, gap-stack, max-w-content, max-w-prose-content, rounded-lg,
 * rounded-md, border-border). No raw Tailwind scale values.
 */
export function ContactForm({
  block,
  ctx,
}: {
  block: ContactFormBlock
  ctx: BlockRenderContext
}) {
  const { primary } = block
  const fields = bindBlockFields(contactFormDef, block)
  const itemKeys = stableItemKeys(block.items, (item) =>
    richTextToPlainText(item.label)
  )
  const { copy, slots, privacyNote, preview, headingLevel, labelledBy, publicPath, blockKey, formAvailable } = contactFormPresentation(block, ctx)
  const headingId = `${block.id}-heading`
  const content = (
    <section
      aria-labelledby={
        isOutlineFieldVisible(primary.heading) ? headingId : undefined
      }
      className="bg-surface px-gutter py-section"
    >
      <div className="mx-auto max-w-content">
        {/* Section header */}
        {primary.eyebrow && (
          <p className="text-caption font-semibold tracking-wide text-brand uppercase">
            {
              <Text
                fields={fields}
                fieldPath="primary.eyebrow"
                as="span"
                ctx={ctx}
              />
            }
          </p>
        )}
        {isOutlineFieldVisible(primary.heading) && (
          <RichText
            fields={fields}
            fieldPath="primary.heading"
            id={headingId}
            className="mt-stack text-title font-medium tracking-tight text-balance text-on-surface"
            ctx={ctx}
          />
        )}
        {primary.body && (
          <div className="mt-stack max-w-prose-content text-lead text-on-surface-muted">
            <RichText fields={fields} fieldPath="primary.body" ctx={ctx} />
          </div>
        )}

        {/* Content columns: detail cards + form */}
        <div className="mt-section flex flex-col gap-gutter lg:flex-row lg:items-start">
          {/* Detail cards grid */}
          <div className="grid grid-cols-1 gap-gutter sm:grid-cols-2 lg:grow">
            {block.items.map((item, index) => {
              const href = linkToHref(item.link, ctx)
              return (
                <div
                  key={itemKeys[index]}
                  className="min-w-0 rounded-lg border border-border bg-surface-2 p-gutter [overflow-wrap:anywhere]"
                >
                  {isOutlineFieldVisible(item.label) && (
                    <RichText
                      fields={fields}
                      fieldPath={`items[${index}].label`}
                      className="text-lead font-semibold text-on-surface"
                      ctx={ctx}
                    />
                  )}
                  {item.description && (
                    <p className="mt-stack text-body text-on-surface-muted">
                      {
                        <Text
                          fields={fields}
                          fieldPath={`items[${index}].description`}
                          as="span"
                          ctx={ctx}
                        />
                      }
                    </p>
                  )}
                  {href ? (
                    <Link
                      href={href}
                      className="mt-stack block rounded-sm text-body font-medium text-brand underline-offset-4 transition-colors hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {
                        <Text
                          fields={fields}
                          fieldPath={`items[${index}].value`}
                          as="span"
                          ctx={ctx}
                        />
                      }
                    </Link>
                  ) : (
                    <p className="mt-stack text-body font-medium text-on-surface">
                      {
                        <Text
                          fields={fields}
                          fieldPath={`items[${index}].value`}
                          as="span"
                          ctx={ctx}
                        />
                      }
                    </p>
                  )}
                </div>
              )
            })}
          </div>

          {/* Live contact form (client component — wires the public
              `submitContact` mutation via a Server Action). Form off: no form. */}
          {formAvailable && (
            <div className="w-full max-w-prose-content lg:shrink-0">
              <ContactFormClient locale={ctx.locale} copy={copy} slots={slots} privacyNote={privacyNote} preview={preview} headingLevel={headingLevel} labelledBy={labelledBy} publicPath={publicPath} blockKey={blockKey} />
            </div>
          )}
        </div>
        {/* Outside the flex row so an empty receiver adds no gap. Preview
            never receives public posts and keeps its existing Form-off view. */}
        {!formAvailable && !preview && (
          <ContactFormClient locale={ctx.locale} copy={copy} slots={slots} privacyNote={privacyNote} preview={preview} headingLevel={headingLevel} labelledBy={labelledBy} publicPath={publicPath} blockKey={blockKey} statusOnly />
        )}
      </div>
    </section>
  )
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
