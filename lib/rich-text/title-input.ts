import { Extension } from "@tiptap/core"
import {
  Fragment,
  Slice as PmSlice,
  type Node as PMNode,
  type Schema,
} from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"

/**
 * The one input rule for a title field (field contract `title`), shared by the
 * form editor and the preview inline editor. A title is one heading that may
 * take several lines (ADR-0055 amendment, owner 2026-12-25):
 *  - Shift+Enter adds one line break (TipTap's HardBreak); Enter and Mod+Enter
 *    insert nothing;
 *  - a paste or drop keeps its lines: every paragraph, line and break becomes
 *    one line break, empty lines go, and no word is lost;
 *  - marks the title contract does not allow (links) are dropped by the editor
 *    schema, and their words stay (owner 2026-11-03, prototype 4089ddeb);
 *  - a transaction that would add a second block is rejected, which covers
 *    mobile keyboards and IME input that bypass key handlers.
 * A one-line plain text field uses the same rule with a schema that has no
 * line break: there Shift+Enter inserts nothing and pasted lines get a space.
 */

/**
 * A title has no blocks. Take the PmSlice that ProseMirror's parser built (it keeps
 * every word of any paste, HTML or plain) and join its lines: whitespace runs
 * collapse, both ends of each line are trimmed and empty lines go. Inline nodes
 * and marks that survive the schema stay.
 */
export function flattenTitlePmSlice(pmSlice: PmSlice, schema: Schema): PmSlice {
  const lines: PMNode[][] = [[]]
  const endLine = () => void lines.push([])
  const walk = (content: Fragment) => {
    content.forEach((node) => {
      if (node.type.name === "hardBreak") endLine()
      else if (node.isInline) lines.at(-1)!.push(node)
      else {
        endLine()
        walk(node.content)
        endLine()
      }
    })
  }
  walk(pmSlice.content)
  return joinLines(lines, schema)
}

/** The lines that have words, with one break (or one space) between them. */
function joinLines(lines: PMNode[][], schema: Schema): PmSlice {
  const between = schema.nodes.hardBreak?.create() ?? schema.text(" ")
  const joined = lines
    .map((line) => trimmedLine(line, schema))
    .filter((line) => line.length)
    .flatMap((line, index) => (index ? [between, ...line] : line))
  return new PmSlice(Fragment.from(joined), 0, 0)
}

function trimmedLine(line: PMNode[], schema: Schema): PMNode[] {
  const out: PMNode[] = []
  let lastWasSpace = true
  for (const piece of line) {
    if (!piece.isText) {
      out.push(piece)
      lastWasSpace = false
      continue
    }
    let text = (piece.text ?? "").replace(/\s+/g, " ")
    if (lastWasSpace) text = text.replace(/^ /, "")
    if (!text) continue
    out.push(schema.text(text, piece.marks))
    lastWasSpace = text.endsWith(" ")
  }
  const last = out[out.length - 1]
  if (last?.isText && last.text?.endsWith(" ")) {
    const trimmed = last.text.slice(0, -1)
    out.pop()
    if (trimmed) out.push(schema.text(trimmed, last.marks))
  }
  return out
}

export const TitleInput = Extension.create({
  name: "titleInput",
  // Above HardBreak (Mod-Enter) and the core Enter keymap.
  priority: 1000,
  addKeyboardShortcuts() {
    const nothing = () => true
    return {
      Enter: nothing,
      "Mod-Enter": nothing,
      // Not handled here when the field has breaks: HardBreak adds one.
      "Shift-Enter": () => !this.editor.schema.nodes.hardBreak,
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("titleInput"),
        props: {
          clipboardTextParser: (text, _context, _plain, view) => {
            const { schema } = view.state
            return joinLines(
              text
                .split(/\r\n|\r|\n/)
                .map((line) => (line ? [schema.text(line)] : [])),
              schema
            )
          },
          transformPasted: (pmSlice, view) =>
            flattenTitlePmSlice(pmSlice, view.state.schema),
        },
        // A second block is refused on input that bypasses key handlers.
        filterTransaction: (tr) =>
          !tr.docChanged ||
          tr.doc.childCount <= Math.max(tr.before.childCount, 1),
      }),
    ]
  },
})
