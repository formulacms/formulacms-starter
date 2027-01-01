import ts from "typescript"
import { jsxProps } from "../renderer-expression-rule"
import type { FieldSpec } from "../scaffold"
import type { AiAnswer } from "./answer-block"
import { classParts, ownName, pseudoElements } from "./paint-containment"

// AI writes a short text as a plain text, and bold, italic and links need a text with marks. Such a text has the same tag
// and the same classes, and one <span> more inside. So a text stays plain where that span or a link would do harm.

type Fields = Record<string, FieldSpec>
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)

/** The fields of an answer without the marks that only the product writes: for the small editor, and for the sentence of a consent. */
const withoutMark = (value: unknown): unknown => Array.isArray(value) ? value.map(withoutMark) : isRecord(value)
  ? Object.fromEntries(Object.entries(value).filter(([name]) => (name !== "smallEditor" && name !== "consent") || isRecord(value[name])).map(([name, inner]) => [name, withoutMark(inner)])) : value

const decoration = new RegExp(`^(?:${pseudoElements})$`)
/** Whether a class may style the <span> of a text inside its own tag. A decoration, or a tag of another name, is not that span. */
const styledInside = (token: string) => ownName(token) === undefined && classParts(token).conditions.some(condition =>
  !decoration.test(condition) && !/^\[&[\w>]*[_>](?!span\])[a-z][a-z0-9]*\]$/.test(condition) && ownName(`${condition}:x`) === undefined)
/** A class that asks which tags stand inside another tag, such as `has-[span]:`. */
const asksInside = /\bhas[-(][^\s"]*(?:\bspan\b|\*)/
/** Whether a text with marks keeps these words letter for letter. */
const keeps = (value: unknown) => value === undefined || (typeof value === "string" && !/[\n\r\t]| {2}|^ | $/.test(value))
const paragraph = (text: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) }] })

/** Every place of a path such as `trips[].name` in the fields (one place) or in the sample (one for each row). */
function places(from: unknown, [name = "", ...rest]: string[], rows: (list: unknown) => unknown[]): { holder: Record<string, unknown>; name: string }[] {
  const own = name.replace("[]", "")
  if (!isRecord(from) || !Object.hasOwn(from, own)) return []
  return rest.length ? (own === name ? [from[own]] : rows(from[own])).flatMap(next => places(next, rest, rows)) : [{ holder: from, name }]
}
const rowFields = (list: unknown) => isRecord(list) && list.kind === "list" && isRecord(list.item) ? [list.item.fields] : []
const rowValues = (list: unknown) => Array.isArray(list) ? list : []

/** The answer of AI in which each short text that stands free takes bold, italic and links: its field, its tag in the code
 * and all its example words change together, or not at all. */
export function withInlineTexts(answer: AiAnswer): AiAnswer {
  const fields = withoutMark(answer.fields) as Fields, sample = structuredClone(answer.sample)
  const same = { ...answer, fields }
  if (asksInside.test(answer.body)) return same
  const file = ts.createSourceFile("block.tsx", answer.body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const names = new Set([...answer.body.matchAll(/aria-(?:labelledby|describedby)="([^"]*)"/g)].flatMap(([, ids]) => ids!.split(/\s+/)))
  // Each path with the places of its tags. Undefined: one of them has to stay.
  const texts = new Map<string, number[] | undefined>()
  const visit = (node: ts.Node, stays: boolean) => {
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
    if (tag) {
      const props = jsxProps(tag), name = tag.tagName.getText(file)
      const written = (prop: string) => { const value = props?.get(prop); return value && ts.isStringLiteral(value) ? value.text : "" }
      stays ||= !props || /^(?:a|button|summary|label)$/.test(name) || names.has(written("id")) ||
        written("className").split(/\s+/).some(token => styledInside(token) || classParts(token).name === "sr-only")
      const path = /^["{`]+primary\.([^"`]+)/.exec(props?.get("fieldPath")?.getText(file) ?? "")?.[1]?.replace(/\[\$\{index\d+\}\]/g, "[]")
      if (path && name === "Text") {
        const found = texts.has(path) ? texts.get(path) : []
        texts.set(path, stays || !/^(?:span|p|div)$/.test(written("as")) ? undefined : found?.concat(tag.tagName.getStart(file)))
      }
    }
    ts.forEachChild(node, child => visit(child, stays))
  }
  visit(file, false)
  const tags: number[] = []
  for (const [path, starts] of texts) {
    const [at] = places(fields, path.split("."), rowFields), values = places(sample, path.split("."), rowValues)
    const field = at?.holder[at.name] as FieldSpec | undefined
    if (!starts || !at || field?.kind !== "text" || Object.keys(field.config ?? {}).length || !values.every(({ holder, name }) => keeps(holder[name])) ||
        Object.values(at.holder).some(other => isRecord(other) && other.kind === "link" && isRecord(other.config) && other.config.pairsWith === at.name)) continue
    at.holder[at.name] = { ...field, kind: "richText", config: { profile: "inline", smallEditor: true } }
    for (const { holder, name } of values) if (holder[name] !== undefined) holder[name] = paragraph(holder[name] as string)
    tags.push(...starts)
  }
  // From the last one to the first, so that the places before it stay.
  const body = tags.sort((a, b) => b - a).reduce((next, at) => `${next.slice(0, at)}Rich${next.slice(at)}`, answer.body)
  return { ...same, sample, body }
}
