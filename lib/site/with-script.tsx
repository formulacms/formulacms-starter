import { cloneElement, createElement, isValidElement, type ComponentType, type ReactElement, type ReactNode } from "react"
import type { BlockRenderContext } from "../blocks/links"
import { StandOpen } from "./stand-open"

/** What one element of a pasted section had besides its look. `tag`: only when the block draws another tag, such as a box for a button. */
type Row = { readonly tag?: string; readonly class?: string; readonly attributes?: Readonly<Record<string, Value>> }
/** The file `wiring.json` beside a renderer: for each marker class, its elements in the order of the page. */
export type Wiring = Readonly<Record<string, readonly Row[]>>
/** A tag that a script counts up. `number`: the attribute with the number that it counts to. `from`: what it showed in the paste, when that was 0 or nothing. */
export type Counter = { mark: string; number: string; from?: "0" | "" }
type Value = string | boolean | undefined
type Props = Record<string, unknown> & { className?: string; children?: ReactNode }

/** Text that ends in a number, or has one in it, goes on counting: `tab-1`, `tab-2`, so `tab-3`. Any other value stays. */
function nextOf(before: Value, last: Value, steps: number): Value {
  if (typeof before !== "string" || typeof last !== "string") return last
  const numbers = /\d+/g, [from, to] = [before.match(numbers), last.match(numbers)]
  if (before.replace(numbers, "0") !== last.replace(numbers, "0") || !from || !to) return last
  let i = 0
  return last.replace(numbers, number => { const step = Number(to[i]) - Number(from[i++]); return step ? String(Number(number) + step * steps) : number })
}

/** The number in a text such as "120+", "$1,200", "1 200" or "98,5 %". A comma or a point before three digits only groups them. */
export function numberIn(text: string): { written: string; value: number } | undefined {
  const written = /\d+(?:[\s'’]\d{3}(?!\d)|[.,]\d+)*/.exec(text)?.[0]
  if (!written) return undefined
  const [, whole = "", part = ""] = /^(.*)[.,](\d+)$/.exec(written) ?? []
  const isDecimal = !!part && (part.length !== 3 || /^0+$/.test(whole))
  return { written, value: Number(isDecimal ? `${whole.replace(/\D/g, "")}.${part}` : written.replace(/\D/g, "")) }
}

/** The attributes of the element at `index`. The site owner can add rows: those go on as the last two rows did. */
function rowAt(rows: readonly Row[], index: number): Row {
  const found = rows[index]
  if (found) return found
  const last = rows[rows.length - 1]!, before = rows[rows.length - 2]
  return { ...last, attributes: Object.fromEntries(Object.entries(last.attributes ?? {}).map(([name, value]) =>
    [name, nextOf(before?.attributes?.[name], value, index - rows.length + 1)])) }
}

type Bound = { resolve(path: string): { descriptor: { config?: { contract?: string } } } | null | undefined; isEmpty(path: string): boolean }
/** A title of the block with words in it. It writes its own h1 to h6. */
const isTitle = ({ type, props: { fields, fieldPath } }: ReactElement<Props>) => typeof type !== "string" && !!fields && typeof fieldPath === "string" &&
  (fields as Bound).resolve(fieldPath)?.descriptor.config?.contract === "title" && !(fields as Bound).isEmpty(fieldPath)
const drawnAs = (element: ReactElement<Props>, tag: string): ReactElement<Props> => createElement(tag, { ...element.props, key: element.key ?? undefined })

/** Gives the elements of a block the ids, roles and other attributes that its script looks for. `isEdited`: in an editor every
 * part stays visible and a button stays a box, so that the site owner can write in it.
 * A heading cannot stand in a button: a title in a control writes its words there, and its heading goes around the control. */
export function withWiring(drawn: ReactNode, wiring: Wiring, isEdited = false): ReactNode {
  const counts = new Map<string, number>()
  /** `titles`: those in the control around this part. */
  const walk = (node: ReactNode, titles?: ReactElement<Props>[]): ReactNode => {
    if (Array.isArray(node)) return node.map(one => walk(one, titles))
    if (!isValidElement<Props>(node)) return node
    const { className, children, ...plain } = node.props
    const mark = typeof className === "string" ? className.split(/\s+/).find(name => Object.hasOwn(wiring, name)) : undefined
    const props: Props = {}
    let element: ReactElement<Props> = node, held = titles
    if (mark) {
      const index = counts.get(mark) ?? 0
      counts.set(mark, index + 1)
      const { tag, class: names, attributes } = rowAt(wiring[mark]!, index)
      const { hidden, inert, ...others } = attributes ?? {}
      const added = names?.split(" ").filter(name => !isEdited || name !== "hidden")
      Object.assign(props, others, !isEdited && { ...(hidden !== undefined && { hidden }), ...(inert !== undefined && { inert }) })
      if (added?.length) props.className = `${className} ${added.join(" ")}`
      if (tag && !isEdited) {
        // The title is the control, without a box of its own.
        props.className ??= className
        if (isTitle(node)) return around(node, createElement(tag, props, createElement(node.type, { ...plain, host: "inline" })))
        held = []
        if (typeof node.type === "string") element = drawnAs(node, tag)
        else props.as = tag
      }
    }
    if (titles && isTitle(node)) {
      titles.push(node)
      props.host = "control"
    }
    const inside = children === undefined ? undefined : walk(children, held)
    // A list holds plain rows only, so one of buttons or of tab panels becomes boxes.
    if (!isEdited && ((node.type === "li" && element === node && (props.role ?? node.props.role)) || ((node.type === "ul" || node.type === "ol") && holdsOther(inside)))) element = drawnAs(element, "div")
    const done = Array.isArray(inside) ? cloneElement(element, props, ...inside) : inside === undefined ? cloneElement(element, props) : cloneElement(element, props, inside)
    return held !== titles && held?.[0] ? around(held[0], done) : done
  }
  return walk(drawn)
}
const around = (title: ReactElement<Props>, control: ReactElement<Props>) => cloneElement(title, { key: control.key ?? undefined, holds: control })
const holdsOther = (node: ReactNode): boolean => Array.isArray(node) ? node.some(holdsOther) : isValidElement<Props>(node) && (typeof node.type === "string" ? node.type !== "li" : !!node.props.holds)

/** React puts each address once in the head of the page, however many blocks ask for it. */
export const styleLinks = (addresses: readonly string[] = []) => addresses.map(address => <link key={address} rel="stylesheet" href={address} precedence="default" />)

/** The last step of a block with a pasted script: `script.js` beside it starts when the block stands in the page.
 * In the page editor and while the Block editor is in Edit, no script runs: what it changes there could be taken for what the site owner wrote.
 * What the CSS hides until the script shows it stands open there. */
export function withScript(drawn: ReactNode, ctx: Pick<BlockRenderContext, "withoutScripts" | "scriptKey">, Script: ComponentType<{ children: ReactNode }> & { fonts?: readonly string[]; isScript?: boolean }, wiring: Wiring): ReactNode {
  const wired = withWiring(drawn, wiring, ctx.withoutScripts)
  if (!ctx.withoutScripts) return <Script key={ctx.scriptKey}>{wired}</Script>
  const edited = <>{wired}{styleLinks(Script.fonts)}</>
  return Script.isScript ? <StandOpen>{edited}</StandOpen> : edited
}
