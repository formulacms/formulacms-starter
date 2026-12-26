"use client"

import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { readPageHeading } from "@/convex/lib/contentTypes/pageHeading"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { marked } from "marked"
import { generateRichTextDocument } from "@/lib/rich-text/legacy-html"

export type MarkdownImportResult = {
  title: string
  heading: string
  /** PM-JSON serialized as a string (ready to store in Convex). */
  body: string
  /** True if the first H1 was extracted as the page title. */
  titleExtracted: boolean
}

/**
 * Parse a Markdown string into a page title + full-profile PM-JSON body string.
 *
 * The first H1 (`# …`) gives the page title and is removed from the body,
 * unless `keepHeading`: a `page` prints no Heading of its own, so its line
 * stays. Everything else becomes a single `rich-text` block value via
 * TipTap's `generateJSON` + the `full` profile extension set — so the output
 * is guaranteed to match the allowlist that `validateDoc` enforces on save.
 */
export function markdownToPmJson(
  markdown: string,
  fallbackTitle = "",
  keepHeading = false
): MarkdownImportResult {
  const pmDoc = generateRichTextDocument(
    marked.parse(markdown.trim()) as string,
    "full"
  )
  // Inspect parsed top-level nodes: a # inside code or a quote is body content.
  const index =
    pmDoc.content?.findIndex(
      (node) => node.type === "heading" && node.attrs?.level === 1
    ) ?? -1
  const node = index >= 0 ? pmDoc.content?.[index] : undefined
  if (node && !keepHeading) pmDoc.content?.splice(index, 1)
  // A heading-only document leaves no body; restore the editor's canonical
  // empty paragraph so strict validation (at least one block) still passes.
  if (!pmDoc.content?.length) pmDoc.content = [{ type: "paragraph" }]
  const heading = node
    ? toFieldShape(
        resolveFieldContract("title"),
        JSON.stringify({ type: "doc", content: [node] })
      ).value
    : JSON.stringify(
        buildPMDocForContract(fallbackTitle, { contract: "title" })
      )
  return {
    title: readPageHeading({ heading }),
    heading,
    body: JSON.stringify(pmDoc),
    titleExtracted: index >= 0,
  }
}

/** Read a File object as text. */
export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}
