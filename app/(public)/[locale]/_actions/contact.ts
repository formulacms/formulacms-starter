"use server"

// Server Action wrapper around the public `submitContact` mutation. Lives
// here (under the public locale route group) so the form renderer can import
// it without leaking server-only modules into the client bundle.

import { getPublicMessages } from "@/lib/i18n/public-messages"
import { fetchMutation } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { failedCallKind, visitorProof } from "@/lib/forms/visitor-proof"
import { CONTACT_FIELDS, contactFormSchema, contactFormIdSchema, contactRefusalText, type ContactRefusal, type ContactValues } from "@/lib/forms/contact"

export type ContactFormState =
  | { status: "idle" }
  | { status: "success" }
  | ({ status: "error"; message: string; values: ContactValues } & ContactRefusal)

// react-doctor-disable-next-line react-doctor/server-auth-actions -- Anonymous public form by design; Form module state, server proof and rate limits authorize inside Convex (https://nextjs.org/docs/app/guides/server-actions#security).
export async function submitContactAction(
  _prev: ContactFormState,
  formData: FormData
): Promise<ContactFormState> {
  const localeEntry = formData.get("sourceLocale")
  const locale = typeof localeEntry === "string" ? localeEntry : ""
  const values = Object.fromEntries(CONTACT_FIELDS.map(({ name }) => {
    const entry = formData.get(name)
    return [name, typeof entry === "string" ? entry : ""]
  })) as ContactValues
  const refuse = (refusal: ContactRefusal): ContactFormState => ({
    status: "error", ...refusal, values, message: contactRefusalText(refusal, locale, { ...getPublicMessages(locale).contactForm, submitLabel: "" }),
  })
  const form = contactFormIdSchema.safeParse(formData.get("form"))
  const payload = contactFormSchema.safeParse({
    ...values,
    x_f7k2: String(formData.get("x_f7k2") ?? ""),
  })
  if (!form.success || !payload.success) {
    // Names only, in form order: the visible text stays the owner's copy, and
    // the honeypot and form id are never listed.
    const refused = payload.success ? [] : payload.error.issues.map((issue) => issue.path[0])
    return refuse({ kind: "validation", fields: CONTACT_FIELDS.map(({ name }) => name).filter((name) => refused.includes(name)) })
  }
  try {
    const visitor = await visitorProof()
    if (!visitor) return refuse({ kind: "unavailable" })

    const sourcePathRaw = String(formData.get("sourcePath") ?? "").trim()
    const sourceLocaleRaw = String(formData.get("sourceLocale") ?? "").trim()

    const result = await fetchMutation(api.cms.formSubmissions.submitContact, {
      form: form.data,
      ...payload.data,
      sourcePath: sourcePathRaw.length > 0 ? sourcePathRaw : undefined,
      sourceLocale: sourceLocaleRaw.length > 0 ? sourceLocaleRaw : undefined,
      ...visitor,
    })

    if (result.ok) {
      return { status: "success" }
    }
    return result.kind === "throttled"
      ? refuse({ kind: "throttled", retryAfter: result.retryAfter ?? 0 })
      : refuse({ kind: "unavailable" })
  } catch (error) {
    // Never echo Convex/Zod error envelopes: they can contain submitted PII.
    return refuse({ kind: failedCallKind(error) })
  }
}
