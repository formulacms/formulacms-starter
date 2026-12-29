"use server"

// Server Action wrapper around the public `submitContact` mutation. Lives
// here (under the public locale route group) so the form renderer can import
// it without leaking server-only modules into the client bundle.
//
// Raw IPs are resolved only from trusted deployment headers and hashed before
// crossing the Convex boundary; absent trust signs a shared 20-per-hour budget.

import { getPublicMessages } from "@/lib/i18n/public-messages"
import { headers } from "next/headers"
import crypto from "node:crypto"
import { resolveContactClientIp } from "@/lib/forms/client-ip"
import { fetchMutation } from "convex/nextjs"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import { CONTACT_UNVERIFIED_ADDRESS, signContactIpHash } from "@/convex/lib/contactIpProof"
import { CONTACT_FIELDS, contactFormSchema, contactFormIdSchema, contactRefusalText, type ContactRefusal, type ContactValues } from "@/lib/forms/contact"

function hashIp(ip: string): string {
  return crypto
    .createHash("sha256")
    .update(ip.trim().toLowerCase())
    .digest("hex")
}

function sameOriginRequest(h: Headers): boolean {
  const origin = h.get("origin")
  if (!origin) return true

  const host = h.get("x-forwarded-host") ?? h.get("host")
  if (!host) return false

  const protocol =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https")

  try {
    return new URL(origin).origin === new URL(`${protocol}://${host}`).origin
  } catch {
    return false
  }
}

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
    const h = await headers()
    if (!sameOriginRequest(h)) {
      return refuse({ kind: "unavailable" })
    }

    const ip = resolveContactClientIp(h, {
      vercel: process.env.VERCEL,
      trustedProxyHops: process.env.FORMULACMS_TRUSTED_PROXY_HOPS,
    })
    const ipHash = ip === null ? CONTACT_UNVERIFIED_ADDRESS : hashIp(ip)
    const ipProof = await signContactIpHash(ipHash)
    if (!ipProof) return refuse({ kind: "unavailable" })
    const userAgent = h.get("user-agent")?.slice(0, 500) ?? undefined

    const sourcePathRaw = String(formData.get("sourcePath") ?? "").trim()
    const sourceLocaleRaw = String(formData.get("sourceLocale") ?? "").trim()

    const result = await fetchMutation(api.cms.formSubmissions.submitContact, {
      form: form.data,
      ...payload.data,
      sourcePath: sourcePathRaw.length > 0 ? sourcePathRaw : undefined,
      sourceLocale: sourceLocaleRaw.length > 0 ? sourceLocaleRaw : undefined,
      ipHash,
      ipHashExpiresAt: ipProof?.expiresAt,
      ipHashSignature: ipProof?.signature,
      userAgent,
    })

    if (result.ok) {
      return { status: "success" }
    }
    return result.kind === "throttled"
      ? refuse({ kind: "throttled", retryAfter: result.retryAfter ?? 0 })
      : refuse({ kind: "unavailable" })
  } catch (error) {
    // Never echo Convex/Zod error envelopes: they can contain submitted PII.
    // SITE_PAUSED: a restore of the site has closed the form.
    return refuse({ kind: error instanceof ConvexError && error.data?.code === "SITE_PAUSED" ? "unavailable" : "network" })
  }
}
