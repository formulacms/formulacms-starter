import { selectorParts, type Part, type Token } from "../authoring/code/keep-css"
import { readCss, type CssAtRule, type CssNode } from "../authoring/code/css-tools"

// What the CSS file of a block says about the parts that its code draws. A form that is not read here gives no answer.

/** One selector. `counts`: which parts of it ask for a place among the children. `moves`: its rule gives a place that is counted from another part. */
export type OwnRule = { parts: Part[]; counts: number[]; moves: boolean }

/** What the conditions of a Tailwind class select, from the tag with the class: `*` and `**`, and what stands after the last `&` of an own
 *  selector. One part alone: that tag itself. */
export const classSelector = (conditions: readonly string[]): Part[] => selectorParts(conditions.reduce((from, one) => one === "*" ? `${from} > *`
  : one === "**" ? `${from} *` : /^\[.*&/.test(one) ? from + one.slice(one.lastIndexOf("&") + 1, -1).replace(/(?<!\\)_/g, " ") : from, "*"))

const isChoice = ({ kind, text }: Token) => kind === "pseudo" && /^:(?:not|is|where)$/.test(text)
const counts = ({ kind, text }: Token) => kind === "pseudo" && /^:(?:(?:first|only|nth)-(?!last|letter|line)|empty$)/.test(text)
const isRead = ({ tokens }: Part) => tokens.every((token, i) => token.kind !== "other" ||
  (token.text === "(" ? i > 0 && isChoice(tokens[i - 1]!) : /^[),]$/.test(token.text)))
/** Groups whose rules mean the same as outside them. */
const isGroup = /^(?:media|supports|layer|container)$/i
const isIdle = /^(?:-\w+-)?(?:keyframes|font-face|property|charset)$/i

/** Every selector in the CSS, also one of a group. Undefined: some of it cannot be read safely. */
export function readOwnCss(css: string): OwnRule[] | undefined {
  if (!css.trim()) return []
  const rules: OwnRule[] = []
  const read = (nodes: readonly CssNode[] = []): boolean => nodes.every((node) => {
    if (node.type === "comment") return true
    if (node.type === "atrule") return isIdle.test(node.name) || (isGroup.test(node.name) && read((node as CssAtRule).nodes))
    if (node.type !== "rule" || node.nodes.some(({ type }) => type !== "decl" && type !== "comment")) return false
    const moves = node.nodes.some((one) => one.type === "decl" && /^(?:position|all)$/i.test(one.prop) && !/^(?:static|relative|sticky)\b/i.test(one.value.trim()))
    for (const selector of node.selectors) {
      const parts = selectorParts(selector)
      if (!parts.every(isRead)) return false
      rules.push({ parts, counts: parts.flatMap(({ tokens }, i) => tokens.some(counts) ? [i] : []), moves })
    }
    return true
  })
  try {
    return read(readCss(css).nodes) ? rules : undefined
  } catch {
    return
  }
}
