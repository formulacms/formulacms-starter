import * as z from "zod"
import { v } from "convex/values"

/**
 * Field constraints for the contact form. Exported so the renderer's HTML
 * attributes and default error copy stay bound to the same numbers the Zod
 * schema enforces — a hardcoded `maxLength={120}` in JSX is a drift vector.
 */
export const CONTACT_LIMITS = {
  nameMin: 1,
  nameMax: 120,
  emailMax: 254,
  messageMin: 10,
  messageMax: 5_000,
  honeypotMax: 500,
} as const

/** Frozen storage arm: required strings since the first version. Submit rules
 * belong below, never in this validator. New stored fields need an optional arm.
 */
export const contactStorageValidator = v.object({
  name: v.string(),
  email: v.string(),
  message: v.string(),
})

/** Submit validation and normalization, independent of the persisted shape. */
export const contactPayloadSchema = z.object({
  name: z.string().trim().min(CONTACT_LIMITS.nameMin).max(CONTACT_LIMITS.nameMax),
  email: z.string().trim().max(CONTACT_LIMITS.emailMax).pipe(z.email()),
  message: z
    .string()
    .trim()
    .min(CONTACT_LIMITS.messageMin)
    .max(CONTACT_LIMITS.messageMax),
})

/**
 * The authored structure of the contact form.
 *
 * The Server Action and the public Convex mutation consume this exact
 * schema. Request metadata and the signed IP proof are transport concerns,
 * so they deliberately live outside the form contract. `x_f7k2` is the
 * honeypot: submitted, never persisted.
 */
export const contactFormSchema = contactPayloadSchema.extend({
  x_f7k2: z.string().max(CONTACT_LIMITS.honeypotMax).optional(),
})

/** Extend this union when a new engine-owned form is installed. */
export const contactFormIdSchema = z.union([z.literal("contact")])

/** Each name is an explicit stored key, independent of its localized label. */
export const CONTACT_FIELDS = [
  { name: "name", type: "text", autoComplete: "name", minLength: CONTACT_LIMITS.nameMin, maxLength: CONTACT_LIMITS.nameMax },
  { name: "email", type: "email", autoComplete: "email", maxLength: CONTACT_LIMITS.emailMax },
  { name: "message", type: "textarea", minLength: CONTACT_LIMITS.messageMin, maxLength: CONTACT_LIMITS.messageMax },
] as const

/** Editable contact copy, shared by new-block samples and visitor fallbacks. */
export const CONTACT_EDITABLE_DEFAULTS = {
  en: { submitLabel: "Send message", thankYouMessage: "Thank you for your message. We’ll get back to you soon." },
  fr: { submitLabel: "Envoyer le message", thankYouMessage: "Merci pour votre message. Nous vous répondrons bientôt." },
  es: { submitLabel: "Enviar mensaje", thankYouMessage: "Gracias por tu mensaje. Te responderemos pronto." },
  it: { submitLabel: "Invia messaggio", thankYouMessage: "Grazie per il tuo messaggio. Ti risponderemo presto." },
  pt: { submitLabel: "Enviar mensagem", thankYouMessage: "Obrigado pela sua mensagem. Responderemos em breve." },
  nl: { submitLabel: "Bericht verzenden", thankYouMessage: "Bedankt voor je bericht. We nemen binnenkort contact met je op." },
  sv: { submitLabel: "Skicka meddelande", thankYouMessage: "Tack för ditt meddelande. Vi återkommer snart." },
  pl: { submitLabel: "Wyślij wiadomość", thankYouMessage: "Dziękujemy za wiadomość. Wkrótce odpowiemy." },
  ru: { submitLabel: "Отправить сообщение", thankYouMessage: "Спасибо за ваше сообщение. Мы скоро вам ответим." },
  tr: { submitLabel: "Mesaj gönder", thankYouMessage: "Mesajınız için teşekkür ederiz. En kısa sürede size dönüş yapacağız." },
  hi: { submitLabel: "संदेश भेजें", thankYouMessage: "आपके संदेश के लिए धन्यवाद। हम जल्द ही आपसे संपर्क करेंगे।" },
  zh: { submitLabel: "发送消息", thankYouMessage: "感谢您的留言。我们会尽快回复您。" },
  ja: { submitLabel: "メッセージを送信", thankYouMessage: "お問い合わせありがとうございます。近日中にご返信いたします。" },
  ko: { submitLabel: "메시지 보내기", thankYouMessage: "메시지를 보내 주셔서 감사합니다. 곧 답변드리겠습니다." },
} satisfies Record<string, { submitLabel: string; thankYouMessage: string }>

export type ContactFormCopy = {
  formTitle: string; nameLabel: string; namePlaceholder: string; nameError: string
  emailLabel: string; emailPlaceholder: string; emailError: string
  messageLabel: string; messagePlaceholder: string; messageError: string
  formError: string; unavailableError: string; networkError: string
  throttledError: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }
  submittingLabel: string; required: string; messageRequirement: string
  errorCount: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }
  submitLabel: string
}

export type ContactRefusal =
  // `fields` names the inputs the server refused; never Zod messages.
  | { kind: "validation"; fields?: ContactFieldKey[] }
  | { kind: "unavailable" | "network" }
  | { kind: "throttled"; retryAfter: number }

export const CONTACT_REFUSAL_COPY = {
  validation: "formError", unavailable: "unavailableError",
  network: "networkError", throttled: "throttledError",
} as const satisfies Record<ContactRefusal["kind"], keyof ContactFormCopy>

export function contactRefusalText(
  refusal: ContactRefusal,
  locale: string | undefined,
  copy: ContactFormCopy
): string {
  if (refusal.kind !== "throttled") return copy[CONTACT_REFUSAL_COPY[refusal.kind]]
  const minutes = Math.max(1, Math.ceil(refusal.retryAfter / 60_000))
  const rule = pluralRule(locale, minutes)
  const text = copy.throttledError[rule] ?? copy.throttledError.other
  return text.includes("{minutes}") ? text.replaceAll("{minutes}", String(minutes)) : `${text} (${minutes} min)`
}

export type ContactFieldKey = (typeof CONTACT_FIELDS)[number]["name"]
export type ContactValues = Record<ContactFieldKey, string>

/** Safe localized field text, independent of React and any form library. */
export function contactFieldErrorText(field: ContactFieldKey, copy: ContactFormCopy): string {
  return copy[`${field}Error`]
}

/**
 * Plural category for a fixed text. Every catalogue carries one, other, few
 * and many, so an unknown or malformed locale falls back to English rules.
 * No import: plain-Node definition checks load this file in a copied app.
 */
function pluralRule(locale: string | undefined, count: number): Intl.LDMLPluralRule {
  try {
    return new Intl.PluralRules(locale?.trim() || "en").select(count)
  } catch {
    return new Intl.PluralRules("en").select(count)
  }
}

export function contactErrorCountText(count: number, locale: string | undefined, copy: ContactFormCopy): string {
  const rule = pluralRule(locale, count)
  return (copy.errorCount[rule] ?? copy.errorCount.other).replaceAll("{count}", String(count))
}

export type ContactPayload = z.output<typeof contactPayloadSchema>
export type ContactFormInput = z.input<typeof contactFormSchema>
export type ContactFormData = z.output<typeof contactFormSchema>
