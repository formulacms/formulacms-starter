import {
  localePublicationBytes, MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES, type LocalePublicationCandidatePayload,
} from "@/convex/lib/publishing/localeCandidate"
import { pastedIconFile } from "@/convex/lib/blocks/pastedIcon"
import { parseBlockSpecJson } from "../persist"
import type { BlockSpec } from "../scaffold"

export const tooLargeToPublish = "This section has too much text for one page: a page that contains it could never be published. Paste a smaller section."

/**
 * The sample is copied into a page as stored (settled rich text, with a block id), so
 * measure it inside the smallest page it can be published in: a routable Home page
 * with a one-character heading (the publication checklist refuses a blank one), a
 * one-character address (a saved draft needs one), one language and no shared values.
 * This is a minimum-envelope admission check; actual size depends on the destination page.
 * A page write gives every list row an id (richtext/write.ts), so measure a copy with one
 * per row; the sample itself stays without ids. The drawing of a pasted icon never comes into
 * a page: there it is a file in Media, so its field has an address.
 */
export function sampleFitsPublication(spec: BlockSpec) {
  const { preview } = JSON.parse(JSON.stringify(parseBlockSpecJson(JSON.stringify(spec))), (_, value) =>
    pastedIconFile(value) === undefined ? value : { ...value, storageId: "k".repeat(32), url: "u".repeat(100) }) as BlockSpec
  // Same lengths as a Convex page id and crypto.randomUUID().
  const uuid = "00000000-0000-4000-8000-000000000000"
  const stored = preview?.primary
  const primary = stored !== null && typeof stored === "object" ? { ...stored as Record<string, unknown> } : stored
  if (primary !== null && typeof primary === "object") for (const [key, field] of Object.entries(spec.primary.fields)) {
    const rows = (primary as Record<string, unknown>)[key]
    if (field.kind === "list" && Array.isArray(rows)) (primary as Record<string, unknown>)[key] = rows.map(row =>
      row !== null && typeof row === "object" && !Array.isArray(row) ? { ...row, itemId: uuid } : row)
  }
  const block = { id: uuid, type: spec.type, enabled: true, primary, items: preview?.items }
  const payload: LocalePublicationCandidatePayload = {
    page: { id: "k".repeat(32), pageType: "page" },
    locale: "en",
    localized: { slug: "h", content: { title: "H", blocks: [block] } },
    shared: { system: {}, descriptor: {} },
    route: { kind: "routable", canonicalPath: "/", ancestry: [] },
  }
  return localePublicationBytes(payload) <= MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES
}
