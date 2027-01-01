import { bindBlockFields, KitForm, KitInput, RichText, Text } from "@/components/block-kit"
import { contactFormDef, type ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { Button, Card, CardContent } from "@/lib/site/parts.generated"

export function ContactForm({ block, ctx }: { block: ContactFormBlock; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(contactFormDef, block)
  const content = (
    <section className="bg-surface">
      <div className="mx-auto max-w-content">
        <RichText fields={fields} fieldPath="primary.heading" id={`${block.id}-heading`} ctx={ctx}
          className="mt-stack font-public-heading text-title font-medium tracking-tight text-balance text-on-surface" />
        <div className="mt-section w-full max-w-prose-content">
          <Card>
            <CardContent>
              <KitForm fields={fields} ctx={ctx} sentPath="primary.thankYouMessage">
                <div className="mt-6 grid grid-cols-1 gap-6">
                  <div>
                    <label htmlFor={`${block.id}-name`} className="text-sm font-medium">
                      <Text fields={fields} fieldPath="primary.nameLabel" as="span" ctx={ctx} />
                    </label>
                    <Text fields={fields} fieldPath="primary.nameHelp" as="p" ctx={ctx} id={`${block.id}-name-help`}
                      className="text-caption text-on-surface-muted" />
                    <KitInput fields={fields} ctx={ctx} name="name"
                      className="mt-stack w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm" />
                  </div>
                  <div>
                    <label htmlFor={`${block.id}-email`} className="text-sm font-medium">
                      <Text fields={fields} fieldPath="primary.emailLabel" as="span" ctx={ctx} />
                    </label>
                    <Text fields={fields} fieldPath="primary.emailHelp" as="p" ctx={ctx} id={`${block.id}-email-help`}
                      className="text-caption text-on-surface-muted" />
                    <KitInput fields={fields} ctx={ctx} name="email"
                      className="mt-stack w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm" />
                  </div>
                  <div>
                    <label htmlFor={`${block.id}-message`} className="text-sm font-medium">
                      <Text fields={fields} fieldPath="primary.messageLabel" as="span" ctx={ctx} />
                    </label>
                    <Text fields={fields} fieldPath="primary.messageHelp" as="p" ctx={ctx} id={`${block.id}-message-help`}
                      className="text-caption text-on-surface-muted" />
                    <KitInput fields={fields} ctx={ctx} name="message" rows="5"
                      className="mt-stack w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm" />
                  </div>
                </div>
                <Button type="submit"
                  className="mt-stack w-full border-0 whitespace-normal shadow-xs transition-none select-auto focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-0">
                  <Text fields={fields} fieldPath="primary.submitLabel" as="span" ctx={ctx} />
                </Button>
              </KitForm>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  )
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
