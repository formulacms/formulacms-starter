import { Extension } from "@tiptap/core"
import { Fragment, Slice as PmSlice, type Node as PMNode } from "@tiptap/pm/model"
import { Plugin } from "@tiptap/pm/state"

/** Shared by the sidebar, preview island and public basic-field renderer. */
export const RICH_TEXT_PROSE_CLASSES =
  "prose max-w-none prose-neutral prose-p:my-[var(--public-paragraph-gap)] dark:prose-invert"

/** The look of a link, also in a text that is open in the Block editor. */
export const RICH_TEXT_LINK_CLASSES =
  "[&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_a]:transition-colors [&_a]:hover:text-brand [&_a]:focus-visible:outline [&_a]:focus-visible:outline-2 [&_a]:focus-visible:outline-offset-2"

export const BASIC_PARAGRAPH_GAP = "[&>p]:m-0 [&>p+p]:mt-[var(--public-paragraph-gap)]"

/** Tidy only top-level pasted paragraphs; other nodes retain their content. */
export function tidyBasicPaste(
  pmSlice: PmSlice,
  { fromEditorCopy }: { fromEditorCopy: boolean }
): PmSlice {
  const nodes: PMNode[] = []
  let firstRetained = -1
  let lastRetained = -1
  function retain(node: PMNode, index: number) {
    if (firstRetained === -1) firstRetained = index
    lastRetained = index
    nodes.push(node)
  }
  pmSlice.content.forEach((node, _offset, index) => {
    if (node.type.name !== "paragraph") {
      retain(node, index)
      return
    }
    const children: PMNode[] = []
    node.content.forEach((child) => children.push(child))
    while (children[0]?.type.name === "hardBreak") children.shift()
    while (children.at(-1)?.type.name === "hardBreak") children.pop()
    const meaningful = children.some((child) =>
      child.isText
        ? /\S/.test(child.text ?? "")
        : child.type.name !== "hardBreak"
    )
    if (meaningful) retain(node.copy(Fragment.fromArray(children)), index)
  })
  if (!nodes.length) return PmSlice.empty
  const opened = PmSlice.maxOpen(Fragment.fromArray(nodes))
  if (!fromEditorCopy) return opened
  // Incoming depths belong to the original edges, not newly exposed nodes.
  return new PmSlice(
    opened.content,
    firstRetained === 0 ? Math.min(pmSlice.openStart, opened.openStart) : 0,
    lastRetained === pmSlice.content.childCount - 1
      ? Math.min(pmSlice.openEnd, opened.openEnd)
      : 0
  )
}

/** Basic fields only: policy belongs to a real, synchronous DOM paste. */
export const BasicTextPaste = Extension.create({
  name: "basicTextPaste",
  addProseMirrorPlugins() {
    // Allocate here: Extension.create's config is shared across editors.
    let marker: { active: true; fromEditorCopy: boolean } | null = null
    return [new Plugin({
      props: {
        handleDOMEvents: {
          paste() {
            marker = { active: true, fromEditorCopy: false }
            // Async capture without usable clipboardData gets the default policy.
            queueMicrotask(() => { marker = null })
            return false
          },
          drop() {
            marker = null
            return false
          },
        },
        transformPastedHTML(html) {
          if (marker?.active) {
            const dom = new DOMParser().parseFromString(html, "text/html")
            const contextNode = dom.querySelector("[data-pm-slice]")
            marker.fromEditorCopy = !!contextNode && /^(\d+) (\d+)(?: -(\d+))? (.*)/.test(
              contextNode.getAttribute("data-pm-slice") || ""
            )
          }
          return html
        },
        clipboardTextParser(text, $context) {
          // view 1.42.9 clipboard.ts:56 accepts null to use its default parser;
          // EditorProps declares only PmSlice. Keep that runtime fallback narrow.
          if (!marker?.active) return null as unknown as PmSlice
          const schema = $context.doc.type.schema
          const lines = text.replace(/\r\n?/g, "\n").split("\n")
          const nodes: PMNode[] = []
          let content: PMNode[] = []
          function flush() {
            if (content.length)
              nodes.push(schema.nodes.paragraph.create(null, content))
            content = []
          }
          // Empty leading/trailing lines and runs of blank lines create no nodes.
          for (const line of lines) {
            if (!line.trim()) {
              flush()
              continue
            }
            if (content.length) content.push(schema.nodes.hardBreak.create())
            content.push(schema.text(line, $context.marks()))
          }
          flush()
          return PmSlice.maxOpen(Fragment.fromArray(nodes))
        },
        transformPasted(pmSlice) {
          if (!marker?.active) return pmSlice
          const { fromEditorCopy } = marker
          marker = null
          return tidyBasicPaste(pmSlice, { fromEditorCopy })
        },
      },
    })]
  },
})
