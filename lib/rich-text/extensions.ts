import Document from "@tiptap/extension-document"
import Paragraph from "@tiptap/extension-paragraph"
import Text from "@tiptap/extension-text"
import HardBreak from "@tiptap/extension-hard-break"
import Heading from "@tiptap/extension-heading"
import { BulletList, OrderedList, ListItem } from "@tiptap/extension-list"
import Blockquote from "@tiptap/extension-blockquote"
import CodeBlock from "@tiptap/extension-code-block"
import HorizontalRule from "@tiptap/extension-horizontal-rule"
import Image from "@tiptap/extension-image"
import { Table } from "@tiptap/extension-table"
import { TableRow } from "@tiptap/extension-table-row"
import { TableHeader } from "@tiptap/extension-table-header"
import { TableCell } from "@tiptap/extension-table-cell"
import Bold from "@tiptap/extension-bold"
import Italic from "@tiptap/extension-italic"
import Strike from "@tiptap/extension-strike"
import Underline from "@tiptap/extension-underline"
import Highlight from "@tiptap/extension-highlight"
import Subscript from "@tiptap/extension-subscript"
import Superscript from "@tiptap/extension-superscript"
import Code from "@tiptap/extension-code"
import Link from "@tiptap/extension-link"
import type { CommandProps, Extensions, JSONContent } from "@tiptap/core"
import { isHistoryTransaction } from "@tiptap/pm/history"
import { Plugin, type Transaction } from "@tiptap/pm/state"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import {
  PROFILE_SPECS,
  type RichTextProfile,
} from "@/convex/lib/richtext/profiles"
import {
  contractSpec,
  resolveFieldContract,
  type FieldContract,
  type ResolvedFieldContract,
} from "@/convex/lib/richtext/contracts"

/**
 * Extended Link mark carrying CMS-specific attrs in PM-JSON state:
 *  - `pageId` survives slug renames; the render pre-processor (`render.ts`)
 *    resolves it to the page's current localized href before `generateHTML`.
 *  - `noFollow`/`sponsored`/`ugc` are composed into `rel` by the same
 *    pre-processor — they never render as bare HTML attributes here.
 * The null `target` and `rel` remove the upstream defaults (`_blank` and
 * `noopener noreferrer nofollow`): a link opens in the same tab unless the site
 * owner chose a new one, and the pre-processor owns rel. Empty `HTMLAttributes`
 * keep the defaults (ueberdosis/tiptap#1287).
 */
const ConfiguredLink = Link.extend({
  addAttributes() {
    const parent = this.parent?.() ?? {}
    return {
      ...parent,
      pageId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-page-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.pageId ? { "data-page-id": String(attrs.pageId) } : {},
      },
      noFollow: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          (el.getAttribute("rel") || "").split(/\s+/).includes("nofollow") ||
          null,
        renderHTML: () => ({}),
      },
      sponsored: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          (el.getAttribute("rel") || "").split(/\s+/).includes("sponsored") ||
          null,
        renderHTML: () => ({}),
      },
      ugc: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          (el.getAttribute("rel") || "").split(/\s+/).includes("ugc") || null,
        renderHTML: () => ({}),
      },
    }
  },
}).configure({ openOnClick: false, HTMLAttributes: { target: null, rel: null } })

/**
 * The TipTap half of a rich-text profile (ADR-0009). Built straight from
 * {@link PROFILE_SPECS} so the editor, the `generateHTML` render path, and the
 * pure write-path allowlist all describe the same set of nodes/marks. The guard
 * that they truly match lives in `extensions.test.ts`.
 *
 * Schema-neutral editor concerns (undo/redo, placeholders) are NOT added here —
 * they don't contribute nodes/marks and belong to editor instantiation only.
 */
export function extensionsForProfile(profile: RichTextProfile): Extensions {
  return extensionsForSpec(PROFILE_SPECS[profile])
}

/** Explicit application reseeds may replace a title's heading level. */
export const TITLE_CONTENT_RESEED_META = "titleContentReseed"

/** Schema-ready extension list for a field contract; not adopted by editors in D1. */
export function extensionsForContract(contract: FieldContract): Extensions {
  return extensionsForSpec(contractSpec(contract)).map((extension) =>
    contract === "title" && extension.name === "doc"
      ? extension.extend({
          content: "heading",
          addCommands() {
            return {
              // Keep select-all typing inside the required heading.
              selectAll: () => ({ tr, commands }: CommandProps) => commands.setTextSelection({
                from: 1,
                to: tr.doc.content.size - 1,
              }),
            }
          },
        })
      : contract === "title" && extension.name === "heading"
        ? (extension as typeof Heading).extend({
            dispatchTransaction({ transaction, next }) {
              transaction.setMeta("preventClearDocument", true)
              next(transaction)
            },
            addInputRules: () => [],
            addKeyboardShortcuts: () => ({}),
            addCommands() {
              return {
                ...this.parent?.(),
                setHeading: (attributes) => ({ tr, commands }) => {
                  if (!this.options.levels.includes(attributes.level)) return false
                  tr.setMeta("titleHeadingStyle", true)
                  return commands.setNode(this.name, attributes)
                },
              }
            },
            addProseMirrorPlugins() {
              return [new Plugin({
                appendTransaction(transactions, oldState, newState) {
                  if (transactions.some((tr) => tr.getMeta("titleHeadingStyle") || tr.getMeta("preventUpdate") || isHistoryTransaction(tr))) return null
                  // An appended clearNodes transaction points back to its
                  // originating edit. Only marked application reseeds may
                  // replace the level; a DOM rebuild must keep the old level.
                  const roots = transactions.map((tr): Transaction => (tr.getMeta("appendedTransaction") as Transaction | undefined) ?? tr)
                  if (roots.some((tr) => tr.getMeta("titleHeadingStyle") || tr.getMeta("preventUpdate") || isHistoryTransaction(tr) || tr.getMeta(TITLE_CONTENT_RESEED_META))) return null
                  const previous = oldState.doc.firstChild
                  const current = newState.doc.firstChild
                  if (!previous || !current || current.content.size !== 0 || previous.type !== current.type || previous.attrs.level === current.attrs.level) return null
                  return newState.tr.setNodeMarkup(0, undefined, { ...current.attrs, level: previous.attrs.level })
                },
              })]
            },
          })
      : extension
  )
}

function extensionsForSpec(
  spec: (typeof PROFILE_SPECS)[RichTextProfile]
): Extensions {
  const { nodes, marks, headingLevels } = spec
  const exts: Extensions = [Document, Text] // structural, every profile

  if (nodes.has("paragraph")) exts.push(Paragraph)
  if (nodes.has("hardBreak")) exts.push(HardBreak)
  if (nodes.has("heading")) {
    exts.push(
      Heading.configure({
        levels: [...headingLevels] as (1 | 2 | 3 | 4 | 5 | 6)[],
      })
    )
  }
  if (nodes.has("bulletList")) exts.push(BulletList)
  if (nodes.has("orderedList")) exts.push(OrderedList)
  if (nodes.has("listItem")) exts.push(ListItem)
  if (nodes.has("blockquote")) exts.push(Blockquote)
  if (nodes.has("codeBlock")) exts.push(CodeBlock)
  if (nodes.has("horizontalRule")) exts.push(HorizontalRule)
  if (nodes.has("image")) exts.push(Image)
  // Tables (ADR-0009 amendment): `resizable` is editor-only and doesn't affect
  // the node schema. No HTMLAttributes class — table styling is a CSS concern
  // owned by the public renderer (CLAUDE.md "Presentation layer = CSS only").
  if (nodes.has("table")) exts.push(Table.configure({ resizable: true }))
  if (nodes.has("tableRow")) exts.push(TableRow)
  if (nodes.has("tableHeader")) exts.push(TableHeader)
  if (nodes.has("tableCell")) exts.push(TableCell)

  if (marks.has("bold")) exts.push(Bold)
  if (marks.has("italic")) exts.push(Italic)
  if (marks.has("strike")) exts.push(Strike)
  if (marks.has("underline")) exts.push(Underline)
  if (marks.has("highlight")) exts.push(Highlight)
  if (marks.has("subscript")) exts.push(Subscript)
  if (marks.has("superscript")) exts.push(Superscript)
  if (marks.has("code")) exts.push(Code)
  if (marks.has("link")) exts.push(ConfiguredLink)

  return exts
}

/**
 * Shared authoring seed: a PM doc object or legacy HTML. Keep stored nodes and
 * attributes; rendering normalization and public link resolution are read-only.
 */
export function toEditorContent(
  value: string,
  profile: RichTextProfile,
  contract?: FieldContract,
  resolvedContract?: ResolvedFieldContract
): JSONContent | string {
  if (!value) return contract === "title" ? JSON.parse(toFieldShape(resolvedContract ?? resolveFieldContract("title"), "").value) : ""
  try {
    const parsed = JSON.parse(value)
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { type?: unknown }).type === "doc"
    ) {
      // A title is shaped by its own contract first (links removed, blocks
      // joined by breaks), so the editor and the parent agree on its bytes.
      const shaped =
        contract === "title"
          ? toFieldShape(resolvedContract ?? resolveFieldContract("title"), value).value
          : value
      return JSON.parse(contract === "title" ? shaped : toFieldShape(resolveFieldContract(profile), shaped).value)
    }
  } catch {
    // not JSON — fall through and treat as legacy HTML
  }
  return value
}
