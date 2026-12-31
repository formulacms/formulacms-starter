import { flat, type PastedSvg } from "./content-list"
import { changedSign, packageSign } from "./pasted-icon"
import type { TreeNode } from "./tree"

const voids = new Set(["br", "col", "hr", "img", "wbr"])
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
/** `strokeWidth` is `stroke-width` in HTML. Only two names of a drawing keep their capital. */
const svgName = (name: string) => /^(?:viewBox|preserveAspectRatio)$/.test(name) ? name : name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

/**
 * The tree of a React paste as plain HTML, for AI to read. Every word and value is escaped, and every name comes from the
 * lists of the reader, so nothing of the paste can become a tag, an attribute or a script. A line breaks inside a tag only,
 * where it is no space for the eye. The content list is never made from this text.
 */
export function writeHtml(roots: readonly TreeNode[], svgOf: (node: TreeNode) => PastedSvg | undefined): string {
  const write = (nodes: readonly TreeNode[]): string => {
    const inText = nodes.some(node => node.kind === "text" && /\S/.test(node.value))
    return nodes.map(node => {
      if (node.kind === "text") return escaped(node.value)
      const { tag, children, sourceSize, clicks } = node
      const svg = svgOf(node)
      const attrs = new Map(node.attrs.map(({ name, value }) => [svg ? svgName(name) : name, value]))
      for (const { name, value } of svg?.attrs ?? []) if (/^(?:class|style|id|role|viewBox|width|height|(?:aria|data)-.+)$/.test(name)) attrs.set(name, value)
      // The size of an icon of a package is its width and its height.
      const size = svg && !svg.size && svg.attrs.find(({ name }) => name === "size")?.value
      for (const side of ["width", "height"]) if (size && !attrs.has(side)) attrs.set(side, size)
      // An address is no content. One that only says the size of the picture keeps saying it.
      if (sourceSize) attrs.set("src", `https://placehold.co/${sourceSize.width}x${sourceSize.height}`)
      if (clicks) attrs.set("onclick", "")
      const written = [...attrs].map(([name, value]) => ` ${name}${value && `="${escaped(value)}"`}`).join("")
      // The shapes of an icon of a package are not in the paste, some shapes of a drawing cannot be kept, and some lose an attribute: a sign for each.
      const more = !svg ? "" : svg.size === undefined ? packageSign : svg.size !== flat([node]).length ? "<defs></defs>" : svg.changed ? changedSign : ""
      return `<${tag}${written}${inText ? "" : "\n"}>${voids.has(tag) ? "" : `${write(children)}${more}</${tag}>`}`
    }).join("")
  }
  return write(roots)
}
