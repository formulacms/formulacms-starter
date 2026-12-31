import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import { hasRule, readCss } from "./css-tools"
import { isReactPaste } from "./is-react-paste"

/** A text that a browser reads as rules from its first letter to its last. A tag before a brace, such as `<script> if (a) {`, is no rule. */
function isCss(text: string) {
  try {
    const css = readCss(text)
    let hasTag = false
    css.walkRules(({ selector }) => { if (selector.includes("<")) hasTag = true })
    return !hasTag && hasRule(css) && css.nodes.every(({ type }) => type !== "decl")
  } catch {
    return false
  }
}

/** Puts CSS that stands beside the HTML, as two files copied one after the other, in a style element. Any other paste comes back as it is. */
export function withLooseCss(paste: string): string {
  if (!paste.includes("{") || !paste.includes("<")) return paste
  const page: D.ParentNode = /<body[\s>]/i.test(paste) ? parse(paste, { sourceCodeLocationInfo: true }) : parseFragment(paste, { sourceCodeLocationInfo: true })
  const html = page.childNodes.find(node => node.nodeName === "html"), body = html && "childNodes" in html ? html.childNodes.find(node => node.nodeName === "body") : undefined
  const nodes = (body && "childNodes" in body ? body : page).childNodes, ends = [paste.length, ...nodes.map(node => node.sourceCodeLocation?.endOffset ?? 0).reverse()]
  let text = "", done = 0
  for (const node of nodes) {
    const start = node.sourceCodeLocation?.startOffset ?? 0
    if (!("value" in node) || !node.value.trim() || start < done) continue
    // A picture such as `url("data:image/svg+xml,<svg …>")` looks like a tag to the reader of HTML, so CSS goes on for as long as it is CSS.
    const end = ends.find(end => end > start && isCss(paste.slice(start, end)))
    if (!end) continue
    text += `${paste.slice(done, start)}<style>\n${paste.slice(start, end).trim()}\n</style>\n`
    done = end
  }
  text += paste.slice(done)
  // The code of a component has braces of its own.
  return text === paste || isReactPaste(text) ? paste : text
}
