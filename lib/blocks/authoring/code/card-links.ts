import { cn } from "@/lib/utils"
import type { ContentList } from "./check-types"
import { classesOf, flat, hasPlace, isBlock, isFlexBox, plain, wordsIn } from "./content-list"
import { classParts } from "./paint-containment"
import { display, hidesWords, type TreeNode } from "./tree"

// A closed list of four forms (`cover`), each measured in a browser against the pasted link. A paste that does not fit one keeps its link as it is,
// so that it is named as not copied. Give such a paste no form of its own here.

type Element = Extract<TreeNode, { kind: "element" }>
type CardLink = NonNullable<Element["cover"]>

const over = ["absolute", "inset-0"]
/** A card often cuts off what stands outside it, so the line for the keyboard stands inside the edge. */
const lineInside = "focus-visible:outline-2 focus-visible:-outline-offset-2"
const noLine = /outline-(?:none|hidden)!?$/
const isHeading = ({ tag }: Element) => /^h[1-6]$/.test(tag)
const isOver = (classes: readonly string[]) => over.every(name => classes.includes(name))
const isPlaced = (classes: readonly string[]) => classes.some(name => /^(?:relative|absolute|fixed|sticky)$/.test(name))
const has = (token: string, when: RegExp) => classParts(token).conditions.some(condition => when.test(condition))
const isFocus = (token: string) => has(token, /^focus(?:-visible)?$/)
const isPseudo = (token: string) => has(token, /^(?:after|before)$/)
/** The transparent link lies over the card, so it never paints: only the line of the keyboard goes to it, and no ring that is drawn inside or has a class at rest. */
const linesOf = (classes: readonly string[]) => classes.filter(token => isFocus(token) &&
  (classes.some(other => /^ring(?:-|$)/.test(classParts(other).name) && (!isFocus(other) || /inset/.test(other))) ? /^-?outline(?:-|$)/ : /^(?:-?outline|ring)(?:-|$)/).test(classParts(token).name))
const isPaint = (name: string) => /^(?:bg|shadow|border|ring|backdrop|inset-(?:ring|shadow))(?:-(?!transparent$)|$)/.test(name)
const valueOf = ({ attrs }: Element, name: string) => plain(attrs.find(attr => attr.name === name)?.value ?? "")
const blank = (node: TreeNode) => node.kind === "text" && !/\S/.test(node.value)
const textsIn = (node: TreeNode): string[] => node.kind === "text" ? [plain(node.value)] : node.children.flatMap(textsIn)
const inSight = (node: TreeNode): string => node.kind === "text" ? node.value : hidesWords(classesOf(node)) ? "" : node.children.map(inSight).join("")
/** The words of the largest heading, the first of equal ones. */
const titleIn = (tags: Element[]) => plain(tags.filter(tag => isHeading(tag) && /\S/.test(wordsIn(tag))).sort((a, b) => a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0).map(wordsIn)[0] ?? "")
const withClass = (node: Element, classes: readonly string[], drop = /^$/): Element["attrs"] =>
  [...node.attrs.filter(({ name }) => name !== "class" && !drop.test(name)), ...(classes.length ? [{ name: "class", value: classes.join(" "), range: node.range }] : [])]

/** A link that no block can hold as it is pasted. A link of texts and icons, or with a button in it, is none. */
function formOf(node: Element): "around" | "empty" | undefined {
  const [inner, classes] = [flat(node.children), classesOf(node)]
  if (node.tag !== "a" || inner.some(({ tag }) => /^(?:a|button)$/.test(tag)) || classes.some(token => classParts(token).name === "contents")) return
  if (inner.some(tag => isHeading(tag) || /^(?:img|ul|ol)$/.test(tag.tag))) return "around"
  return isOver(classes) && classes.every(token => linesOf(classes).includes(token) || !isPaint(classParts(token).name)) && !inner.some(hasPlace) && !/\S/.test(inSight(node)) ? "empty" : undefined
}

/** The name of a link: what the paste calls it, else its title, its first text, the title of its own card, or the alt text of its picture.
 * A tag with a second such link is no card of its own. */
function nameOf(link: Element, above: readonly Element[], form: "around" | "empty") {
  const inner = flat(link.children)
  const own = valueOf(link, "aria-label") || titleIn(inner) || textsIn(link).find(Boolean)
  if (own) return own
  // Its card is the closest tag that holds more words than the link.
  const card = above.findLast(host => /\S/.test(wordsIn(host).replace(wordsIn(link), "")))
  const tags = flat(card?.children ?? [])
  const title = tags.filter(formOf).length > 1 ? "" : titleIn(form === "empty" ? tags : tags.slice(tags.indexOf(link) + 1))
  if (title) return title
  return inner.map(tag => valueOf(tag, "alt")).find(Boolean) ?? valueOf(link, "title")
}

/** The one form that a block has for such a link: empty, laid over the same place, with a name for a screen reader. `box`: the classes of the tag around it. */
function transparent({ range }: Element, cover: CardLink, name: string, classes: readonly string[], box: readonly string[]): Element {
  const more = box.some(token => /(?:^|:)-?(?:space|divide)-[xy]/.test(token)) ? ["m-0", "border-0"] : []
  const tag = (tag: string, value: string, children: TreeNode[]): Element => ({ kind: "element", tag, range, implied: false, attrs: [{ name: "class", value, range }], children })
  return { ...tag("a", [...classes, ...more].join(" "), name ? [tag("span", "sr-only", [{ kind: "text", value: name, range }])] : []), cover }
}
/** A look for the keyboard stays on the card, and asks for the link in it. */
const whenInside = (token: string) => token.replace(/(^|:)focus:/, "$1focus-within:").replace(/(^|:)focus-visible:/, "$1has-focus-visible:")
const focusLine = (own: readonly string[]) => cn(own.filter(token => !noLine.test(token)), lineInside).split(" ")

/** Whether a tag more, or one around another, can change the look of these children: a rule for their place, or one that the host has for them. */
const isCounted = (nodes: readonly TreeNode[], host?: Element) =>
  (host && classesOf(host).some(token => has(token, /^\*|^\[.*(?:[*:]|[>_](?:a|div|span)\b)/))) ||
  nodes.some(node => node.kind === "element" && classesOf(node).some(token => has(token, /^(?:not-)?(?:first|last|only|odd|even|nth)(?:-|$)/)))
/** Whether a part of a link has its place in a tag around the link. */
const isLoose = (node: TreeNode): boolean => node.kind === "element" &&
  (classesOf(node).some(token => classParts(token).name === "absolute") || (!isPlaced(classesOf(node)) && node.children.some(isLoose)))

/** Whether a div in the place of the link has the same box. For an inline link: a line of its own stands in it, and no class gives the link a size. */
function isSameBox(link: Element, host?: Element) {
  const parts = classesOf(link).map(classParts)
  if (parts.some(({ conditions, name }) => !conditions.length && (display.test(name) || /^(?:absolute|fixed)$/.test(name))) || (host && isFlexBox({ tag: host.tag, classes: classesOf(host) }))) return true
  return !parts.some(({ name }) => display.test(name) || /^-?(?:[mp][a-z]?|[wh]|size|min|max|overflow|aspect)(?:-|$)/.test(name) || isPaint(name)) &&
    link.children.some(node => node.kind === "element" && isBlock({ tag: node.tag, classes: classesOf(node) }))
}

function aroundLink(link: Element, above: readonly Element[]): Element | undefined {
  const [classes, names] = [classesOf(link), [...classesOf(link).filter(isPseudo), ...flat(link.children).flatMap(classesOf)].map(token => classParts(token).name)]
  // A part with a free or negative z-index, or one that blends with what is behind the link, can be drawn elsewhere.
  if (names.some(name => /^(?:-z-|z-(?!\d+$|auto$)|mix-blend-)/.test(name)) || isCounted(link.children, link) || isCounted([], above.at(-1)) ||
    (!isPlaced(classes) && link.children.some(isLoose)) || !isSameBox(link, above.at(-1))) return
  const corners = classes.filter(token => /^rounded(?:-|$)/.test(classParts(token).name))
  const name = nameOf(link, above, "around")
  // Words that only a screen reader has, at every width, and that are the name stand once, in the label.
  const inside = link.children.filter(node => blank(node) || node.kind === "text" || !classesOf(node).includes("sr-only") || !hidesWords(classesOf(node)) || plain(wordsIn(node)) !== name)
  // The link lies above every part of its box, and the box keeps that order to itself.
  const box = [...new Set([...classes.filter(token => !linesOf(classes).includes(token)).map(whenInside), ...isPlaced(classes) ? [] : ["relative"], "isolate"])]
  const z = `z-${Math.max(0, ...names.map(name => Number(/^z-(\d+)$/.exec(name)?.[1] ?? 0))) + 10}`
  return { ...link, tag: "div", attrs: withClass(link, box, /^(?:href|target|rel|download|title|aria-label)$/),
    children: [transparent(link, "around", name, [...over, z, ...focusLine(linesOf(classes)), ...corners], box), ...inside.slice(inside.findIndex(node => !blank(node)))] }
}

/** A link on all the words of a title: stretched over the card, or on the title only. Undefined: another link, or one whose look has a form of its own. */
function titleLink(title: Element, host?: Element): TreeNode[] | undefined {
  const [link, ...more] = flat(title.children).filter(hasPlace)
  if (!isHeading(title) || link?.tag !== "a" || more.length || !/\S/.test(wordsIn(link)) || plain(wordsIn(title)) !== plain(wordsIn(link))) return
  const [classes, own] = [classesOf(link), classesOf(title)]
  // The link is stretched by an empty span in it, or by its own `after:`.
  const sheet = link.children.find((node): node is Element => node.kind === "element" && !node.children.length && isOver(classesOf(node)))
  const pseudo = classes.filter(isPseudo)
  const spread = sheet ? classesOf(sheet) : pseudo.map(token => classParts(token).name)
  if (link.attrs.some(({ name }) => name === "style") || classes.some(name => /^group(?:\/|$)/.test(name)) || (sheet && pseudo.length) ||
    (spread.length && !(isOver(spread) && spread.every(name => /^(?:absolute|inset-0|block|(?:z|rounded|content)(?:-.+)?)$/.test(name))))) return
  const cover = spread.length && host && !isPlaced(own) && !isPlaced(classes) ? "stretched" : "title"
  // On a title only, a div stands around it: not in a row, and not when the title has a size, a place, or a margin that the host counts too.
  const [names, room] = [own, host ? classesOf(host) : []].map(classes => classes.map(token => classParts(token).name)) as [string[], string[]]
  if (isCounted(host?.children ?? [title], host) || (cover === "title" && (room.some(name => /^(?:inline-)?(?:flex|grid)$/.test(name)) ||
    names.some(name => /^-?(?:[wh]|z|size|min|max|flex|grow|shrink|basis|self|justify-self|place-self|order|col|row|float|absolute|fixed|sticky)(?:-|$)/.test(name)) ||
    (names.some(name => /^-?m[a-z]?-/.test(name)) && room.some(name => /^(?:space|divide)-y/.test(name)))))) return
  const [focus, state] = [linesOf(classes), /(^|:)(hover|active|focus|focus-visible):/]
  const look = classes.filter(token => !isPseudo(token) && !focus.includes(token))
  // On the title, a background or a border would be as wide as the title. A part that is drawn as a layer would lie above the stretched link.
  const layers = [...own, ...look, ...flat(link.children).filter(node => node !== sheet).flatMap(classesOf)].map(token => classParts(token).name)
  if (look.some(token => isPaint(classParts(token).name)) || (cover === "stretched" && layers.some(name => /^-?(?:relative|absolute|opacity|scale|translate|rotate|skew|transform|blur|filter)(?:-|$)/.test(name)))) return
  const peer = look.some(token => state.test(token)) ? ["peer/link"] : []
  const name = valueOf(link, "aria-label") || plain(wordsIn(link))
  const all = [...over, ...cover === "title" ? ["z-10"] : spread.filter(name => /^(?:z|rounded)/.test(name)),
    // The paste may show the place of the keyboard on the card itself.
    ...cover === "stretched" && focus.some(token => noLine.test(token)) ? focus : focusLine(focus), ...peer]
  const words = { ...title, attrs: withClass(title, look.length ? cn(own, look.map(token => token.replace(state, "$1peer-$2/link:"))).split(" ") : own),
    children: title.children.flatMap(function put(node): TreeNode[] {
      return node.kind === "text" ? [node] : node === link ? link.children.filter(child => child !== sheet) : [{ ...node, children: node.children.flatMap(put) }]
    }) }
  if (cover === "stretched") return [transparent(link, cover, name, all, classesOf(host!)), words]
  return [{ kind: "element", tag: "div", range: title.range, implied: false, attrs: withClass({ ...title, attrs: [] }, ["relative"]), children: [transparent(link, cover, name, all, []), words] }]
}

/** The tree of a paste with each link that no block can hold in the one form that a block has for it, so that the comparison asks for that
 * form. The paste itself stays as it is, and so do the places: they are those of the pasted link. A tree without such a link is given back. */
export function withCardLinks(nodes: TreeNode[], above: readonly Element[] = []): TreeNode[] {
  const inText = nodes.some(node => node.kind === "text" && !blank(node))
  const all = nodes.flatMap((node): TreeNode[] => {
    if (node.kind === "text" || node.tag === "svg") return [node]
    const form = inText ? undefined : formOf(node)
    const around = form === "around" && aroundLink(node, above)
    if (around) return [around]
    if (form === "empty") return [{ ...node, cover: form, attrs: withClass(node, classesOf(node), /^(?:title|aria-label)$/),
      children: /\S/.test(wordsIn(node)) ? node.children : transparent(node, form, nameOf(node, above, form), [], []).children }]
    const title = inText ? undefined : titleLink(node, above.at(-1))
    if (title) return title
    const children = withCardLinks(node.children, [...above, node])
    return [children === node.children ? node : { ...node, children }]
  })
  return all.length === nodes.length && all.every((node, i) => node === nodes[i]) ? nodes : all
}

/** For AI: each such link, with the exact classes and the name that the comparison asks for. */
export function cardLinkLines({ items, elements }: ContentList) {
  const tags = new Map(elements.map(element => [element.id, element]))
  const classes = (names: readonly string[] = []) => `className="${names.join(" ")}"`
  return items.flatMap(({ cover, element, value, place }) => {
    if (!cover) return []
    const link = tags.get(element)!, box = tags.get(link.parent ?? "")
    const title = elements.slice(elements.indexOf(link)).find(({ tag, parent }) => parent === link.parent && /^h[1-6]$/.test(tag))
    const it = `the transparent link with ${classes(link.classes)} and the label ${value ? `"${value}"` : `"", because the paste has no name for it`}`
    return [{ place, what: {
      around: `the pasted <a> becomes an element with ${classes(box?.classes)}. First in it: ${it}`,
      stretched: `directly before the title: ${it}. The title has ${classes(title?.classes)}`,
      title: `around the title a <div className="relative">. First in it: ${it}. Then the title with ${classes(title?.classes)}`,
      empty: `at its place: ${it}`,
    }[cover] }]
  })
}
