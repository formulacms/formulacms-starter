import { visitProseMirrorNodes } from "@/lib/blocks/links"
import type { Primitive } from "../blocks/primitives"

const EXAMPLE_DOMAINS = ["example.com", "example.net", "example.org"]
/** The link types whose stored `url` is the rendered destination. */
const URL_LINK_TYPES = new Set(["external", "media"])

/** The host of an http(s) url on a reserved example domain (RFC 2606 §3),
 * itself or a subdomain; never a substring match (`notexample.com`). */
function exampleLinkHost(url: unknown): string | undefined {
  if (typeof url !== "string") return
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
  return EXAMPLE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
    ? host
    : undefined
}

/** The destination of each link mark of a rich-text document. */
export function richTextLinks(value: unknown): Array<{ href?: unknown; pageId?: unknown }> {
  let document = value
  if (typeof value === "string") {
    try {
      document = JSON.parse(value)
    } catch {
      return []
    }
  }
  const links: Array<{ href?: unknown; pageId?: unknown }> = []
  visitProseMirrorNodes(document, (node) => {
    if (!Array.isArray(node.marks)) return
    for (const mark of node.marks as Array<{ type?: unknown; attrs?: { href?: unknown; pageId?: unknown } }>) {
      if (mark?.type === "link") links.push(mark.attrs ?? {})
    }
  })
  return links
}

/**
 * The sample address that a link or a text still has: for the check of a page on
 * the server and for the question before Save of a menu.
 * External and Media links both render their `url` (lib/blocks/links.ts); a Media
 * link keeps the External address when the owner switches type.
 */
export function sampleLinkHost(def: Primitive, value: unknown): string | undefined {
  if (def.kind === "richText") return richTextLinks(value).map((link) => exampleLinkHost(link.href)).find(Boolean)
  if (def.kind !== "link" || !value || typeof value !== "object") return
  const { type, url } = value as { type?: string; url?: unknown }
  return URL_LINK_TYPES.has(type ?? "") ? exampleLinkHost(url) : undefined
}
