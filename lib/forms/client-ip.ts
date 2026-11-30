import { isIP } from "node:net"

type AddressSourceSettings = { vercel?: string; trustedProxyHops?: string }

/** Whether deployment configuration enables a trusted address source. */
export function hasTrustedAddressSource(settings: AddressSourceSettings): boolean {
  if (settings.vercel === "1") return true
  const hops = settings.trustedProxyHops
  return !!hops && /^[1-9]\d*$/.test(hops) && Number.isSafeInteger(Number(hops))
}

/** Resolve only a platform-controlled address or an explicitly trusted chain.
 * Pure: callers supply deployment configuration; no header establishes trust.
 */
export function resolveContactClientIp(
  headers: Pick<Headers, "get">,
  settings: AddressSourceSettings,
): string | null {
  const address = (value: string | null | undefined): string | null => {
    const ip = value?.trim()
    return ip && isIP(ip) !== 0 ? ip : null
  }
  if (settings.vercel === "1") return address(headers.get("x-vercel-forwarded-for"))
  if (!hasTrustedAddressSource(settings)) return null
  const hops = Number(settings.trustedProxyHops)
  const chain = headers.get("x-forwarded-for")?.split(",")
  if (!chain || hops > chain.length) return null
  return address(chain[chain.length - hops])
}
