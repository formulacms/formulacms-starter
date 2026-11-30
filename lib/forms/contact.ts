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

export const CONTACT_COPY = {
  en: {
    successTitle: "Thanks — we got your message.",
    successDescription: "We'll get back to you shortly at the email you provided.",
    formTitle: "Send us a message",
    formDescription: "Fill out this form and we'll get back to you shortly.",
    nameLabel: "Name", namePlaceholder: "Your name", nameError: "Enter your name.",
    emailLabel: "Email", emailPlaceholder: "you@example.com", emailError: "Enter a valid email address.",
    messageLabel: "Message", messagePlaceholder: "How can we help?",
    messageError: `Enter a message of at least ${CONTACT_LIMITS.messageMin} characters.`,
    formError: "Check your name, email address and message (at least 10 characters).",
    unavailableError: "The form is not available right now.",
    throttledError: "Too many messages. Try again in {minutes} minutes.",
    networkError: "Your message could not be sent. Check your connection and try again.",
    submitLabel: "Send message", submittingLabel: "Sending...",
  },
  fr: {
    successTitle: "Merci, nous avons bien reçu votre message.",
    successDescription: "Nous vous répondrons bientôt à l'adresse e-mail fournie.",
    formTitle: "Envoyez-nous un message",
    formDescription: "Remplissez ce formulaire et nous vous répondrons bientôt.",
    nameLabel: "Nom", namePlaceholder: "Votre nom", nameError: "Saisissez votre nom.",
    emailLabel: "E-mail", emailPlaceholder: "vous@exemple.com", emailError: "Saisissez une adresse e-mail valide.",
    messageLabel: "Message", messagePlaceholder: "Comment pouvons-nous vous aider ?",
    messageError: `Saisissez un message d'au moins ${CONTACT_LIMITS.messageMin} caractères.`,
    formError: "Vérifiez votre nom, votre adresse e-mail et votre message (au moins 10 caractères).",
    unavailableError: "Le formulaire n'est pas disponible pour le moment.",
    throttledError: "Trop de messages. Réessayez dans {minutes} minutes.",
    networkError: "Votre message n'a pas pu être envoyé. Vérifiez votre connexion et réessayez.",
    submitLabel: "Envoyer le message", submittingLabel: "Envoi...",
  },
} satisfies Record<string, Record<string, string>>

export type ContactFormCopy = { [K in keyof typeof CONTACT_COPY.en]: string }
/** The engine's normally visible copy; conditional outcomes remain explicit. */
export const CONTACT_VISIBLE_COPY_KEYS = (Object.keys(CONTACT_COPY.en) as Array<keyof ContactFormCopy>)
  .filter((key) => !key.endsWith("Error") && !key.startsWith("success") && key !== "submittingLabel")
export type ContactRefusal =
  // `fields` names the inputs the server refused; never Zod messages.
  | { kind: "validation"; fields?: ContactFieldKey[] }
  | { kind: "unavailable" | "network" }
  | { kind: "throttled"; retryAfter: number }

export const CONTACT_REFUSAL_COPY = {
  validation: "formError", unavailable: "unavailableError",
  network: "networkError", throttled: "throttledError",
} as const satisfies Record<ContactRefusal["kind"], keyof ContactFormCopy>

export function getContactFormCopy(locale?: string): ContactFormCopy {
  return locale?.toLowerCase().startsWith("fr") ? CONTACT_COPY.fr : CONTACT_COPY.en
}

export function resolveContactFormCopy(primary: Partial<ContactFormCopy>, locale?: string): ContactFormCopy {
  return Object.fromEntries(Object.entries(getContactFormCopy(locale)).map(([key, value]) => {
    const authored = primary[key as keyof ContactFormCopy]
    return [key, typeof authored === "string" && authored.trim() ? authored : value]
  })) as ContactFormCopy
}

export function contactRefusalText(
  refusal: ContactRefusal,
  copy: ContactFormCopy
): string {
  const text = copy[CONTACT_REFUSAL_COPY[refusal.kind]]
  if (refusal.kind !== "throttled") return text
  const minutes = String(Math.max(1, Math.ceil(refusal.retryAfter / 60_000)))
  return text.includes("{minutes}") ? text.replaceAll("{minutes}", minutes) : `${text} (${minutes} min)`
}

export type ContactFieldKey = (typeof CONTACT_FIELDS)[number]["name"]
export type ContactValues = Record<ContactFieldKey, string>

/** Safe localized field text, independent of React and any form library. */
export function contactFieldErrorText(field: ContactFieldKey, copy: ContactFormCopy): string {
  return copy[`${field}Error`]
}

export function contactErrorCountText(count: number, locale?: string): string {
  return locale?.toLowerCase().startsWith("fr")
    ? `${count} ${count === 1 ? "erreur" : "erreurs"}.`
    : `${count} ${count === 1 ? "error" : "errors"}.`
}

export type ContactPayload = z.output<typeof contactPayloadSchema>
export type ContactFormInput = z.input<typeof contactFormSchema>
export type ContactFormData = z.output<typeof contactFormSchema>

export const CONTACT_REQUIREMENTS = { en: { required: "required", message: "at least 10 characters" }, fr: { required: "obligatoire", message: "au moins 10 caractères" } } as const
