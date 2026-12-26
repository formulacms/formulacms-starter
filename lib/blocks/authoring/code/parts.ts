import { closedClasses, type BlockTree, type Span, type TreeNode } from "./tree"

/**
 * One pasted attribute as both parsers read it: absent, a literal string
 * (HTML values and bare HTML attributes), a TSX literal true or false, or
 * a TSX expression whose value is unknown (null).
 */
export type Flag = string | boolean | null | undefined
type Flags = (name: string) => Flag

const on = (value: Flag) => value !== undefined && value !== false
const open = (value: Flag) => value === true || typeof value === "string"

/** A part a visitor never sees until a script opens it. */
export function closedPart(tag: string, flag: Flags) {
  // Accordion panels are parts of the section: they stay as static content.
  if (tag === "el-disclosure" || tag === "details") return false
  if ((tag === "dialog" || tag === "el-dialog") && !open(flag("open"))) return true
  return on(flag("hidden")) || on(flag("popover"))
}

/** The attributes of a closed part in a block, which has no script to open it: a class keeps it closed. `none`: its class when it has none. */
export function closedAttrs<Attr extends { name: string; value: string }>(attrs: readonly Attr[], none: Attr): Attr[] {
  const own = attrs.find(({ name }) => name === "class") ?? none
  return [...attrs.filter(attr => attr !== own), { ...own, value: closedClasses(own.value) }]
}

/** Read before attribute filtering: these buttons act on the page, they never lead anywhere. */
export function behaviourButton(tag: string, flag: Flags) {
  if (tag !== "button") return false
  const type = flag("type")
  return ["command", "commandfor", "popovertarget", "disabled"].some(name => on(flag(name))) ||
    // A disclosure attribute marks a toggle by its presence: aria-expanded={false} is a closed toggle.
    ["aria-expanded", "aria-haspopup", "aria-controls"].some(name => flag(name) !== undefined) ||
    (typeof type === "string" && /^\s*(?:submit|reset)\s*$/i.test(type))
}

/** A field outside a form cannot be separated reliably from its labels and actions. */
export function looseControl(tag: string, flag: Flags) {
  const type = flag("type")
  return tag === "select" || tag === "textarea" ||
    (tag === "input" && !(typeof type === "string" && /^\s*hidden\s*$/i.test(type)))
}

/** Text a visitor reads, without screen-reader-only labels. */
export function visibleText(nodes: TreeNode[]): string {
  return nodes.map(node => node.kind === "text" ? node.value
    : node.attrs.some(a => a.name === "class" && a.value.split(/\s+/).includes("sr-only")) ? ""
    : visibleText(node.children)).join("").trim()
}

const removed = "#removed"
export const removedPart = (range: Span): TreeNode =>
  ({ kind: "element", tag: removed, attrs: [], children: [], range, implied: true })
const isRemoved = (node: TreeNode) => node.kind === "element" && node.tag === removed

// A container left with nothing but removed parts goes too, so no empty panel remains.
function settle(nodes: TreeNode[]): TreeNode[] {
  return nodes.map(node => {
    if (node.kind !== "element" || isRemoved(node)) return node
    const children = settle(node.children)
    if (children.some(isRemoved) && children.every(c => isRemoved(c) || (c.kind === "text" && !c.value.trim())))
      return removedPart(node.range)
    return { ...node, children: children.filter(c => !isRemoved(c)) }
  })
}

/** Drop removed parts and the containers they leave empty; flag a section that is mostly a form. */
export function finishParts(result: BlockTree, formText: string, warn: (code: string, at: Span) => void) {
  result.roots = settle(result.roots).filter(node => !isRemoved(node))
  const length = (text: string) => text.replace(/\s+/g, "").length
  if (formText && length(formText) > length(visibleText(result.roots)))
    warn("form-mostly", { start: 0, end: 0 })
}

/** The attribute of a click: HTML, React and Alpine. */
export const clickName = /^(?:on|x-on:|@)click(?:\.|$)/i
