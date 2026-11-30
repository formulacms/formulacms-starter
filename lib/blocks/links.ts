import {
  hasUnsafeUrlCharacters,
  safeMailtoHref,
  safeTelHref,
} from "@/convex/lib/linkSchemes"
export { safeMailtoHref, safeTelHref } from "@/convex/lib/linkSchemes"
import type { ReactNode } from "react"
import type { RichTextProfile } from "@/convex/lib/richtext/profiles"
import type { Block, CMSLinkField } from "@/convex/lib/blocks"
import type { Id } from "@/convex/_generated/dataModel"
import type { RelationCard } from "@/convex/lib/blocks/resolve"
import type { BlockPresentationCatalog } from "@/convex/lib/blocks/presentationResolution"
import type { BlockFieldOutline } from "./page-outline"
import type { FieldContract } from "@/convex/lib/richtext/contracts"

/** Context needed to resolve links and render blocks on the public site. */
export type BlockRenderContext = {
  /** Per-occurrence display outline, supplied by BlockList. */
  outline?: BlockFieldOutline
  /** Per-occurrence accessible-name override, supplied by BlockList only on collision. */
  regionLabel?: string
  /** Content locale used by link and relation resolution. */
  locale: string
  /** Requested public locale for fixed copy; legacy callers use `locale`. */
  presentationLocale?: string
  defaultLocale: string
  /** Present for public renders; previews/simulator use the legacy v0 envelope. */
  languageVersion?: number
  /** Installed source catalog; required when an occurrence records a choice. */
  presentationCatalog?: BlockPresentationCatalog
  /**
   * Map of page id -> full, locale-prefixed public path, pre-built for internal
   * links (e.g. "/fr/mes-produits/produit-1"). Already canonical, so hrefs need
   * no further prefixing and don't trigger a 308 redirect.
   */
  pagePaths: Record<string, string>
  /** Public rendering suppresses unresolved internal links; admin previews do not. */
  publicLinksOnly?: boolean
  /** Effective module visibility from the server or committed admin snapshot. */
  moduleAvailability?: Readonly<Record<string, boolean>>
  /** Private draft render: form interactions must never dispatch submissions. */
  isPreview?: boolean
  /**
   * Stable locale-prefixed form address ("/en/contact" or "/fr/contact"),
   * independent of the default language. Forms use it for their permalink and
   * sourcePath. Set by the public route only; admin previews omit it.
   */
  publicPath?: string
  /**
   * Map of related page id -> depth-1 card projection. `null` means the stored
   * relation is dangling or points at content hidden for this render mode.
   */
  relationCards?: Record<string, RelationCard | null>
  /** Admin-only occurrence interception; public BlockList wrappers stay canonical. */
  previewBlock?: (
    block: Block,
    render: (context: BlockRenderContext) => ReactNode
  ) => ReactNode
  /** Admin-only renderer interception; absent on public renders. */
  previewRichText?: (field: {
    fieldPath: string
    value: string
    profile: RichTextProfile
    contract?: FieldContract
    headingFloor?: number
    className: string
    rendered: ReactNode
  }) => ReactNode
  /** Admin-only interception for exact, descriptor-bound non-rich-text fields. */
  previewField?: (field: {
    fieldPath: string
    kind: string
    rendered: ReactNode
  }) => ReactNode
  /** Marks an occurrence whose renderer is bound to descriptor field paths. */
  previewKitBlock?: (rendered: ReactNode) => ReactNode
}

const URL_SCHEME = /^([a-z][a-z\d+.-]*):/i
// Reserved origin used only to classify app-relative media references.
const MEDIA_RELATIVE_BASE = new URL("https://formulacms.invalid/")

function safeHttpHref(value: string): string | undefined {
  try {
    const parsed = new URL(value)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? value
      : undefined
  } catch {
    return undefined
  }
}

function safeExternalHref(value: string): string | undefined {
  if (hasUnsafeUrlCharacters(value)) return undefined
  const scheme = URL_SCHEME.exec(value)?.[1]?.toLowerCase()
  switch (scheme) {
    case "http":
    case "https":
      return safeHttpHref(value)
    case "mailto":
      return safeMailtoHref(value)
    case "tel":
      return safeTelHref(value)
    default:
      return undefined
  }
}

function safeMediaHref(value: string): string | undefined {
  // A protocol-relative URL names another host, so it is not app-relative.
  if (hasUnsafeUrlCharacters(value) || value.startsWith("//")) return undefined
  const scheme = URL_SCHEME.exec(value)?.[1]?.toLowerCase()
  if (scheme) {
    return scheme === "http" || scheme === "https"
      ? safeHttpHref(value)
      : undefined
  }
  try {
    const parsed = new URL(value, MEDIA_RELATIVE_BASE)
    return parsed.origin === MEDIA_RELATIVE_BASE.origin ? value : undefined
  } catch {
    return undefined
  }
}

function safeInternalHref(value: string | undefined): string | undefined {
  if (
    !value ||
    hasUnsafeUrlCharacters(value) ||
    !value.startsWith("/") ||
    value.startsWith("//")
  ) {
    return undefined
  }
  return value
}

/** Resolve a CMS link field to an href, or undefined when it points nowhere. */
export function linkToHref(
  link: CMSLinkField | undefined,
  ctx: BlockRenderContext
): string | undefined {
  if (!link) return undefined
  switch (link.type) {
    case "external":
      return link.url ? safeExternalHref(link.url) : undefined
    case "anchor": {
      if (!link.anchor || hasUnsafeUrlCharacters(link.anchor)) return undefined
      const anchor = link.anchor.replace(/^#/, "")
      return anchor ? `#${anchor}` : undefined
    }
    case "media":
      return link.url ? safeMediaHref(link.url) : undefined
    case "internal": {
      if (!link.pageId) return undefined
      return safeInternalHref(ctx.pagePaths[link.pageId])
    }
    case "none":
    default:
      return undefined
  }
}

/**
 * Compose the `rel` attribute from link flags. `openInNewTab` implies
 * `noopener noreferrer` (security); the SEO/trust flags are additive.
 * Returns undefined when no rel is needed so callers can spread conditionally.
 */
export function composeRel(opts: {
  openInNewTab?: boolean
  noFollow?: boolean
  sponsored?: boolean
  ugc?: boolean
}): string | undefined {
  const parts: string[] = []
  if (opts.openInNewTab) parts.push("noopener", "noreferrer")
  if (opts.noFollow) parts.push("nofollow")
  if (opts.sponsored) parts.push("sponsored")
  if (opts.ugc) parts.push("ugc")
  return parts.length ? parts.join(" ") : undefined
}

/**
 * Gather every internal-link target id across a set of blocks, de-duplicated.
 * Walks both structured link fields (button items) and rich-text values
 * (link marks with a `pageId` attr embedded in PM-JSON), so the public renderer
 * can batch-fetch every page slug it needs in one query.
 */
export function collectPageIds(blocks: Block[]): Id<"pages">[] {
  const ids = new Set<string>()
  for (const block of blocks) collectFromValue(block, ids)
  return [...ids] as Id<"pages">[]
}

function collectFromValue(value: unknown, out: Set<string>): void {
  if (value == null) return
  if (typeof value === "string") {
    collectRichTextPageIds(value, out)
    return
  }
  if (Array.isArray(value)) {
    for (const v of value) collectFromValue(v, out)
    return
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>
    // Structured link field on a button or similar item.
    if (
      obj.type === "internal" &&
      typeof obj.pageId === "string" &&
      obj.pageId.length > 0
    ) {
      out.add(obj.pageId)
    }
    for (const v of Object.values(obj)) collectFromValue(v, out)
  }
}

/** Collect page IDs only from link marks in a declared rich-text document. */
export function collectRichTextPageIds(value: unknown, out: Set<string>): void {
  let document = value
  if (typeof value === "string") {
    try {
      document = JSON.parse(value)
    } catch {
      return
    }
  }
  if (document && typeof document === "object" &&
      (document as { type?: unknown }).type === "doc") {
    visitProseMirrorNodes(document, (node) => {
      if (!Array.isArray(node.marks)) return
      for (const mark of node.marks) {
        if (!mark || typeof mark !== "object") continue
        const { type, attrs } = mark as { type?: unknown; attrs?: Record<string, unknown> }
        if (type === "link" && typeof attrs?.pageId === "string" && attrs.pageId.length > 0) {
          out.add(attrs.pageId)
        }
      }
    })
  }
}

export function visitProseMirrorNodes(
  node: unknown, visit: (node: Record<string, unknown>) => void
): void {
  if (!node || typeof node !== "object") return
  const record = node as Record<string, unknown>
  visit(record)
  if (Array.isArray(record.content)) {
    for (const child of record.content) visitProseMirrorNodes(child, visit)
  }
}
