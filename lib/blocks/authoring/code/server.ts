import "server-only"

import {
  localePublicationBytes, MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES, type LocalePublicationCandidatePayload,
} from "@/convex/lib/publishing/localeCandidate"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
import { parseBlockSpecJson } from "../persist"
import { checkBlockName, emitBlockForCreate, pasteRefusals, refusedBlock } from "./emit"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import { pasteRefusal } from "./paste-refusal"
import { insideBody } from "./take-out"
import type { BlockTree } from "./tree"

type Look = "as-pasted" | "site-styles"

// One message per kind of left-out part, shown above the line warnings.
const summaryOf = {
  "form-left-out": { key: "code.summaryForm",
    message: "The form in this section was left out. Blocks made from code cannot contain forms." },
  "hidden-part": { key: "code.summaryHidden",
    message: "A hidden part of this section (a menu, dialog or closed panel) was left out." },
  "card-link": { key: "code.summaryCard", message: "A card that was one big link is now a plain card." },
  "list-icons-left-out": { key: "code.summaryListIcons", message: "Copying icons in list items is not supported yet." },
} as const
type SummaryCode = keyof typeof summaryOf
const isSummary = (code: string): code is SummaryCode => code in summaryOf
// These only explain a refusal, which the alert already states.
const refusalOnly = new Set(["form-loose", "form-mostly"])
// Causes that change nothing the visitor sees or the editor can edit (reasons where emit.ts
// and drawing.ts give these codes). Kept in the emitter's data, never shown.
const silent = new Set(["slot-attribute", "inert-attribute"])

function parseSection(code: string, language: "html" | "tsx"): BlockTree {
  // No ceiling of our own: only a paste the server could not receive is refused.
  if (exceedsServerActionBody([code])) return {
    roots: [], stylesheets: [],
    warnings: [{ code: "paste-over-budget", range: { start: 0, end: code.length } }],
  }
  return language === "html" ? parseBlockHtml(insideBody(code)) : parseBlockTsx(code)
}

export const tooLargeToPublish = "This section has too much text for one page: a page that contains it could never be published. Paste a smaller section."

/**
 * The sample is copied into a page as stored (settled rich text, with a block id), so
 * measure it inside the smallest page it can be published in: a routable Home page
 * with a one-character heading (the publication checklist refuses a blank one), a
 * one-character address (a saved draft needs one), one language and no shared values.
 * This is a minimum-envelope admission check; actual size depends on the destination page.
 * A page write gives every list row an id (richtext/write.ts), so measure a copy with one
 * per row; the sample itself stays without ids.
 */
export function sampleFitsPublication(spec: Awaited<ReturnType<typeof emitBlockForCreate>>["spec"]) {
  const { preview } = parseBlockSpecJson(JSON.stringify(spec))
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

const refusedPreview = ({ spec, warnings, reason }: ReturnType<typeof refusedBlock>) => ({
  spec, rendererBody: "", styleSource: "", fields: [], replacements: [],
  summaries: [] as (typeof summaryOf)[SummaryCode][],
  warnings: warnings.map(warning => ({ ...warning, message: reason, line: 1, messageKey: undefined })),
  creatable: false, reason, reasonInfo: warnings[0].reasonInfo,
})

/** Server action input is always the original paste, never a client renderer or stylesheet. */
export async function previewFromCode(code: string, language: "html" | "tsx", name: string, look: Look) {
  const identity = checkBlockName(name)
  if ("reason" in identity) return refusedPreview(identity)
  const tree = parseSection(code, language)
  const refusal = language === "html" && await pasteRefusal(code, tree)
  if (refusal) return refusedPreview(refusedBlock("cannot-adapt", pasteRefusals[refusal], { key: refusal }))
  const result = await emitBlockForCreate(tree, identity)
  const { spec, rendererBody, replacements } = result
  let { creatable, reason } = result
  // Never shortened: a block whose sample alone is over the publication ceiling is refused.
  if (creatable && !sampleFitsPublication(spec)) {
    creatable = false
    reason = tooLargeToPublish
    result.warnings.unshift({ code: "cannot-adapt", range: { start: 0, end: 0 }, message: reason,
      reasonInfo: { key: "code.tooLargeToPublish" } })
  }
  const samples = spec.preview?.primary as Record<string, unknown>
  const displaySamples = "displaySamples" in result ? result.displaySamples : undefined
  // A list shows its row count and the first row's plain samples: text, or a picture's
  // alt. A stored rich-text document is never shown.
  const plain = (value: unknown) => typeof value === "string" ? (/^\{"type":"doc"/.test(value) ? undefined : value)
    : value !== null && typeof value === "object" && typeof (value as { alt?: unknown }).alt === "string"
      ? (value as { alt: string }).alt : undefined
  const fields = Object.entries(spec.primary.fields).flatMap(([key, field]) => {
    const path = `primary.${key}`
    if (field.kind !== "list" || field.item.kind !== "group")
      return [{ path, kind: field.kind, sample: displaySamples?.[path] ?? samples[key] as unknown }]
    const rows = Array.isArray(samples[key]) ? samples[key] as Record<string, unknown>[] : []
    return [{ path, kind: field.kind, sample: undefined as unknown, count: rows.length },
      ...Object.entries(field.item.fields).map(([name, child]) => ({ path: `${path}[0].${name}`, kind: child.kind,
        sample: plain(displaySamples?.[`${path}[0].${name}`] ?? rows[0]?.[name]) as unknown, depth: 1 }))]
  })

  const lines = [0]
  for (const match of code.matchAll(/\r\n?|\n/g))
    lines.push(match.index + match[0].length)
  let line = 1
  const sorted = result.warnings.sort((a, b) => a.range.start - b.range.start)
  const refusedForForm = result.warnings.some(({ code }) => refusalOnly.has(code))
  const summaries = [...new Set(sorted.map(({ code }) => code).filter(isSummary))]
    .filter(code => !(refusedForForm && code === "form-left-out")).map(code => summaryOf[code])
  // A card link is also reported as an element that was not copied at the same place.
  const cards = new Set(sorted.filter(({ code }) => code === "card-link").map(({ range }) => `${range.start}:${range.end}`))
  const warnings = sorted.filter(({ code, range }) => !isSummary(code) && !refusalOnly.has(code) && !silent.has(code) &&
    !(code === "unsupported-element" && cards.has(`${range.start}:${range.end}`))).map(warning => {
    const start = warning.range.start
    while (line < lines.length && lines[line]! <= start) line++
    const image = warning.code === "removed-attribute" && /^src\s*=/i.test(code.slice(start, start + 32))
    const message = warning.message ?? (image
      ? "The image address was not copied. Choose an image on the page."
      : "This part of the section could not be copied.")
    const messageKey = warning.message !== undefined ? undefined
      : warning.code === "dynamic-class" ? "code.dynamicClass" as const
      : image ? "code.imageAddressNotCopied" as const
      : "code.partNotCopied" as const
    return { ...warning, message, line, messageKey }
  })
  const styleSource = look === "site-styles" ? result.siteStyles : result.asPasted
  // All Create refusals share the root range, so the first still supplies the alert.
  const reasonInfo = warnings.find(warning => warning.reasonInfo)?.reasonInfo
  return { spec, rendererBody, styleSource, fields, replacements, summaries, warnings, creatable, reason, reasonInfo }
}

/** Call again at Create, after authorization. Only this server result goes to persistence. */
export async function generateFromCode(...input: Parameters<typeof previewFromCode>) {
  const { spec, rendererBody, styleSource, creatable, reason } = await previewFromCode(...input)
  if (!creatable) throw new Error(reason)
  // Create consumes settled rich text, while the preview exposes plain samples.
  return { spec: parseBlockSpecJson(JSON.stringify(spec)), rendererBody, styleSource }
}
