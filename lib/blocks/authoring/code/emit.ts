import { readFileSync } from "node:fs"
import { join } from "node:path"
import { image, link } from "@/convex/lib/blocks/primitives"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { readFieldText } from "@/convex/lib/richtext/transitions"
import { scanCss, walkCss } from "@/lib/design-system/css-scan"
import { assertSiteBlockWritable } from "@/lib/site/paths"
import { findBlockCreationReferenceConflicts } from "../create"
import { BlockAdmissionError } from "../factory-policy"
import { BLOCK_NAME_LIMIT } from "../admission-feedback"
import { CODE_NAME_LIMIT, toCamel } from "../naming"
import { parseBlockSpecJson, previewBlockSpecPersistence } from "../persist"
import type { PromptRefusal } from "../paste-prompts"
import { fromCodeCannotAdapt, fromCodeRendererFailure, fromCodeRowKey } from "../renderer-expression-rule"
import { isPlainArbitraryClass, lintRendererSourceText } from "../renderer-source-lint"
import { scaffoldBlock, settleBlockSpecPreview, type BlockSpec, type FieldSpec } from "../scaffold"
import { undefinedRendererNames } from "../style-values"
import { blockWriteProblem } from "../write-messages"
import type { Mark } from "./check-types"
import { classesOf, marksOf } from "./content-list"
import { darkDesign } from "./dark-twins"
import {
  compareRows, differingDrawings, isList, listItems, refusedList, visibleSeparators, withoutDifferingDrawings,
  type FixedListReason, type ListPlan, type ListRow,
} from "./fold-lists"
import { displayClasses, holdsPaintContainment, pseudoElements } from "./paint-containment"
import { visibleText } from "./parts"
import { containers, hidesWords, isSyntaxError, linkWrappers, wrapperAttribute, type BlockTree, type Span, type TreeNode } from "./tree"

type Element = Extract<TreeNode, { kind: "element" }>
type TitleNode = { type: string; text?: string; marks?: { type: string }[] }
const titleMarkTag = /^(?:strong|b|em|i|u|ins|s|del|mark|sub|sup|span)$/
/** The marks of the comparison, by the names of the editor. */
const titleMarks: Readonly<Record<Mark, string>> = { bold: "bold", italic: "italic", underline: "underline", strike: "strike",
  highlight: "highlight", sub: "subscript", sup: "superscript" }
type Replacement = {
  pastedClass: string
  name: string
  stock: string
  site: string
  uses: { tag: string; range: Span }[]
}

// Like style-values' size lookup, read the installed defaults, never site overrides.
function stockTheme() {
  const values = new Map<string, string>()
  // Tailwind is a direct dependency in both projects. Read its CSS as data
  // without asking the server bundler to resolve a computed createRequire.
  const css = readFileSync(join(process.cwd(), "node_modules/tailwindcss/theme.css"), "utf8")
  walkCss(scanCss(css).nodes, (node) => {
    if (node.kind === "declaration" && /^--(color|font|radius)(-|$)/.test(node.property))
      values.set(node.property, node.value.trim().replace(/\s+/g, " "))
  })
  return values
}

const theme = stockTheme()

// Underlying @theme inline roles, including those shared by surface utilities.
const lightColours = `
  background foreground card card-foreground popover popover-foreground
  primary primary-foreground secondary secondary-foreground muted muted-foreground
  accent accent-foreground destructive border input input-background success warning ring
  chart-1 chart-2 chart-3 chart-4 chart-5 sidebar sidebar-foreground sidebar-primary
  sidebar-primary-foreground sidebar-accent sidebar-accent-foreground sidebar-border sidebar-ring
  public-mark-background public-mark-foreground brand brand-foreground accent-brand
`.trim().split(/\s+/)

const headingTag = /^h[1-6]$/
const flowTags = new Set(["div", "p", "section", "article", "aside", "header", "footer", "main", "nav", "ul", "ol",
  "li", "figure", "figcaption", "pre", "dl", "dt", "dd", "blockquote", "address", "h1", "h2", "h3", "h4", "h5", "h6", "img"])
const flowChild = (node: TreeNode) => node.kind === "element" && flowTags.has(node.tag)

function isDisplayClass(token: string) {
  return !token.includes(":") && displayClasses.has(token.replace(/^!|!$/g, ""))
}

// Hover, focus and pressed styles and a pointer cursor, under any other variant.
function interactionClass(token: string) {
  const variants = token.replace(/^!/, "").split(":")
  const utility = variants.pop()!.replace(/^!|!$/g, "")
  return utility === "cursor-pointer" || variants.some(variant => /^(?:hover|focus(?:-visible|-within)?|active)$/.test(variant))
}

// Keep exact separators if any breakpoint or state could reveal them. CSS
// still collapses them elsewhere. Only an unconditional reset cancels inheritance.
function preservesSpace(tag: string, tokens: string[], inherited: boolean) {
  if (tokens.some((t) => /(?:^|:)!?whitespace-(?:pre(?:-line|-wrap)?|break-spaces)!?$/.test(t))) return true
  if (tokens.some((t) => /^!?whitespace-(?:normal|nowrap)!?$/.test(t))) return false
  return tag === "pre" || inherited
}

export type Reason = {
  key: "code.referenceExists" | "code.missingPasted" | "code.missingSite"
    | "code.checkFailed" | "code.checkName" | "code.labelLimit" | "code.nameLimit"
    | "code.pasteLimit" | "code.syntax" | "code.cannotAdapt" | "code.invalidType" | "code.emptyLabel"
    | "code.protectedBlock" | "code.registered" | "code.outOfFlow" | keyof typeof pasteRefusals | "code.formField" | "code.noAnswer" | "code.valuesElsewhere" | "code.unreadLine" | "code.descriptorExists"
    | "code.rendererExists" | "code.styleExists" | "code.tooLargeToPublish" | "code.nestedList" | "code.mixedList"
    | `prompt.refused.${PromptRefusal | "notCreated"}`
  values?: Record<string, string | number>
} | { key: "code.diagnostic"; values: { detail: string } }
  /** Of `blocks`, not of `blocks.create`: what every write to a block says about a change that stopped before its end. */
  | { key: "write.pending"; values: { block: string } }

// Adapt the plain diagnostics from persistence and style checks at the converter boundary.
export function diagnostic(detail: string): Reason {
  if (detail === "Invalid BlockSpec: type must be kebab-case") return { key: "code.invalidType" }
  if (detail === "Invalid BlockSpec: label must be a non-empty string") return { key: "code.emptyLabel" }
  const protectedBlock = /^Block "([^"]+)" cannot be changed: its files belong to formulacms\.$/.exec(detail)
  if (protectedBlock) return { key: "code.protectedBlock", values: { name: protectedBlock[1] } }
  const registered = /^Block "([^"]+)" is already registered\.$/.exec(detail)
  if (registered) return { key: "code.registered", values: { name: registered[1] } }
  for (const [prefix, key] of [
    ["Descriptor already exists: ", "code.descriptorExists"],
    ["Renderer already exists: ", "code.rendererExists"],
    ["Style file already exists: ", "code.styleExists"],
  ] as const) {
    if (detail.startsWith(prefix)) return { key, values: { path: detail.slice(prefix.length) } }
  }
  return { key: "code.diagnostic", values: { detail } }
}
/** The reason of an error that was thrown. */
export function reasonOf(error: Error): Reason {
  const problem = blockWriteProblem(error)
  return problem?.kind === "pending" && problem.block ? { key: "write.pending", values: { block: problem.block } } : diagnostic(error.message)
}

type Warning = { reasonInfo?: Reason; code: string; range: Span; className?: string; message?: string }

// Keep source nodes intact, but bind adjacent JSX text and literals as one editable field.
function textRuns(nodes: TreeNode[]) {
  const runs: TreeNode[] = []
  for (const node of nodes) {
    const last = runs.at(-1)
    if (last?.kind === "text" && node.kind === "text" && !last.read && !node.read &&
        last.range.end === node.range.start) {
      runs[runs.length - 1] = { kind: "text", value: last.value + node.value,
        range: { start: last.range.start, end: node.range.end } }
    } else runs.push(node)
  }
  return runs
}

// The block's paint containment sits on a lone pasted section, or else on a section
// wrapper that emitBlock adds. Admission asks the same question, never its own version.
function containmentRoot(roots: TreeNode[]) {
  const root = roots.length === 1 ? roots[0] : undefined
  return root?.kind === "element" && root.tag === "section" ? root : undefined
}

// The scaffold's row key (scaffold.ts emitFieldJsx), at the first list depth.
const rowKey = fromCodeRowKey

export const linkReason = "Link destination with a separately bound text label."
const anchors = (node: TreeNode): number => node.kind === "text" ? 0
  : (node.tag === "a" ? 1 : 0) + node.children.reduce((count, child) => count + anchors(child), 0)

/** Pure assembly only. Use emitBlockForCreate to check the result against the site. */
export function emitBlock(tree: BlockTree, identity: Pick<BlockSpec, "label" | "type">) {
  return assemble(tree, identity)
}

/**
 * The list fold's decisions for a pasted section: each pasted `ul` or `ol` in
 * document order, accepted with its rows or kept fixed with its reason, and the
 * heading that becomes the block title.
 */
export function analyseLists(tree: BlockTree) {
  const output = assemble(tree, { label: "Pasted section", type: "pasted-section" })
  if ("reason" in output) throw new Error(output.reason)
  return output.analysis
}

function assemble(tree: BlockTree, identity: Pick<BlockSpec, "label" | "type">) {
  const name = checkBlockName(identity.label, identity.type)
  if ("reason" in name) return name
  const warnings: Warning[] = [...tree.warnings]
  const warn = (code: string, range: Span) => warnings.push({ code, range })
  const fields: Record<string, FieldSpec> = {}
  const primary: Record<string, unknown> = {}
  const displaySamples: Record<string, string> = {}
  const type = /^[a-z][a-z0-9-]*$/.test(name.type) ? name.type : "pasted-section"
  // Field names are generated per scope: the section's own fields, or one list row
  // (title, text, image1, link1 …). Nothing is named from the paste.
  type Scope = Omit<ListRow, "markup"> & { row?: string; texts: number; images: number; titles: number; links: number
    drawn?: [markup: string, range: Span][] }
  const section: Scope = { fields, sample: primary, display: {}, texts: 0, images: 0, titles: 0, links: 0 }
  let scope = section
  // Only the first convertible heading outside every list becomes the block title.
  let blockTitle: Span | undefined
  let itemTitles = 0
  type ItemHeading = { role: "itemTitle"; parent?: string }
  const itemHeadings: ItemHeading[] = []
  const rowHeadings: ItemHeading[] = []
  let lists = 0
  let controls = 0
  const plans: ListPlan[] = []
  const coverage: NonNullable<BlockSpec["coverage"]> = []

  const checked = new Map<string, boolean>()
  function allowed(value: string) {
    if (!checked.has(value)) {
      // Persist also scans the raw body for declarations. A double slash
      // would hide the rest of the line from the source lint.
      const safe = !/\/\/|\b(?:import|export|function)$/.test(value) &&
        !lintRendererSourceText(`<section className="${value}" />`).failures.length
      checked.set(value, safe)
    }
    return checked.get(value)
  }

  const dark = darkDesign()
  function classes(node: Element) {
    const attr = node.attrs.find((a) => a.name === "class")
    if (!attr) return []
    const result: string[] = []
    for (const token of attr.value.split(/\s+/).filter(Boolean)) {
      const reject = () => warnings.push({ code: "unsupported-class", range: attr.range, className: token })
      // Never copy arbitrary JSX, CSS expressions or owner variable references.
      const retained = isPlainArbitraryClass(token) && allowed(token)
      dark.observe("class", token, retained)
      if (retained) result.push(token)
      else reject()
    }
    return result
  }

  function bind(name: string, field: FieldSpec, sample: unknown, style: string, as = "span") {
    scope.fields[name] = field
    scope.sample[name] = sample
    const host = field.kind === "image" ? "KitImage" : field.kind === "richText" ? "RichText" : "Text"
    const tag = host === "Text" ? ` as="${as}"` : ""
    // A row path uses the enclosing map's own index (renderer-binding-rule templatePath).
    const path = scope.row ? `fieldPath={\`primary.${scope.row}[\${index0}].${name}\`}` : `fieldPath="primary.${name}"`
    return `<${host} fields={fields} ${path} ctx={ctx}${tag}${style} />`
  }

  function text(value: string, style = "", as = "span") {
    const count = ++scope.texts
    const name = count > 1 ? `text${count}` : scope.row ? "text" : "intro"
    return bind(name, { kind: "text" }, value, style, as)
  }

  function escapeAttribute(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  }

  // The parsers have already filtered drawing attributes. Wrappers get only
  // inert metadata and mapped classes, never inline styles or pasted behaviour.
  function staticMarkup(node: Element, label?: string, decorative = false): string {
    const tokens = classes(node)
    let props = tokens.length ? ` className="${tokens.join(" ")}"` : ""
    for (const { name, value, range } of node.attrs) {
      if (name === "class") continue
      if (label && !wrapperAttribute.test(name)) {
        warn("unsupported-attribute", range)
        continue
      }
      dark.observe(name, value)
      props += ` ${name}="${escapeAttribute(value)}"`
    }
    const body = label ? linkContent(node.children, label, decorative) : node.children.map(child =>
      child.kind === "element" ? staticMarkup(child) : "").join("")
    const markup = body ? `<${node.tag}${props}>${body}</${node.tag}>` : `<${node.tag}${props} />`
    if (node.tag === "svg") scope.drawn?.push([markup, node.range])
    return markup
  }

  // The link primitive admits no literal text, so decoration such as an arrow
  // keeps its element but drops its characters.
  function linkContent(nodes: TreeNode[], label: string, decorative = false): string {
    return textRuns(nodes).map(child => child.kind === "text"
      ? child.value.trim() && !decorative ? label : ""
      : child.tag === "svg" ? staticMarkup(child)
      : staticMarkup(child, label, decorative || decoration(child))).join("")
  }

  // Only a symbol such as an arrow is decoration; hidden words stay visible text.
  const decoration = (node: TreeNode) => node.kind === "element" &&
    node.attrs.some(attr => attr.name === "aria-hidden" && attr.value === "true") &&
    !/[\p{L}\p{N}]/u.test(visibleText([node]))
  const inertText = (node: TreeNode): boolean => node.kind === "text" ? !node.read
    : node.tag === "svg" || (linkWrappers.has(node.tag) && node.children.every(inertText))

  // A visible label hidden from screen readers, paired with its sr-only
  // alternative, is one label: bind the visible words once, read by everyone.
  // Only when the alternative stays screen-reader-only and the label stays
  // visible at every width; otherwise both keep their own responsive classes.
  const classTokens = (node: TreeNode) => node.kind === "element"
    ? node.attrs.filter(attr => attr.name === "class").flatMap(attr => attr.value.split(/\s+/)) : []
  function pairedLabel(nodes: TreeNode[]): TreeNode[] | undefined {
    const alternatives = nodes.filter(node => node.kind === "element" && classTokens(node).includes("sr-only"))
    const visible = nodes.filter(node => node.kind === "element" && !decoration(node) &&
      node.attrs.some(attr => attr.name === "aria-hidden" && attr.value === "true"))
    if (alternatives.some(node => classTokens(node).some(token => /(?:^|:)!?not-sr-only!?$/.test(token))) ||
      visible.some(node => classTokens(node).some(token => /(?:^|:)!?(?:hidden|invisible|sr-only)!?$/.test(token)))) return
    const [alternative] = alternatives
    if (alternatives.length !== 1 || visible.length !== 1 || alternative?.kind !== "element" ||
      !linkWrappers.has(alternative.tag) || !alternative.children.length ||
      !alternative.children.every(child => child.kind === "text" && !child.read)) return
    return nodes.flatMap(node => node === alternative ? []
      : node === visible[0] && node.kind === "element"
        ? [{ ...node, attrs: node.attrs.filter(attr => attr.name !== "aria-hidden") }]
        : [node])
  }

  function singleLabel(nodes: TreeNode[]) {
    const labels: string[] = []
    function collect(child: TreeNode): boolean {
      if (child.kind === "element")
        return child.tag === "svg" || (linkWrappers.has(child.tag) &&
          (decoration(child) ? child.children.every(inertText) : textRuns(child.children).every(collect)))
      if (child.value.trim()) labels.push(child.value.trim())
      return !child.read && labels.length <= 1
    }
    return nodes.every(collect) ? labels[0] : undefined
  }

  // The words of a heading with its line breaks and the marks that a title holds.
  // Any other child, or a class that is no mark, takes the warned fallback.
  function titleWords(children: TreeNode[], preserve: boolean, around: string[] = []): TitleNode[] | undefined {
    const words: TitleNode[] = []
    for (const child of children) {
      if (child.kind === "text") {
        if (child.read) return
        // A line end in the code is a line break only where the paste shows it.
        const text = preserve ? child.value : child.value.replace(/[\t\n\f\r ]+/g, " ")
        if (text) words.push({ type: "text", text, ...(around.length && { marks: around.map(type => ({ type })) }) })
        continue
      }
      const names = classesOf(child)
      if (child.tag === "br" && !child.children.length) {
        words.push(hidesWords(names) ? { type: "text", text: " " } : { type: "hardBreak" })
      } else {
        const marks = titleMarkTag.test(child.tag) ? marksOf(child.tag, names) : []
        if (!marks.length || names.some(name => !marksOf("", [name]).length)) return
        const inside = titleWords(textRuns(child.children), preserve, [...new Set([...around, ...marks.map(mark => titleMarks[mark])])])
        if (!inside) return
        words.push(...inside)
      }
    }
    return words
  }

  function warnAttributes(nodes: TreeNode[]) {
    for (const node of nodes) if (node.kind === "element") {
      for (const attr of node.attrs) if (attr.name !== "class") warn(attr.warning ?? "unsupported-attribute", attr.range)
      warnAttributes(node.children)
    }
  }

  // Standalone anchors require every ancestor to be an admitted container.
  function containsAnchor(node: TreeNode): boolean {
    return node.kind === "element" && (node.tag === "a" || node.children.some(containsAnchor))
  }

  function containsImage(node: TreeNode): boolean {
    return node.kind === "element" && (node.tag === "img" || node.children.some(containsImage))
  }

  function renderChildren(nodes: TreeNode[], preserve: boolean, inHeading = false) {
    const inline = nodes.some(child => child.kind === "text" && child.value.trim())
    return nodes.map(child => render(child, preserve, inline, inHeading)).join("")
  }

  function render(node: TreeNode, inherited: boolean, inline: boolean, inHeading: boolean): string {
    if (node.kind === "text") {
      if (node.read) warn("unsupported-binding", node.range)
      if (node.value.trim()) return text(node.value)
      // JSX folds literal newlines. A string child survives without an empty field.
      return inherited ? `{${JSON.stringify(node.value)}}` : node.value.replace(/[\t\n\f\r ]+/g, " ")
    }
    const { tag, attrs, range } = node
    const children = textRuns(node.children)
    const heading = headingTag.test(tag)
    if (tag === "svg") return staticMarkup(node)
    const linkable = (tag === "button" && !node.inert) || (tag === "a" && !inline)
    const paired = linkable ? pairedLabel(children) : undefined
    const pairedText = paired && singleLabel(paired)
    const label = pairedText ?? (linkable ? singleLabel(children) : undefined)
    const linkChildren = pairedText ? paired! : children
    const lineBreak = tag === "br" && !inHeading && !children.length
    const emphasis = !inHeading && (tag === "strong" || tag === "em") && !children.some(containsAnchor)
    if (!lineBreak && !emphasis && !label && !containers.has(tag) && !heading && tag !== "img") {
      warn("unsupported-element", range)
      if (tag === "a" && children.some(containsImage)) {
        // Keep the image's sizing and clipping frame, without a destination.
        if (visibleText(children).trim()) warn("card-link", range)
        const frame = { ...node, tag: "span", attrs: attrs.filter(attr => attr.name === "class") }
        return framed(frame, inherited, inline, inHeading)
      }
      // A card that was one big link, or a toggle row, keeps its layout as a
      // plain frame. A styled control with only text becomes plain text, so
      // nothing looks clickable without a destination.
      const control = (tag === "a" || tag === "button") && !inline
      // Check the classes once: each refused class is already one warning.
      const kept = control && !children.some(flowChild) ? classes(node) : []
      if (control && (children.some(flowChild) || kept.some(token => isDisplayClass(token) && !/^!?(?:inline|contents|hidden)/.test(token)))) {
        if (tag === "a" && visibleText(children)) warn("card-link", range)
        const frame = { ...node, tag: "div", inert: undefined, attrs: attrs.filter(attr => attr.name === "class") }
        return framed(frame, inherited, inline, inHeading)
      }
      // An icon-only link or button keeps its inline box, spacing and colour as a
      // plain span, without the styles that would make it look clickable.
      if (control && children.some(child => child.kind === "element") && !visibleText(children) &&
        kept.some(token => isDisplayClass(token) && /^!?inline-(?:block|flex|grid|table)!?$/.test(token))) {
        const value = kept.filter(token => !interactionClass(token)).join(" ")
        const frame = { ...node, tag: "span", inert: undefined,
          attrs: attrs.filter(attr => attr.name === "class").map(attr => ({ ...attr, value })) }
        return framed(frame, inherited, inline, inHeading)
      }
      return renderChildren(children, inherited, inHeading)
    }
    const navLabel = tag === "nav" ? attrs.find(attr => attr.name === "aria-label") : undefined
    // Kept: it restores list meaning for screen readers once list styling is removed.
    const listRole = isList(node) ? attrs.find(attr => attr.name === "role" && attr.value === "list") : undefined
    const dimensions: { width?: string; height?: string } = {}
    for (const attr of attrs) {
      if (tag === "img" && (attr.name === "width" || attr.name === "height") && /^[1-9]\d*$/.test(attr.value.trim())) {
        dimensions[attr.name] = attr.value.trim()
      }
      // Sizing the empty placeholder does not copy these attributes to a real upload.
      if (attr !== navLabel && attr !== listRole && attr.name !== "class" && !(tag === "img" && attr.name === "alt"))
        warn(attr.warning ?? "unsupported-attribute", attr.range)
    }
    const tokens = classes(node)
    const preserve = preservesSpace(tag, tokens, inherited)
    // Keep vertical spacing when a button becomes a link. Create requires
    // identical classes on the anchor and its button fallback.
    if (tag === "button" && tokens.length > 0 && !tokens.some(isDisplayClass)) {
      tokens.push("inline-block")
    }
    const style = tokens.length ? ` className="${tokens.join(" ")}"` : ""
    if (lineBreak) return `<br${style} />`
    if (label) {
      // Named in its own scope. A row link reads the map's row; its coverage is
      // added only when the list is kept (listContent), never by a trial row.
      const name = `link${++scope.links}`
      const pairsWith = `${name}Label`
      const content = linkContent(linkChildren, bind(pairsWith, { kind: "text" }, label, ""))
      scope.fields[name] = { kind: "link", config: { pairsWith } }
      scope.sample[name] = link().default
      if (!scope.row) coverage.push({ path: `primary.${name}`, status: "structural", reason: linkReason })
      const attrs = `blockLinkAttrs(${scope.row ? "item0" : "primary"}.${name}, ctx)`
      const href = tag === "a"
        ? `${attrs}?.href ?? (ctx.previewLinklessButtons ? "#" : void 0)`
        : `${attrs}?.href`
      const props = ["target", "rel", "download"]
        .map(key => `${key}={${attrs}?.${key}}`).join(" ")
      const anchor = `<a${style} href={${href}} ${props}>${content}</a>`
      return tag === "a" ? anchor
        : `{${attrs} ? ${anchor} : <button type="button"${style}>${content}</button>}`
    }
    if (tag === "img") {
      const alt = attrs.find((attr) => attr.name === "alt")?.value ?? ""
      const name = `image${++scope.images}`
      const { width, height } = dimensions
      const attributes = width && height ? ` placeholderSize="${width}x${height}"`
        : width ? ` width="${width}"` : height ? ` height="${height}"` : ""
      const natural = node.sourceSize
        ? ` placeholderNaturalSize="${node.sourceSize.width}x${node.sourceSize.height}"`
        : ""
      const imageStyle = attributes + natural + style
      return bind(name, { kind: "image" }, { ...image().default, alt }, imageStyle)
    }
    const words = heading ? titleWords(children, preserve) : undefined
    if (words?.some(word => word.text?.trim())) {
      warnAttributes(children)
      const first = !scope.row && !blockTitle && !lists
      if (first) blockTitle = range
      const item: ItemHeading = { role: "itemTitle" }
      if (!first) (scope.row ? rowHeadings : itemHeadings).push(item)
      const name = first ? "heading" : !scope.row ? `item${++itemTitles}Title`
        : ++scope.titles > 1 ? `title${scope.titles}` : "title"
      const field: FieldSpec = {
        kind: "richText",
        config: { contract: "title", heading: first ? { role: "blockTitle" } : item },
      }
      const plain = children.length === 1 && children[0]!.kind === "text" ? children[0].value : undefined
      // Settlement can take these prefixes for a serialized document, even in literal pasted text.
      if (plain !== undefined && !/^\s*[[{]/.test(plain) && !words.some(({ text }) => /[\r\n]/.test(text ?? ""))) return bind(name, field, plain, style)
      // The spaces at the ends of a heading in the code are not seen.
      const filled = words.filter(word => word.text?.trim())
      filled[0]!.text = filled[0]!.text!.trimStart()
      filled.at(-1)!.text = filled.at(-1)!.text!.trimEnd()
      const seen = words.slice(words.indexOf(filled[0]!), words.lastIndexOf(filled.at(-1)!) + 1)
      const value = toFieldShape(resolveFieldContract(field.config), JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: seen }] })).value
      scope.display[name] = readFieldText(undefined, value, "title")
      return bind(name, field, value, style)
    }
    const child = children.length === 1 ? children[0] : undefined
    if (child?.kind === "text" && child.value.trim() && !child.read) {
      if (tag === "p" || tag === "span" || tag === "div") return text(child.value, style, tag)
    }
    if (heading) warn("unsupported-heading", range)
    const host = heading ? "div" : tag
    const name = navLabel ? ` aria-label="${escapeAttribute(navLabel.value)}"` : ""
    const content = isList(node) ? listContent(node, preserve, inHeading || heading)
      : renderChildren(children, preserve, inHeading || heading)
    return `<${host}${style}${name}${listRole ? ' role="list"' : ""}>${content}</${host}>`
  }

  // A link or button kept as a plain frame: a list inside it is never folded.
  function framed(frame: Element, inherited: boolean, inline: boolean, inHeading: boolean) {
    controls++
    try {
      return render(frame, inherited, inline, inHeading)
    } finally {
      controls--
    }
  }

  // The shared list fold (fold-lists.ts): a pasted ul or ol of same-shape items
  // becomes one named list of rows, rendered by the scaffold's guarded map.
  // Any other list renders as static markup here, and emitBlockForCreate refuses the paste.
  function listContent(node: Element, preserve: boolean, inHeading: boolean) {
    const fixed = () => {
      lists++
      try {
        return renderChildren(textRuns(node.children), preserve, inHeading)
      } finally {
        lists--
      }
    }
    // Lists inside another list, a heading or a row are never judged on their own.
    if (lists || inHeading || scope.row) return fixed()
    const plan = controls ? fixedInControl(node) : examine(node, preserve)
    if (!plan) return fixed()
    plans.push(plan)
    if (!plan.accepted) return fixed()
    const [first] = plan.rows
    section.fields[plan.name] = { kind: "list", item: { kind: "group", fields: first!.fields }, config: { min: 1 } }
    section.sample[plan.name] = plan.rows.map(row => row.sample)
    // One structural entry per link destination of the row template.
    for (const [key, field] of Object.entries(first!.fields)) if (field.kind === "link")
      coverage.push({ path: `primary.${plan.name}[].${key}`, status: "structural", reason: linkReason })
    const access = `primary.${plan.name}`
    return `{Array.isArray(${access}) && ${access}.map((item0, index0) => (<li key={${rowKey}}${first!.markup.slice("<li".length)}))}`
  }

  function fixedInControl(node: Element): ListPlan | undefined {
    const items = listItems(node, tree.dropped ?? [])
    return items === "empty" ? undefined : { node, accepted: false, reason: "link-or-button" }
  }

  // Render every item as a row with generated names, then keep the list only
  // when every row matches the first. Rows add their warnings exactly once.
  function examine(node: Element, preserve: boolean): ListPlan | undefined {
    const items = listItems(node, tree.dropped ?? [])
    if (items === "empty") return
    if (typeof items === "string") return { node, accepted: false, reason: items }
    if (visibleSeparators(node, items, preserve)) return { node, accepted: false, reason: "separators" }
    const list = `list${plans.filter(plan => plan.accepted).length + 1}`
    const mark = warnings.length
    let lostLink = false
    const drawn: [string, Span][][] = []
    const rows = items.map((item): ListRow => {
      const row: Scope = { fields: {}, sample: {}, display: {}, row: list, texts: 0, images: 0, titles: 0, links: 0, drawn: [] }
      drawn.push(row.drawn!)
      const outer = scope
      scope = row
      try {
        const markup = render(item, preserve, false, false)
        // Every pasted anchor must stay one editable link of the row.
        if (row.links !== anchors(item)) lostLink = true
        return { markup, fields: row.fields, sample: row.sample, display: row.display }
      } finally {
        scope = outer
      }
    })
    // A list that does not fold renders again as static markup, with its own warnings.
    const rowWarnings = warnings.splice(mark)
    let reason: FixedListReason | undefined = lostLink ? "link-or-button" : compareRows(rows)
    // Rows alike except for their drawings keep only the drawings every row shares.
    const differs = reason === "drawings-differ" ? differingDrawings(rows) : []
    const kept = differs.length ? withoutDifferingDrawings(rows, differs) : rows
    if (kept !== rows) reason = compareRows(kept)
    if (reason) return { node, accepted: false, reason }
    warnings.push(...rowWarnings)
    if (kept === rows) return { node, accepted: true, name: list, rows: kept }
    // The one icon message covers what a left-out drawing held, such as an attribute not copied.
    // Drawn in document order, the same positions the strip compared.
    const gone = drawn.flatMap(row => row.filter((_, at) => differs[at]).map(([, range]) => range))
    for (let i = warnings.length - 1; i >= 0; i--) {
      const { start, end } = warnings[i]!.range
      if (gone.some(span => start >= span.start && end <= span.end)) warnings.splice(i, 1)
    }
    warn("list-icons-left-out", node.range)
    return { node, accepted: true, name: list, rows: kept }
  }

  for (const sheet of tree.stylesheets) warn("unsupported-stylesheet", sheet.range)
  const roots = textRuns(tree.roots)
  const single = containmentRoot(roots) !== undefined
  const body = renderChildren(roots, false)
  // An item title points at the block title only when that field exists, even if it comes later.
  if (blockTitle) for (const item of [...itemHeadings, ...rowHeadings]) item.parent = "primary.heading"
  // Literal title text settled as a document is shown by its complete path.
  for (const [key, value] of Object.entries(section.display)) displaySamples[`primary.${key}`] = value
  for (const plan of plans) if (plan.accepted) plan.rows.forEach((row, index) => {
    for (const [key, value] of Object.entries(row.display)) displaySamples[`primary.${plan.name}[${index}].${key}`] = value
  })
  if (!single) warn("section-wrapper", roots[0]?.range ?? { start: 0, end: 0 })
  const original = single ? body : `<section>${body}</section>`
  // A kept class that reads a slot (`data-slot:hidden`) makes the left-out slot name visible.
  if (/className="[^"]*data-\[?slot/.test(original)) warnings.forEach((warning, i) => {
    if (warning.code === "slot-attribute") warnings[i] = { ...warning, code: "removed-attribute" }
  })
  const { rendererBody: adapted, scopeLight } = dark.apply(original)
  // Paint containment keeps fixed, absolute, negative z-index and overflowing art
  // inside the block. It sits on the block's own root, not the [data-block]
  // wrapper, because the page editor draws its selection ring inside that wrapper.
  // A `contents` root makes no box, so it could not carry the containment. A bare
  // one is dropped; one behind a variant becomes `block` at that variant, so a
  // root that `hidden md:contents` shows at a breakpoint is still shown there.
  const rendererBody = adapted.replace(/^<section(?: className="([^"]*)")?/, (_, tokens?: string) => {
    const kept = (tokens ?? "").split(/\s+/).flatMap(token => {
      const contents = /^((?:[^:\s]+:)*)(!?)contents(!?)$/.exec(token)
      return !token ? [] : !contents ? [token]
        : contents[1] ? [`${contents[1]}${contents[2]}block${contents[3]}`] : []
    })
    return `<section className="${[...kept, "contain-paint"].join(" ")}"`
  })
  // Keep defaults on the wrapper so utilities on the pasted element win.
  const uses = [{ tag: "section", range: roots[0]?.range ?? { start: 0, end: 0 } }]
  const baseFont = `--${type}-base-font`
  const baseText = `--${type}-base-text`
  const baseBackground = `--${type}-base-background`
  const replacements: Replacement[] = [
    { name: baseFont, pastedClass: "stock Tailwind font", stock: theme.get("--font-sans")!, site: "--font-sans", uses },
    { name: baseText, pastedClass: "stock black text", stock: theme.get("--color-black")!, site: "inherit", uses },
    { name: baseBackground, pastedClass: "stock white background", stock: theme.get("--color-white")!, site: "transparent", uses },
  ]
  function styleFile(site: boolean) {
    const wrapper = `[data-block="${type}"]`
    const lines = ["  --public-block-padding: 0;", "  --block-border-colour: currentColor;"]
    for (const { name, site: role, stock } of replacements) {
      if (site && (role === "inherit" || role === "transparent")) continue
      lines.push(`  ${name}: ${site ? `var(${role})` : stock};`)
    }
    lines.push(`  font-family: var(${baseFont});`)
    if (!site) {
      if (scopeLight) lines.push("}", `${wrapper}:not(:where(.dark *)) {`)
      lines.push("  color-scheme: light;")
      for (const token of lightColours) lines.push(`  --${token}: var(--fc-light-${token});`)
      lines.push(`  color: var(${baseText});`, `  background-color: var(${baseBackground});`)
    }
    return `${wrapper} {\n${lines.join("\n")}\n}\n`
  }
  const spec: BlockSpec = {
    type, label: name.label, description: name.label, icon: "Layers", group: "misc",
    primary: { kind: "group", fields }, preview: { primary },
    ...(coverage.length ? { coverage } : {}),
  }
  warnings.sort((a, b) => a.range.start - b.range.start)
  // parse5 recovers content after the inner closer that the author meant to hide.
  if (tree.warnings.some(({ code }) => code === "nested-comment")) {
    return {
      spec: { ...spec, primary: { ...spec.primary, fields: {} }, preview: { primary: {} } },
      rendererBody: "", asPasted: "", siteStyles: "", replacements: [], warnings, displaySamples: {},
      analysis: { lists: plans, blockTitle },
    }
  }
  return {
    spec, rendererBody, asPasted: styleFile(false), siteStyles: styleFile(true),
    replacements, warnings, displaySamples, analysis: { lists: plans, blockTitle },
  }
}

const cannotAdapt = fromCodeCannotAdapt
/** The refusals of an HTML paste before its conversion (paste-refusal.ts). */
export const pasteRefusals = {
  "code.siteHeaderOrFooter": "This is a site header or footer, not a block. Paste or describe one page section.",
  "code.onlyTable": "Tables can't be copied yet.",
  "code.mostlyForm": "Forms can't be copied yet.",
  "code.severalBlocks": "Please paste one block at a time.",
  "code.noTailwind": "This section can't be copied. Use Snapshot instead.",
} as const
/** AI failed or took too long. The paste is kept. */
export const noAnswer = "AI did not answer. Try again."
const formField = "This section has a form field. From code cannot make forms yet."
// A pasted ul or ol that does not fold refuses the whole paste (owner 2026-12-21), by cause.
const listRefusal = {
  nested: { message: "From code can't convert nested lists.", key: "code.nestedList" },
  mixed: { message: "From code can't convert a list whose items have different structures. Split it into separate lists.",
    key: "code.mixedList" },
  other: { message: cannotAdapt, key: "code.cannotAdapt" },
} as const
const outOfFlow = "The outer element of this section is fixed or absolute, so the block would have no height. Remove that position and paste again."
// The only paste ceiling is what the server can receive (lib/server-action-body-limit.ts).
export const syntaxWarning = "Check the syntax of this section before creating the block."
export const sizeWarning = "This section is too large to send to the server. Paste a smaller section."

const slugOf = (name: string) => name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
/** Whether a name gives its block a code name. One in Japanese, Arabic, Russian or Greek has no letter for it. */
export const hasCodeName = (name: string) => /[a-z]/.test(slugOf(name))
/** Without such a letter it is `section`, with the numbers of the name: `section-2`. */
const codeName = (name: string) => hasCodeName(name) ? slugOf(name) : `section-${slugOf(name)}`.replace(/-$/, "")
export function checkBlockName(input: string, suppliedType?: string) {
  const label = input.trim()
  if (label.length > BLOCK_NAME_LIMIT)
    return invalidName(`Invalid block operation: label must be ${BLOCK_NAME_LIMIT} characters or less`,
      { key: "code.labelLimit", values: { limit: BLOCK_NAME_LIMIT } })
  const type = suppliedType ?? codeName(label)
  if (toCamel(type).length > CODE_NAME_LIMIT)
    return invalidName(`Invalid block operation: code name must be ${CODE_NAME_LIMIT} characters or less`,
      { key: "code.nameLimit", values: { limit: CODE_NAME_LIMIT } })
  return { label, type: type.trim() }
}

function invalidName(reason: string, reasonInfo: Reason) {
  return refusedBlock("invalid-spec", reason, reasonInfo)
}

/** A refusal before any conversion: no code, no fields and no sample. */
export function refusedBlock(code: string, reason: string, reasonInfo: Reason) {
  const spec: BlockSpec = {
    type: "", label: "", description: "", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: {} }, preview: { primary: {} },
  }
  const warnings: (Warning & { reasonInfo: Reason })[] = [{ code, range: { start: 0, end: 0 }, message: reason, reasonInfo }]
  return { spec, rendererBody: "", asPasted: "", siteStyles: "", replacements: [], warnings, creatable: false, reason }
}

/** Use this entry point before offering Create. The dry run never writes files. */
export async function emitBlockForCreate(
  tree: BlockTree, identity: Pick<BlockSpec, "label" | "type">, root = process.cwd(),
) {
  const output = emitBlock(tree, identity)
  if ("reason" in output) return output
  const { rendererBody, warnings } = output
  const syntax = tree.warnings.find(isSyntaxError)
  const oversized = tree.warnings.find(({ code }) => code === "paste-over-budget")
  const first = tree.roots[0]?.range.start
  const last = tree.roots.at(-1)?.range.end
  const form = tree.warnings.find(({ code }) => code === "form-mostly") ??
    tree.warnings.find(({ code }) => code === "form-loose")
  // Rows mapped from data are never expanded, so their omission refuses wherever it is.
  // A loose field or a section that is mostly a form keeps its more specific reason over
  // every generic refusal, with its range, sentence and key, also when nothing is kept.
  const mapped = form ? undefined : tree.warnings.find(({ code }) => code === "mapped-rows-left-out")
  const unsupported = form ? undefined : mapped ?? tree.warnings.find(({ code, range }) =>
    code === "not-yet-supported" && (first === undefined || (range.start <= first && range.end >= last!)))
  // A root taken out of the page flow leaves the contained block with no height.
  // A pseudo-element variant (`before:absolute`) places only the decoration.
  const pseudo = new RegExp(`(?:^|:)(?:${pseudoElements}):`)
  const positioned = (token: string) => /^(?:[^:\s]+:)*!?(?:fixed|absolute)!?$/.test(token)
  const tokens = (node: TreeNode) => node.kind === "text" ? []
    : node.attrs.filter(attr => attr.name === "class").flatMap(attr => attr.value.split(/\s+/)).filter(Boolean)
  const style = (node: TreeNode) => node.kind === "text" ? ""
    : node.attrs.filter(attr => attr.name === "style").map(attr => attr.value).join(";")
  const floating = tree.roots.some(node => node.kind === "element") && tree.roots.every(node =>
    node.kind === "text" ? !node.value.trim() : tokens(node).some(token => positioned(token) && !pseudo.test(token)))
  // The block's root carries paint containment, which keeps fixed, absolute, negative
  // z-index and overflowing art inside the block. The wrapper emitBlock adds holds it.
  // A lone pasted section is kept only when the classes written on it leave a box that
  // holds it, whatever the section contains. A containment set by an inline style or
  // an arbitrary property is dropped with them, so the root is refused as before.
  const section = containmentRoot(textRuns(tree.roots))
  const rootClasses = /^<section className="([^"]*)"/.exec(rendererBody)?.[1]
  const escaping = section !== undefined && (rootClasses === undefined || !holdsPaintContainment(rootClasses) ||
    /(?:^|;)\s*contain\s*:/i.test(style(section)) ||
    tokens(section).some(token => /^(?:[^:\s]+:)*!?\[contain:[^\]]*\]!?$/.test(token)))
  const empty = !Object.keys(output.spec.primary.fields).length &&
    !rendererBody.replace(/^<section[^>]*>|<\/section>$/g, "").trim()
  const formMessage = form?.code === "form-loose" ? formField : pasteRefusals["code.mostlyForm"]
  // The one place the list rule is checked: no pasted ul or ol reaches the block unless it was folded.
  const list = refusedList(tree.roots, output.analysis.lists)
  const listText = list && listRefusal[list.cause]
  if (oversized || syntax || unsupported || form || list || floating || escaping || empty) {
    const at = oversized ?? syntax ?? unsupported ?? form ?? list?.node ?? tree.warnings[0]
    const message = oversized ? sizeWarning
      : syntax ? syntaxWarning
      : unsupported ? cannotAdapt : form ? formMessage : listText ? listText.message : floating ? outOfFlow : cannotAdapt
    const reasonInfo: Reason = oversized ? { key: "code.pasteLimit" }
      : { key: syntax ? "code.syntax" : unsupported ? "code.cannotAdapt"
        : form ? form.code === "form-loose" ? "code.formField" : "code.mostlyForm"
        : listText ? listText.key : floating ? "code.outOfFlow" : "code.cannotAdapt" }
    if (oversized) warnings.length = 0
    // The refusal already points at these rows; a second line would repeat it.
    if (mapped && at === mapped) warnings.splice(warnings.indexOf(mapped), 1)
    warnings.unshift({ code: "cannot-adapt", range: at?.range ?? tree.roots[0]?.range ?? { start: 0, end: 0 }, message, reasonInfo })
    return { ...output, creatable: false, reason: message }
  }
  let spec: BlockSpec
  try {
    // Validate the supplied identity, before the safe CSS prefix can mask a bad type.
    spec = parseBlockSpecJson(JSON.stringify({ ...output.spec, type: identity.type }))
  } catch (error) {
    const message = error instanceof Error ? error.message : "Check the block name."
    const reasonInfo: Reason = error instanceof Error ? diagnostic(message) : { key: "code.checkName" }
    warnings.unshift({ code: "invalid-spec", range: tree.roots[0]?.range ?? { start: 0, end: 0 }, message, reasonInfo })
    return { ...output, creatable: false, reason: message }
  }
  const range = tree.roots[0]?.range ?? { start: 0, end: 0 }
  let refusal: string | undefined
  function refuse(code: string, reason: string, reasonInfo = diagnostic(reason)) {
    refusal ??= reason
    warnings.push({ code, range, reasonInfo, message: `Create will refuse this block. ${reason}` })
  }

  try {
    assertSiteBlockWritable(spec.type, root, true)
    for (const path of await findBlockCreationReferenceConflicts(spec.type, root))
      refuse("reference-conflict", `A source reference already exists at ${path}.`,
        { key: "code.referenceExists", values: { path } })
    // Includes canonicalization, body limits, safety, bindings and sample admission.
    const dry = await previewBlockSpecPersistence(spec, { rendererBody, root })
    output.rendererBody = dry.rendererBody ?? rendererBody
    // Preview runs, and Create saves, only the forms this converter writes.
    if (fromCodeRendererFailure(output.rendererBody, spec.primary.fields))
      refuse("cannot-adapt", cannotAdapt, { key: "code.cannotAdapt" })
    for (const conflict of dry.conflicts) refuse("block-conflict", conflict)

    const { rendererSource } = scaffoldBlock(settleBlockSpecPreview(spec), {
      customRendererBody: dry.rendererBody ?? rendererBody, root,
    })
    for (const failure of lintRendererSourceText(rendererSource).failures)
      refuse("renderer-lint", failure)
    for (const [look, css] of [["As pasted", output.asPasted], ["Site styles", output.siteStyles]]) {
      const names = new Set<string>()
      walkCss(scanCss(css).nodes, (node) => {
        if (node.kind === "declaration") names.add(node.property)
      })
      for (const missing of undefinedRendererNames(rendererSource, names, root)) {
        const match = /^(.+) uses (.+) but the block's style values do not set it$/.exec(missing)
        refuse("undefined-renderer-name", `${look} — ${missing}`, match ? {
          key: look === "As pasted" ? "code.missingPasted" : "code.missingSite",
          values: { className: match[1], name: match[2] },
        } : diagnostic(`${look} — ${missing}`))
      }
    }
  } catch (error) {
    const code = error instanceof BlockAdmissionError ? error.causeCode ?? error.rule
      : error instanceof Error && "code" in error && typeof error.code === "string" ? error.code
      : "create-refused"
    if (!(error instanceof Error)) refuse(code, "The block could not be checked.", { key: "code.checkFailed" })
    else for (const reason of error.message.split("\n")) refuse(code, reason)
  }
  warnings.sort((a, b) => a.range.start - b.range.start)
  return { ...output, creatable: refusal === undefined, reason: refusal }
}
