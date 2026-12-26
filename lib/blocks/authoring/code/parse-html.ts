import { defaultTreeAdapter, parseFragment, Parser, type DefaultTreeAdapterTypes as D, type Token } from "parse5"
import { drawing } from "./drawing"
import { imageSourceSize, parseWithoutComments, type Attribute, type BlockTree, type Span, type TreeNode } from "./tree"
import { emptyControl, finishInitial, staticAttrs, staticHost } from "./initial-view"
import { behaviourButton, clickName, closedAttrs, closedPart, finishParts, looseControl, removedPart, visibleText } from "./parts"

const names = (value: string) => new Set(value.split(" "))
const hosts = names("a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr")
const voids = names("area base br col embed hr img input link meta param source track wbr")
const optional = names("html head body li dt dd p rt rp optgroup option colgroup thead tbody tfoot tr td th")
const rawText = names("script style title textarea xmp iframe noembed noframes noscript")
const blocked = names("script iframe object embed template noscript noembed noframes xmp plaintext math link meta base input source track audio video")
const literals = names("id class title style lang dir role alt width height colspan rowspan scope headers datetime open start reversed value type")

/** Internal inert data only. CSS and inline style still need downstream validation.
 * `closed`: a part that the page keeps closed stays, with the class that keeps it closed. Without it, such a part is left out. */
export function parseBlockHtml(source: string, mode?: "initial", closed?: "kept"): BlockTree {
  return parseWithoutComments(source, mode, (source, mode, comments) => parse(source, mode, comments, closed))
}

function parse(source: string, mode?: "initial", comments?: Span[], kept?: "kept"): BlockTree {
  const result: BlockTree = { roots: [], stylesheets: [], warnings: [] }
  const range = (loc: Pick<Token.Location, "startOffset" | "endOffset">): Span => {
    const start = Math.max(0, Math.min(source.length, loc.startOffset))
    return { start, end: Math.max(start, Math.min(source.length, loc.endOffset)) }
  }
  const seen = new Set<string>()
  const warningKey = (code: string, at: Span) => `${code}:${at.start}:${at.end}`
  const coalesced = new Set<string>()
  const warn = (code: string, at: Span) => {
    const key = warningKey(code, at)
    if (!seen.has(key)) { seen.add(key); result.warnings.push({ code, range: at }) }
  }
  const starts = new Map<number, D.Element>()
  const fragment = parseFragment(source, {
    sourceCodeLocationInfo: true,
    treeAdapter: {
      ...defaultTreeAdapter,
      setNodeSourceCodeLocation(node, loc) {
        // Reconstruction copies an earlier token's location. Ownership follows
        // creation order, not the final tree order after adoption/foster parenting.
        if (loc?.startTag && defaultTreeAdapter.isElementNode(node) && !starts.has(loc.startTag.startOffset)) {
          starts.set(loc.startTag.startOffset, node)
        }
        defaultTreeAdapter.setNodeSourceCodeLocation(node, loc)
      },
    },
    onParseError: (error) => warn(error.code, range(error)),
  })
  const closed = new Set<number>()
  const templateClosers = new Map<number, Span>()
  const inspect = (nodes: D.ChildNode[], templateCloser?: Span) => {
    for (const node of nodes) {
      if (!("tagName" in node)) continue
      const loc = node.sourceCodeLocation
      if (loc?.startTag && starts.get(loc.startTag.startOffset) === node && templateCloser) templateClosers.set(loc.startTag.startOffset, templateCloser)
      if (loc?.startTag && loc.endTag) closed.add(loc.endTag.startOffset)
      inspect(node.childNodes, templateCloser)
      if ("content" in node) inspect((node as D.Template).content.childNodes, loc?.endTag ? range(loc.endTag) : templateCloser)
    }
  }
  inspect(fragment.childNodes)
  // parseFragment has no token hook. A second parse5 fragment pass observes tokens
  // with the same tree-construction/raw-text rules, without a second HTML grammar.
  // This internal API is pinned to 8.1.1; no global prototypes are changed.
  const observer = Parser.getFragmentParser<D.DefaultTreeAdapterMap>(null, { sourceCodeLocationInfo: true })
  const startTag = observer.onStartTag.bind(observer)
  const endTag = observer.onEndTag.bind(observer)
  observer.onStartTag = (token) => {
    startTag(token)
    const loc = token.location
    const node = loc && starts.get(loc.startOffset)
    if (loc && node && !node.sourceCodeLocation?.endTag && !voids.has(token.tagName) &&
        !optional.has(token.tagName) && !token.ackSelfClosing) {
      warn("missing-end-tag", range(loc))
      // These recovery errors describe the same missing closer. Keep the
      // authored opening as its diagnostic location; retain other parse errors.
      if (rawText.has(token.tagName)) {
        coalesced.add(warningKey("eof-in-element-that-can-contain-only-text", { start: source.length, end: source.length }))
      }
      const templateCloser = templateClosers.get(loc.startOffset)
      if (templateCloser) coalesced.add(warningKey("closing-of-element-with-open-child-elements", templateCloser))
    }
  }
  observer.onEndTag = (token) => {
    if (token.location && !closed.has(token.location.startOffset)) warn("stray-end-tag", range(token.location))
    endTag(token)
  }
  observer.tokenizer.write(source, true)
  result.warnings = result.warnings.filter(({ code, range: at }) => !coalesced.has(warningKey(code, at)))
  let formText = ""
  const text = (node: D.ChildNode): string => "value" in node ? node.value
    : "childNodes" in node ? node.childNodes.map(text).join(" ") : ""
  const project = (nodes: D.ChildNode[], host: Span, inForm = false, inClosed = false): TreeNode[] => {
    const output: TreeNode[] = []
    for (const node of nodes) {
      let at = node.sourceCodeLocation ? range(node.sourceCodeLocation) : host
      if ("value" in node) { output.push({ kind: "text", value: node.value, range: at }); continue }
      if (node.nodeName === "#comment" && node.sourceCodeLocation &&
          source.startsWith("<!--", at.start) && source.endsWith("-->", at.end)) comments?.push(at)
      if (!("tagName" in node)) continue
      const loc = node.sourceCodeLocation
      const implied = !loc?.startTag || starts.get(loc.startTag.startOffset) !== node
      if (implied) at = host
      const original = node.tagName
      const flag = (name: string) => node.attrs.find(attr => attr.name === name && !attr.namespace)?.value
      const opening = loc?.startTag ? range(loc.startTag) : at
      const closed = !mode && closedPart(original, flag)
      const behaviour = !mode && behaviourButton(original, flag)
      if (!mode) {
        // Leave out what a visitor cannot see before a script opens it.
        if (closed && !kept) { warn("hidden-part", opening); output.push(removedPart(at)); continue }
        // A whole form goes with its labels, options and actions; a loose field cannot be separated.
        if (original === "form") { warn("form-left-out", opening); formText += text(node); output.push(removedPart(at)); continue }
        if (looseControl(original, flag)) warn("form-loose", opening)
      }
      // A closed part that no block has as a tag, such as a dialog, is a div. So are the custom elements in it.
      const box = !hosts.has(original) && node.namespaceURI === "http://www.w3.org/1999/xhtml" &&
        (closed ? ![blocked, voids, rawText].some(names => names.has(original)) : inClosed && original.includes("-"))
      // The label of a field is cut before (`takeOut`). One that is left is a title, such as that of a group of links.
      const title = kept && original === "label" && flag("for") === undefined
      const tag = mode ? staticHost(original) : box ? "div" : title ? "span" : original
      const form = inForm || original === "form"
      if (mode && tag !== original) warn(original === "form" ? "static-form" : "static-control", loc?.startTag ? range(loc.startTag) : at)
      if (tag === "style" && node.namespaceURI === "http://www.w3.org/1999/xhtml") {
        const contentRange = range({ startOffset: loc?.startTag?.endOffset ?? at.start, endOffset: loc?.endTag?.startOffset ?? at.end })
        result.stylesheets.push({ css: source.slice(contentRange.start, contentRange.end), range: at, contentRange })
        continue
      }
      if (tag === "svg" && node.namespaceURI === "http://www.w3.org/2000/svg") {
        output.push(...drawing<D.ChildNode>(node, child => {
          if (!("tagName" in child)) {
            if ("value" in child && child.value.trim())
              warn("removed-element", child.sourceCodeLocation ? range(child.sourceCodeLocation) : at)
            return
          }
          const pos = child.sourceCodeLocation
          if (!pos?.startTag) return
          if (child === node && !pos.endTag) {
            warn("removed-element", range(pos.startTag))
            return
          }
          return {
            tag: child.tagName, range: range(pos), children: child.childNodes,
            attrs: child.attrs.map(({ prefix, name, value }) => ({
              name: prefix ? `${prefix}:${name}` : name, value,
              range: range(pos.attrs?.[name.toLowerCase()] ?? pos),
            })),
          }
        }, warn))
        continue
      }
      if (blocked.has(tag) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") {
        warn("removed-element", loc?.startTag ? range(loc.startTag) : at); continue
      }
      const children = mode && emptyControl(original) ? [] : project(node.childNodes, at, form, inClosed || closed)
      // A menu or toggle button with only an icon does nothing once its target is gone.
      if (behaviour && !visibleText(children)) { warn("hidden-part", opening); output.push(removedPart(at)); continue }
      if (!hosts.has(tag) || (inForm && tag === "button")) { warn("removed-host", loc?.startTag ? range(loc.startTag) : at); output.push(...children); continue }
      const attrs: Attribute[] = []
      for (const attr of node.attrs) {
        const name = attr.name
        const attrLoc = loc?.attrs?.[attr.prefix ? `${attr.prefix}:${name}` : name]
        const attrRange = attrLoc && !implied ? range(attrLoc) : at
        let keep = !attr.namespace && (literals.has(name) || /^(aria|data)-[\w-]+$/.test(name))
        if (name === "name" && tag === "details" && !mode) keep = true
        if (name === "href" && tag === "a" && !attr.namespace) {
          const normalized = attr.value.replace(/[\u0000-\u0020\u007f-\u009f]/g, "")
          keep = !/^[^/?#]*:/.test(normalized) || /^(https?|mailto|tel):/i.test(normalized)
        }
        if (mode && (form || tag !== original) && !staticAttrs([{ name, value: attr.value, range: attrRange }]).length) keep = false
        if (keep) attrs.push({ name, value: attr.value, range: attrRange })
        else warn("removed-attribute", attrLoc ? range(attrLoc) : at)
      }
      const src = !mode && tag === "img" && node.attrs.find(attr => attr.name === "src" && !attr.namespace)
      output.push({ kind: "element", tag, children, range: at, implied: implied || (!!mode && tag !== original),
        attrs: closed ? closedAttrs(attrs, { name: "class", value: "", range: at }) : attrs,
        ...(src && imageSourceSize(src.value)), ...(behaviour && { inert: true as const }),
        ...(!mode && tag === "button" && node.attrs.some(({ name }) => clickName.test(name)) && { clicks: true as const }) })
    }
    return output
  }
  result.roots = project(fragment.childNodes, { start: 0, end: source.length })
  if (!mode) finishParts(result, formText, warn)
  const boundarySpace = (node: TreeNode | undefined) => node?.kind === "text" && /^[\t\n\f\r ]*$/.test(node.value)
  while (boundarySpace(result.roots[0])) result.roots.shift()
  while (boundarySpace(result.roots.at(-1))) result.roots.pop()
  if (mode) finishInitial(result, warn)
  result.warnings.sort((a, b) => a.range.start - b.range.start || a.range.end - b.range.end || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
  return result
}
