// The one way in for a paste (react-paste.ts), the old converter and the reader of HTML
// all ask this one function, so they can never disagree about a paste.

/** The refusal of the old converter for a React paste: it converts HTML only. */
export const REACT_PASTE_REFUSAL = { status: "refused", reason: "react", key: "code.reactNotSupported" } as const
export type ReactPasteRefusal = typeof REACT_PASTE_REFUSAL

const voids = new Set("area base br col embed hr img input link meta source track wbr".split(" "))
const tagName = /[A-Za-z][^\s/>]*/y
const attrName = /[^\s/>=]+/y
const unquoted = /[^\s>]*/y
const space = /\s*/y
// Outside every element: an import or export line, or a function that returns markup.
const declaration = /(?:^|[\n;])[ \t]*(?:import|export)[\s{*]/
const returnsMarkup = /(?:\breturn|=>)\s*(?:\(\s*)?$/
// A child expression left open just before a tag returns markup: `{ok && (<p>`.
const opensMarkup = /(?:=>|&&|\?)\s*(?:\(\s*)?$/

/**
 * True when a paste is a React component (JSX or TSX). Comments, script and style
 * contents and quoted attribute values are ignored. Ordinary text, braces, arrows
 * and capitalized tags alone stay HTML, and so does a paste that reads the same as
 * HTML and as JSX, such as `<p>{name}</p>` (docs/planning/supported-limits.md).
 */
export function isReactPaste(code: string): boolean {
  let depth = 0
  let text = ""
  let i = 0
  let lowerCode: string | undefined
  while (i < code.length) {
    const open = code.indexOf("<", i)
    if (open < 0) break
    text += code.slice(i, open)
    if (code.startsWith("<>", open) || code.startsWith("</>", open)) return true
    if (code.startsWith("<!--", open)) {
      i = after(code, "-->", open + 4)
      continue
    }
    if (code[open + 1] === "!" || code[open + 1] === "?") {
      i = after(code, ">", open + 2)
      continue
    }
    const closing = code[open + 1] === "/"
    const name = read(tagName, code, open + (closing ? 2 : 1))
    if (!name) {
      text += "<"
      i = open + 1
      continue
    }
    if (reactText(text, depth)) return true
    text = ""
    if (closing) {
      depth = Math.max(0, depth - 1)
      i = after(code, ">", open)
      continue
    }
    // Opening tag: JSX shows in `className=`, `name={…}` and `{...spread}`.
    let j = open + 1 + name.length
    let selfClosing = false
    while (j < code.length) {
      j += read(space, code, j).length
      if (code[j] === ">") { j++; break }
      if (code.startsWith("/>", j)) { selfClosing = true; j += 2; break }
      if (code[j] === "/") { j++; continue }
      if (code[j] === "{") return true
      const attr = read(attrName, code, j)
      j += attr.length
      const gap = read(space, code, j).length
      if (code[j + gap] !== "=") continue
      j += gap + 1
      j += read(space, code, j).length
      if (code[j] === "{" || attr === "className") return true
      if (code[j] === "\"" || code[j] === "'") j = after(code, code[j]!, j + 1)
      else j += read(unquoted, code, j).length
    }
    const lower = name.toLowerCase()
    if (selfClosing || voids.has(lower)) { i = j; continue }
    depth++
    // Script and style contents are not markup; their closing tag is read next.
    if (lower === "script" || lower === "style") {
      lowerCode ??= code.toLowerCase()
      const close = lowerCode.indexOf(`</${lower}`, j)
      i = close < 0 ? code.length : close
    } else i = j
  }
  return reactText(text + code.slice(i), depth)
}

function reactText(text: string, depth: number) {
  if (depth === 0 && (declaration.test(text) || returnsMarkup.test(text))) return true
  for (const match of text.matchAll(/\{([^{}]*)/g)) {
    const group = match[1]!
    if (/^\s*\/\*/.test(group)) return true
    const map = group.search(/\bmap\b/)
    if (map >= 0 && group.indexOf("(", map) >= 0) return true
    if (match.index + match[0].length === text.length && opensMarkup.test(group)) return true
  }
  return false
}

function read(pattern: RegExp, code: string, at: number) {
  pattern.lastIndex = at
  return pattern.exec(code)?.[0] ?? ""
}

function after(code: string, token: string, from: number) {
  const at = code.indexOf(token, from)
  return at < 0 ? code.length : at + token.length
}
