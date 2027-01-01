import crypto from "node:crypto"
import { headers } from "next/headers"
import { ConvexError } from "convex/values"
import { resolveContactClientIp } from "@/lib/forms/client-ip"
import { CONTACT_UNVERIFIED_ADDRESS, signContactIpHash } from "@/convex/lib/contactIpProof"

// What both form actions tell Convex about the visitor. Raw IPs are resolved only from trusted deployment headers and
// hashed before crossing the Convex boundary; absent trust signs a shared 20-per-hour budget.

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

/** `null`: the call does not come from this site, or the site has no secret to sign with. */
export async function visitorProof() {
  const h = await headers()
  if (!sameOriginRequest(h)) return null
  const ip = resolveContactClientIp(h, {
    vercel: process.env.VERCEL,
    trustedProxyHops: process.env.FORMULACMS_TRUSTED_PROXY_HOPS,
  })
  const ipHash = ip === null ? CONTACT_UNVERIFIED_ADDRESS : hashIp(ip)
  const proof = await signContactIpHash(ipHash)
  return proof && {
    ipHash,
    ipHashExpiresAt: proof.expiresAt,
    ipHashSignature: proof.signature,
    userAgent: h.get("user-agent")?.slice(0, 500) ?? undefined,
  }
}

/** SITE_PAUSED: a restore of the site has closed the forms. */
export const failedCallKind = (error: unknown) =>
  error instanceof ConvexError && error.data?.code === "SITE_PAUSED" ? "unavailable" as const : "network" as const
