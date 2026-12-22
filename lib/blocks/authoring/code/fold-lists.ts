import type { FieldSpec } from "../scaffold"
import type { Span, TreeNode } from "./tree"

type Element = Extract<TreeNode, { kind: "element" }>

/**
 * Why a pasted `ul` or `ol` does not fold. Such a list refuses the whole paste
 * (refusedList); tests and reports read the reason.
 */
export type FixedListReason =
  | "not-alike" | "classes-differ" | "drawings-differ" | "link-or-button" | "separators"
  | "list-inside" | "unsupported-expression" | "decoration-only" | "non-li-child"

/** One pasted item rendered as a row of the template, with generated names only. */
export type ListRow = {
  markup: string
  fields: Record<string, FieldSpec>
  sample: Record<string, unknown>
  /** Literal title text keyed by field name, for titles settled as documents. */
  display: Record<string, string>
}

/** The folded form of one pasted list. The parser tree itself stays unchanged. */
export type ListPlan =
  | { node: Element; accepted: true; name: string; rows: ListRow[] }
  | { node: Element; accepted: false; reason: FixedListReason }

export const isList = (node: TreeNode): node is Element =>
  node.kind === "element" && (node.tag === "ul" || node.tag === "ol")

const some = (nodes: TreeNode[], test: (node: Element) => boolean): boolean =>
  nodes.some(node => node.kind === "element" && (test(node) || some(node.children, test)))

/**
 * The checks that need no rendering, on the tree that survived pruning.
 * Returns the items, "empty" for a list with no item, or the reason the list
 * does not fold.
 */
export function listItems(list: Element, dropped: readonly Span[]): Element[] | "empty" | FixedListReason {
  const items: Element[] = []
  for (const child of list.children) {
    if (child.kind === "text") {
      if (child.value.trim() || child.read) return "non-li-child"
    } else if (child.tag === "li") items.push(child)
    else return "non-li-child"
  }
  if (!items.length) return "empty"
  // A left-out JSX child (an expression or a component) may have held rows.
  if (dropped.some(({ start, end }) => start >= list.range.start && end <= list.range.end))
    return "unsupported-expression"
  // A link may stay in a row (emit checks that each one stays a link); a button may not.
  if (some(items, node => node.tag === "button")) return "link-or-button"
  if (some(items, isList)) return "list-inside"
  return items
}

const inlineDisplay = /^(?:[^:\s]+:)*!?(?:inline|inline-block|inline-flex|inline-grid|inline-table|contents)!?$/

/**
 * Whitespace between items that a visitor could see: kept exactly under a
 * whitespace-preserving style, or a space between items displayed inline.
 * The repeated template has no separator, so such a list does not fold.
 */
export function visibleSeparators(list: Element, items: Element[], preserve: boolean) {
  const spaces = list.children.some(child => child.kind === "text" && child.value !== "")
  if (!spaces) return false
  if (preserve) return true
  return items.some(item => item.attrs.some(attr => attr.name === "class" &&
    attr.value.split(/\s+/).some(token => inlineDisplay.test(token))))
}

const withoutClasses = (markup: string) => markup.replace(/ className="[^"]*"/g, "")
const drawing = /<svg[\s>][\s\S]*?<\/svg>|<svg[^>]*\/>/g
const withoutDrawings = (markup: string) => markup.replace(drawing, "<svg />")

/**
 * Same shape: the emitted markup and field slots of every row equal the first
 * row, after generated names. Text and alt are the row samples and may differ.
 */
export function compareRows(rows: ListRow[]): FixedListReason | undefined {
  if (rows.some(row => !Object.keys(row.fields).length)) return "decoration-only"
  const [first] = rows
  const shape = (row: ListRow, view = (markup: string) => markup) =>
    view(row.markup) + JSON.stringify(row.fields)
  const alike = (view?: (markup: string) => string) =>
    rows.every(row => shape(row, view) === shape(first!, view))
  if (alike()) return
  if (alike(withoutClasses)) return "classes-differ"
  if (alike(withoutDrawings)) return "drawings-differ"
  return "not-alike"
}

/**
 * For "drawings-differ" rows: a drawing that differs at its position in any row
 * is left out of every row, with each wrapper it leaves empty. A drawing equal
 * in every row stays. The site owner sees code.summaryListIcons once.
 */
export function differingDrawings(rows: ListRow[]): boolean[] {
  const drawings = rows.map(row => row.markup.match(drawing) ?? [])
  return drawings[0]!.map((svg, at) => drawings.some(row => row[at] !== svg))
}

export function withoutDifferingDrawings(rows: ListRow[], differs = differingDrawings(rows)): ListRow[] {
  const gap = "\u0000"
  const empty = /<([A-Za-z][\w.-]*)(?:\s(?:"[^"]*"|[^<>"])*)?>(?:\s*\u0000)+\s*<\/\1>/g
  return rows.map(row => {
    let at = 0
    let markup = row.markup.replace(drawing, svg => differs[at++] ? gap : svg)
    for (let before = ""; before !== markup;) [before, markup] = [markup, markup.replace(empty, gap)]
    return { ...row, markup: markup.replaceAll(gap, "") }
  })
}

/**
 * Every pasted ul or ol becomes an editable list, or the whole paste is refused
 * (owner 2026-12-21). Returns the list that decides the refusal text, first match
 * wins: a list inside a list item or another list, then items that differ, then
 * any other list that was not folded, such as an empty one or one inside a link.
 */
export function refusedList(roots: TreeNode[], plans: ListPlan[]) {
  const folded = new Set(plans.flatMap(plan => plan.accepted ? [plan.node] : []))
  const reasons = new Map(plans.flatMap(plan => plan.accepted ? [] : [[plan.node, plan.reason] as const]))
  const found: { node: Element; cause: "nested" | "mixed" | "other" }[] = []
  const visit = (nodes: TreeNode[], inList: boolean) => {
    for (const node of nodes) if (node.kind === "element") {
      if (isList(node) && !folded.has(node)) {
        const reason = reasons.get(node)
        found.push({ node, cause: inList || some(node.children, isList) ? "nested"
          : reason === "not-alike" || reason === "classes-differ" ? "mixed" : "other" })
      }
      visit(node.children, inList || node.tag === "li" || isList(node))
    }
  }
  visit(roots, false)
  return found.find(({ cause }) => cause === "nested") ?? found.find(({ cause }) => cause === "mixed") ?? found[0]
}
