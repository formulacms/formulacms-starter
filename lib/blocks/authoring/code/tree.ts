import { ErrorCodes } from "parse5"

export type Span = { start: number; end: number }
export type Attribute = { name: string; value: string; range: Span; warning?: "not-yet-supported" }
export type TreeNode =
  | { kind: "text"; value: string; range: Span; read?: { binding: Span; path: string[] } }
  | { kind: "element"; tag: string; attrs: Attribute[]; children: TreeNode[];
      range: Span; implied: boolean; sourceSize?: { width: string; height: string }
      /** A button that acts on the page (toggle, menu, submit). It never becomes a link. */
      inert?: true
      /** A button with a click of its own, or one that a script of the paste reaches. A block has no script. */
      clicks?: true }

// Keep only the intrinsic size encoded by the placeholder service. The
// address itself is still dropped and warned about, and is never fetched.
export function imageSourceSize(src: string) {
  const size = /^https?:\/\/(?:dummyimage\.com|placehold\.co)\/([1-9]\d*)x([1-9]\d*)(?:[/?#.]|$)/i.exec(src)
    ?? /^https?:\/\/picsum\.photos\/([1-9]\d*)\/([1-9]\d*)(?:[/?#.]|$)/i.exec(src)
  if (size) return { sourceSize: { width: size[1], height: size[2] } }
  if (/^https?:\/\/images\.unsplash\.com\//i.test(src)) {
    const params = new URL(src).searchParams
    const width = params.get("w")
    const height = params.get("h")
    if (width && height && /^[1-9]\d*$/.test(width) && /^[1-9]\d*$/.test(height))
      return { sourceSize: { width, height } }
  }
  return {}
}

export type BlockTree = {
  roots: TreeNode[]
  stylesheets: { css: string; range: Span; contentRange: Span }[]
  warnings: { code: string; range: Span }[]
  /** JSX children left out of `roots` (expressions, components), apart from attribute diagnostics. */
  dropped?: Span[]
}

// Static ancestors emitted around content, including standalone links.
export const containers = new Set(["section", "div", "article", "aside", "header", "footer",
  "main", "nav", "ul", "li", "ol", "figure", "figcaption", "p", "span", "pre",
  "dl", "dt", "dd", "blockquote", "address", "time", "small"])

// Static, non-interactive descendants of a single-label link or button.
export const linkWrappers = new Set((
  "abbr address article aside b bdi bdo blockquote br caption cite code colgroup data dd del div dl dt em " +
  "figcaption figure footer header hr i ins kbd li main mark nav ol p pre q rp rt ruby s " +
  "samp section small span strong sub sup table tbody td tfoot th thead time tr u ul var wbr"
).split(" "))
export const wrapperAttribute = /^(?:id|title|lang|dir|role|(?:aria|data)-[\w-]+)$/

const htmlErrors = new Set<string>(Object.values(ErrorCodes))
export function isSyntaxError({ code }: { code: string }) {
  return code.startsWith("syntax-") || code === "missing-end-tag" ||
    code === "stray-end-tag" || htmlErrors.has(code)
}

// Delete only parser-confirmed comments before JSX folding or HTML newline handling.
// Parse at most twice, keeping an original source offset for each surviving character.
export function parseWithoutComments(source: string, mode: "initial" | undefined,
  parse: (source: string, mode?: "initial", comments?: Span[]) => BlockTree,
): BlockTree {
  if (mode) return parse(source, mode)
  const comments: Span[] = []
  const original = parse(source, mode, comments)
  if (!comments.length || original.warnings.some(isSyntaxError)) return original

  const removed = new Uint8Array(source.length)
  for (const { start, end } of comments) removed.fill(1, start, end)
  const offsets: number[] = []
  for (let i = 0; i < source.length; i++) if (!removed[i]) offsets.push(i)
  const tree = parse(offsets.map(i => source[i]).join(""))
  offsets.push(source.length)

  const toOriginalSpan = ({ start, end }: Span): Span => ({
    start: offsets[start], end: end > start ? offsets[end - 1] + 1 : offsets[start],
  })
  function visit(nodes: TreeNode[]) {
    for (const [i, node] of nodes.entries()) {
      const next = nodes[i + 1]
      const { end } = node.range
      node.range = toOriginalSpan(node.range)
      // Keep contiguous JSX literals contiguous for textRuns.
      if (node.kind === "text" && next?.kind === "text" && next.range.start === end)
        node.range.end = offsets[end]
      if (node.kind === "element") {
        for (const attr of node.attrs) attr.range = toOriginalSpan(attr.range)
        visit(node.children)
      }
    }
  }
  visit(tree.roots)
  for (const warning of tree.warnings) warning.range = toOriginalSpan(warning.range)
  tree.dropped = tree.dropped?.map(toOriginalSpan)
  for (const sheet of tree.stylesheets) {
    sheet.range = toOriginalSpan(sheet.range)
    sheet.contentRange = toOriginalSpan(sheet.contentRange)
  }
  return tree
}

export const display = /^(?:(?:inline-)?(?:block|flex|grid|table)|inline|flow-root|list-item|contents|hidden|table-(?:caption|cell|column|row|header|footer).*)$/
/** A class for a part of the tag, or for a tag inside it. */
const elsewhere = /(?:^|:)(?:\*|\[&[^\]]*[_>+~]|(?:before|after|backdrop|placeholder|file|marker|selection|first-letter|first-line):)/

/** Hides a tag also beside another display class. */
const stayHidden = /^(?:!hidden|hidden!)$/

/** The classes of a part that the page keeps closed, with `hidden`. Another display, such as `lg:flex`, would open it: then it is `hidden!`. */
export function closedClasses(list = ""): string {
  const classes = list.split(/\s+/).filter(Boolean)
  const opens = classes.some(token => { const name = token.replaceAll("!", "").slice(token.lastIndexOf(":") + 1); return name !== "hidden" && !elsewhere.test(token) && display.test(name) })
  return (classes.some(token => stayHidden.test(token)) || (!opens && classes.includes("hidden")) ? classes
    : [...classes.filter(token => token !== "hidden"), opens ? "hidden!" : "hidden"]).join(" ")
}

/** Whether this class hides the tag at some width or in some state, or shows a tag there that another of these classes hides. */
export function setsSight(name: string, classes: readonly string[]): boolean {
  const bare = (token: string) => token.replaceAll("!", "").slice(token.replaceAll("!", "").lastIndexOf(":") + 1)
  const hides = (token: string) => /^(?:hidden|invisible|sr-only)$/.test(bare(token))
  return hides(name) || (classes.some(hides) && (display.test(bare(name)) || /^(?:visible|not-sr-only)$/.test(bare(name))))
}

/** Whether the classes of a tag hide its words from the eye at every width of the screen and in every state. */
export function hidesWords(classes: readonly string[]): boolean {
  const own = classes.filter(token => !elsewhere.test(token)).map(token => token.replaceAll("!", "").replace(/\[(?:display|visibility):([\w-]+)\]$/, "$1"))
  const names = own.map(token => token.slice(token.lastIndexOf(":") + 1))
  return classes.some(token => stayHidden.test(token)) || (own.includes("sr-only") && !names.includes("not-sr-only")) || (own.includes("invisible") && !names.includes("visible")) ||
    (own.includes("hidden") && !names.some(name => name !== "hidden" && display.test(name)))
}
