const CONTACT_IP_PROOF_VERSION = "v1"
const CONTACT_IP_PROOF_TTL_MS = 5 * 60 * 1000
const CONTACT_IP_PROOF_MAX_FUTURE_MS = 10 * 60 * 1000
export const CONTACT_UNVERIFIED_ADDRESS = "unverified"
const SHA256_HEX_RE = /^[a-f0-9]{64}$/

declare const process:
  | { env: Record<string, string | undefined> }
  | undefined

export type ContactIpProof = {
  ipHash: string
  expiresAt: number
  signature: string
}

type ProofOptions = {
  secret?: string
  now?: number
  expiresAt?: number
}

function getContactIpProofSecret(): string | undefined {
  return typeof process !== "undefined"
    ? process.env.CONTACT_IP_PROOF_SECRET
    : undefined
}

function normalizeIpHash(ipHash: string | undefined): string | null {
  const value = ipHash?.trim().toLowerCase()
  return value && (SHA256_HEX_RE.test(value) || value === CONTACT_UNVERIFIED_ADDRESS) ? value : null
}

function proofPayload(ipHash: string, expiresAt: number): string {
  return `${CONTACT_IP_PROOF_VERSION}:${expiresAt}:${ipHash}`
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

function constantTimeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  }
  return diff === 0
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payload)
  )
  return bytesToHex(signature)
}

export async function signContactIpHash(
  ipHash: string,
  options: ProofOptions = {}
): Promise<ContactIpProof | null> {
  const normalized = normalizeIpHash(ipHash)
  const secret = options.secret ?? getContactIpProofSecret()
  if (!normalized || !secret) return null

  const now = options.now ?? Date.now()
  const expiresAt = options.expiresAt ?? now + CONTACT_IP_PROOF_TTL_MS
  return {
    ipHash: normalized,
    expiresAt,
    signature: await hmacSha256Hex(secret, proofPayload(normalized, expiresAt)),
  }
}

export async function verifyContactIpProof(
  proof: {
    ipHash?: string
    expiresAt?: number
    signature?: string
  },
  options: ProofOptions = {}
): Promise<string | null> {
  const normalized = normalizeIpHash(proof.ipHash)
  const secret = options.secret ?? getContactIpProofSecret()
  const expiresAt = proof.expiresAt
  const signature = proof.signature?.trim().toLowerCase()
  if (!normalized || !secret || !expiresAt || !signature) return null
  if (!/^[a-f0-9]{64}$/.test(signature)) return null

  const now = options.now ?? Date.now()
  if (expiresAt < now || expiresAt > now + CONTACT_IP_PROOF_MAX_FUTURE_MS) {
    return null
  }

  const expected = await hmacSha256Hex(secret, proofPayload(normalized, expiresAt))
  return constantTimeEqual(expected, signature) ? normalized : null
}
