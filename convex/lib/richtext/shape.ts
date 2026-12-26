import {
  isHeadingLevel,
  type HeadingLevel,
  type ResolvedFieldContract,
} from "./contracts"

export interface RemovedRichTextLink {
  href?: string
  pageId?: string
}

export interface FieldShapeResult {
  value: string
  removedLinks: RemovedRichTextLink[]
}

/** Reports survive repeated adoption/flush without duplicating the same address. */
export function mergeRemovedLinks(
  ...groups: RemovedRichTextLink[][]
): RemovedRichTextLink[] {
  const links = new Map<string, RemovedRichTextLink>()
  for (const group of groups)
    for (const link of group) {
      links.set(JSON.stringify([link.href, link.pageId]), link)
    }
  return [...links.values()]
}

type JsonRecord = Record<string, unknown>

export function toFieldShape(
  contract: ResolvedFieldContract,
  value: string
): FieldShapeResult {
  if (typeof value !== "string")
    return { value: String(value), removedLinks: [] }
  if (contract.contract !== "title" && contract.contract !== "inline") {
    return { value, removedLinks: [] }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    if (
      contract.contract === "title" &&
      !looksLikeMalformedJson(value) &&
      !looksLikeHtml(value)
    ) {
      return {
        value: JSON.stringify(
          plainTitleDoc(value, contract.headingDefaultLevel)
        ),
        removedLinks: [],
      }
    }
    return { value, removedLinks: [] }
  }
  if (
    !isRecord(parsed) ||
    parsed.type !== "doc" ||
    !Array.isArray(parsed.content)
  ) {
    return { value, removedLinks: [] }
  }
  if (!isStructurallyReadable(parsed)) return { value, removedLinks: [] }

  if (contract.contract === "inline") {
    const content = parsed.content.map((block) => {
      if (!isRecord(block) || block.type !== "heading") return block
      const next: JsonRecord = { ...block, type: "paragraph" }
      delete next.attrs
      return next
    })
    if (sameValue(content, parsed.content)) return { value, removedLinks: [] }
    return { value: JSON.stringify({ ...parsed, content }), removedLinks: [] }
  }

  const blocks = parsed.content.filter(isRecord)
  if (
    !blocks.every(
      (block) => block.type === "paragraph" || block.type === "heading"
    )
  ) {
    return { value, removedLinks: [] }
  }
  const hasHeading = blocks.some((block) => block.type === "heading")
  if (hasHeading && !(blocks.length === 1 && blocks[0]?.type === "heading")) {
    return { value, removedLinks: [] }
  }
  const removedLinks = collectRemovedLinks(parsed)

  const content = joinTitleLines(
    blocks.map((block) =>
      Array.isArray(block.content) ? stripLinkMarks(block.content) : []
    )
  )
  const next = canonicalTitleDoc(
    savedTitleLevel(blocks, contract.headingDefaultLevel),
    content
  )
  if (
    blocks.length === 1 &&
    blocks[0]?.type === "heading" &&
    removedLinks.length === 0 &&
    JSON.stringify(next) === value
  ) {
    return { value, removedLinks }
  }
  return { value: JSON.stringify(next), removedLinks }
}

/** The level of a title is the number in its one heading; without it, the start level. */
export function savedTitleLevel<Level extends number>(
  blocks: unknown[],
  startLevel: Level
): HeadingLevel | Level {
  const only = blocks.length === 1 ? blocks[0] : undefined
  const level =
    isRecord(only) && only.type === "heading" && isRecord(only.attrs)
      ? only.attrs.level
      : undefined
  return isHeadingLevel(level) ? level : startLevel
}

/** The blocks of a stored value; none when it is not a document. */
function storedBlocks(value: unknown): unknown[] {
  if (typeof value !== "string") return []
  try {
    const content = JSON.parse(value)?.content
    return Array.isArray(content) ? content : []
  } catch {
    return []
  }
}

/** `savedTitleLevel` of a stored value; any other value has the start level. */
export function storedTitleLevel<Level extends number>(
  value: unknown,
  startLevel: Level
): HeadingLevel | Level {
  return savedTitleLevel(storedBlocks(value), startLevel)
}

/** A stored title at another level; any other value stays as it is. */
export function atTitleLevel(value: string, level: HeadingLevel): string {
  const blocks = storedBlocks(value)
  const [only] = blocks
  if (blocks.length !== 1 || !isRecord(only) || only.type !== "heading")
    return value
  return JSON.stringify({ type: "doc", content: [{ ...only, attrs: { level } }] })
}

function plainTitleDoc(value: string, level: number): JsonRecord {
  if (!value.trim()) return canonicalTitleDoc(level, [])
  return canonicalTitleDoc(
    level,
    joinTitleLines([[{ type: "text", text: value }]])
  )
}

function canonicalTitleDoc(level: number, content: JsonRecord[]): JsonRecord {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level },
        ...(content.length ? { content } : {}),
      },
    ],
  }
}

/**
 * A title is one heading that may take several lines (ADR-0055 amendment, owner
 * 2026-12-25). Join the inline content of every block: each `hardBreak`, newline
 * or block boundary ends a line. Empty lines and the whitespace beside a break
 * go, so no break stands at either end; the words and marks stay.
 */
function joinTitleLines(blocks: JsonRecord[][]): JsonRecord[] {
  const lines: JsonRecord[][] = []
  for (const inline of blocks) {
    lines.push([])
    for (const node of inline) {
      if (node.type === "hardBreak") lines.push([])
      else if (typeof node.text === "string")
        node.text.split(/\r\n|\r|\n/).forEach((text, at) => {
          if (at > 0) lines.push([])
          if (text) lines.at(-1)!.push({ ...node, text })
        })
      else lines.at(-1)!.push(node)
    }
  }
  return lines
    .map((line, at) =>
      trimLine(line, at > 0, at < lines.length - 1)
    )
    .filter((line) => line.length)
    .flatMap((line, at) => (at ? [{ type: "hardBreak" }, ...line] : line))
}

/** The line without the whitespace beside a break, also over several text nodes. */
function trimLine(line: JsonRecord[], start: boolean, end: boolean) {
  const out = [...line]
  const trim = (at: () => number, cut: (text: string) => string) => {
    while (typeof out[at()]?.text === "string") {
      const node = out[at()]!
      const text = cut(node.text as string)
      if (text) {
        out[at()] = { ...node, text }
        return
      }
      out.splice(at(), 1)
    }
  }
  if (start) trim(() => 0, (text) => text.trimStart())
  if (end) trim(() => out.length - 1, (text) => text.trimEnd())
  return out
}

function stripLinkMarks(nodes: unknown[]): JsonRecord[] {
  const out: JsonRecord[] = []
  for (const node of nodes) {
    if (!isRecord(node))
      throw new Error("unreachable: input was structurally checked")
    const next: JsonRecord = { ...node }
    if (Array.isArray(node.marks)) {
      const marks = node.marks.filter((mark) => {
        return !isRecord(mark) || mark.type !== "link"
      })
      if (marks.length === 0) delete next.marks
      else next.marks = marks
    }
    if (Array.isArray(node.content)) next.content = stripLinkMarks(node.content)
    out.push(next)
  }
  return out
}

function collectRemovedLinks(node: unknown): RemovedRichTextLink[] {
  const removed: RemovedRichTextLink[] = []
  if (!isRecord(node)) return removed
  const pending: unknown[] = [node]
  while (pending.length) {
    const current = pending.pop()
    if (!isRecord(current)) continue
    if (Array.isArray(current.marks)) {
      for (const mark of current.marks) {
        if (!isRecord(mark) || mark.type !== "link") continue
        const attrs = isRecord(mark.attrs) ? mark.attrs : {}
        removed.push({
          ...(typeof attrs.href === "string" ? { href: attrs.href } : {}),
          ...(typeof attrs.pageId === "string" ? { pageId: attrs.pageId } : {}),
        })
      }
    }
    if (Array.isArray(current.content)) {
      for (let index = current.content.length - 1; index >= 0; index -= 1) {
        pending.push(current.content[index])
      }
    }
  }
  return removed
}

function isStructurallyReadable(value: unknown): boolean {
  if (!isRecord(value) || value.type !== "doc" || !Array.isArray(value.content))
    return false
  for (const block of value.content) {
    if (
      !isRecord(block) ||
      (block.type !== "paragraph" && block.type !== "heading")
    )
      return false
    if (block.content !== undefined && !Array.isArray(block.content))
      return false
    if (Array.isArray(block.content)) {
      for (const child of block.content) {
        if (
          !isRecord(child) ||
          (child.type !== "text" && child.type !== "hardBreak")
        )
          return false
        if (
          child.type === "text" &&
          (typeof child.text !== "string" || child.text.length === 0)
        )
          return false
        if (child.content !== undefined) return false
        if (
          child.marks !== undefined &&
          (!Array.isArray(child.marks) ||
            child.marks.some(
              (mark) => !isRecord(mark) || typeof mark.type !== "string"
            ))
        )
          return false
      }
    }
  }
  return true
}

function looksLikeMalformedJson(value: string): boolean {
  const trimmed = value.trimStart()
  return trimmed.startsWith("{") || trimmed.startsWith("[")
}

function looksLikeHtml(value: string): boolean {
  return /^\s*<[A-Za-z!/][^>]*>/.test(value)
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
