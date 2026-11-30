import { v, type Infer } from "convex/values"
import { group, text, richText, list, link } from "./primitives"
import { CONTACT_COPY, type ContactFormCopy } from "../../../lib/forms/contact"

const optionalCopyField = (placeholder: string) => text({ placeholder }).optional()
const copyFields = Object.fromEntries(
  Object.entries(CONTACT_COPY.en).map(([key, value]) => [key, optionalCopyField(value)])
) as { [K in keyof ContactFormCopy]: ReturnType<typeof optionalCopyField> }

const primary = group({
  eyebrow: text({ placeholder: "Contact Us" }).optional(),
  heading: richText({
    contract: "title",
    heading: { role: "blockTitle" },
    placeholder: "Chat with our friendly team",
  }),
  body: richText({
    profile: "inline",
    placeholder:
      "We'd love to hear from you. Fill out the form or reach us directly.",
  }).optional(),
  ...copyFields,
  privacyNote: richText({ profile: "inline", placeholder: "" }).optional(),
})

const items = list(
  group({
    label: richText({
      contract: "title",
      heading: { role: "itemTitle", parent: "primary.heading" },
      placeholder: "Email",
    }),
    description: text({
      placeholder: "Our friendly team is here to help.",
    }).optional(),
    value: text({ placeholder: "hello@example.com", translatable: false }),
    link: link().optional(),
  }),
  { max: 6 }
)

/**
 * Contact Form block descriptor — a section heading with contact detail cards
 * and a static contact form side by side.
 *
 * Rewritten token-bound from the `contact-02` shadcn block (ADR-0016 / ADR-0020).
 *
 * CSS classification drops:
 *   - Detail card icon (MailIcon, MessageCircle, MapPinIcon, PhoneIcon) → NOT
 *     in the curated BLOCK_ICONS set; dropped entirely.
 *   - Icon container (h-12 w-12 rounded-xl bg-foreground/5) → CSS decoration;
 *     dropped with the icon.
 *   - Card border/background styling (bg-muted p-1, *:rounded-lg *:border
 *     *:bg-background) → CSS; renderer binds bg-surface-2, border-border,
 *     rounded-lg, p-gutter (ADR-0020 tokens).
 *   - Form behavior/validation rules → code contract (ADR-0040). Localized
 *     labels, placeholders, and success copy remain editable content fields.
 *   - Layout widths (max-w-3xl, max-w-lg, max-w-(--breakpoint-xl)) → CSS;
 *     renderer binds max-w-content, max-w-prose-content tokens.
 *   - Raw spacing (py-20, gap-16, mt-16, gap-x-8, gap-y-6) → design-system
 *     tokens (py-section, px-gutter, mt-section, mt-stack, gap-gutter).
 *   - Raw type sizes (text-4xl, text-xl, text-lg, text-xl) → type-scale tokens
 *     (text-title, text-heading, text-lead, text-body).
 */
export const contactFormDef = {
  type: "contact-form" as const,
  requiresModule: "form",
  // Form off: the contact cards stay, the form is not rendered.
  renderWithoutModule: true,
  // A block added in the French tab starts with French copy, outcome texts included.
  localizedSample: CONTACT_COPY,
  primary,
  items,
  validator: v.object({
    id: v.string(),
    type: v.literal("contact-form"),
    enabled: v.boolean(),
    primary: primary.validator,
    items: items.validator,
  }),
  aiHint: {
    purpose:
      "A two-column contact section: up to six contact detail cards on the left (email, phone, office, etc.) and a static contact form on the right. Best for a site-wide 'Contact' or 'Get in touch' page section.",
    fields: [
      "Return the fields below, each wrapped in matching fenced tags.",
      '[eyebrow]\nShort uppercase label above the heading (e.g., "Contact Us"). Omit the tag entirely if not needed.\n[/eyebrow]',
      '[heading]\nSection heading — 4–7 words (e.g., "Chat with our friendly team").\n[/heading]',
      "[body]\nOne sentence inviting visitors to reach out. Bold or italic may be used for emphasis. Omit the tag entirely if not needed.\n[/body]",
      '[formTitle]\nShort heading above the form (e.g., "Send us a message").\n[/formTitle]',
      "[formDescription]\nOne sentence explaining what happens after submission.\n[/formDescription]",
      "[successTitle]\nShort confirmation heading shown after a successful submission.\n[/successTitle]",
      "[successDescription]\nOne sentence confirming the expected response.\n[/successDescription]",
      "[nameLabel]\nLabel for the visitor name field.\n[/nameLabel]",
      "[namePlaceholder]\nExample name placeholder.\n[/namePlaceholder]",
      "[emailLabel]\nLabel for the visitor email field.\n[/emailLabel]",
      "[emailPlaceholder]\nExample email placeholder.\n[/emailPlaceholder]",
      "[messageLabel]\nLabel for the message field.\n[/messageLabel]",
      "[messagePlaceholder]\nShort prompt for the visitor's message.\n[/messagePlaceholder]",
      "[submitLabel]\nShort submit-button label.\n[/submitLabel]",
      "[submittingLabel]\nButton label shown while the message is being sent.\n[/submittingLabel]",
      "[nameError]\nOne short sentence shown when the visitor leaves the name field empty.\n[/nameError]",
      "[emailError]\nOne short sentence shown when the email address is not valid.\n[/emailError]",
      "[messageError]\nOne short sentence shown when the visitor's message is too short.\n[/messageError]",
      "[formError]\nOne short sentence shown above the button when the form could not be sent.\n[/formError]",
      "[items]\nProvide 2–4 contact detail cards in this format:\n- label: Email | description: Our friendly team is here to help | value: hello@example.com | link: mailto:hello@example.com\n- label: Phone | description: Mon–Fri, 9am to 5pm | value: +1 (555) 000-0000 | link: tel:+15550000000\n- label: Office | description: Come visit us | value: 42 Example Street, Suite 1\n[/items]",
    ].join("\n\n"),
  },
}

export const contactFormBlock = contactFormDef.validator
export type ContactFormBlock = Infer<typeof contactFormBlock>
