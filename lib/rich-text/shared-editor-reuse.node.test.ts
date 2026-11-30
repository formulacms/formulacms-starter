// @vitest-environment node
// Prior art: convex/pageHeadingWriterInventory.node.test.ts and
// lib/blocks/page-heading-readers.node.test.ts (production-source inventories).
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, test } from "vitest"

const root = process.cwd()

function productionSource(file: string): boolean {
  return (
    /\.tsx?$/.test(file) &&
    !/\.(?:test|spec|testFixtures)\./.test(file) &&
    !/(?:^|\/)(?:tests?|__tests__|__fixtures__|node_modules|\.convex)\//.test(file) &&
    !/^(?:parked|archive|convex\/_generated)\//.test(file)
  )
}

// Tracked paths, working-tree contents: concurrent edits are checked too.
// Includes scripts/starter/overlay/**; it is shipping code, not an exception.
const files = execFileSync("git", ["ls-files", "-z", "--", "*.ts", "*.tsx"], {
  cwd: root,
  encoding: "utf8",
}).split("\0").filter(productionSource)

// Exact paths only. No admin-directory or overlay-directory exemption.
const allowed = new Set([
  "components/admin/rich-text-editor.tsx", // Shared form editor and toolbar.
  "components/admin/preview-inline-editor.tsx", // Shared preview editor.
  "components/admin/preview-inline-headings.ts", // Heading extension/plugins.
  "components/admin/rich-text-caret.ts", // Caret helper; TipTap type imports only.
  // Resolve lib/rich-text/** into individual tracked paths, not a loose match.
  ...files.filter((file) => file.startsWith("lib/rich-text/")),
])

function imports(source: string) {
  return [...source.matchAll(
    /\bimport\s+(type\s+)?((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+)|[\w$]+)\s+from\s*["']([^"']+)["']/g
  )].map((match) => ({
    index: match.index,
    typeOnly: Boolean(match[1]),
    bindings: match[2].replace(/[{}]/g, "").split(",")
      .map((binding) => binding.trim()).filter((binding) => !/^type\b/.test(binding)),
    module: match[3],
  }))
}

function violations(file: string, source: string, permitted = allowed): string[] {
  if (permitted.has(file)) return []
  const found = new Set<string>()
  function report(index: number, rule: string) {
    const line = source.slice(0, index).split("\n").length
    found.add(`${file}:${line} ${rule}`)
  }
  const values = imports(source).filter((entry) => !entry.typeOnly)

  // Rule 1: editor construction, mounting, or value imports (including aliases).
  for (const match of source.matchAll(/\bnew\s+Editor\s*\(|\buseEditor\s*\(|<EditorContent\b/g))
    report(match.index, "editor-creation")
  for (const entry of values)
    if (
      /^@tiptap\/(?:core|react)$/.test(entry.module) &&
      entry.bindings.some((binding) => /^(?:Editor|useEditor|EditorContent)\b/.test(binding))
    ) report(entry.index, "editor-creation")

  // Rule 2: a toolbar with mark controls, not simulator layout/navigation tools.
  const markIcons = values.filter((entry) => entry.module === "lucide-react")
    .flatMap((entry) => entry.bindings)
    .filter((binding) => /^(?:Bold|Italic|Strike|Strikethrough|Underline|Highlight|Highlighter|Link|Link2)(?:Icon)?\b/.test(binding))
    .map((binding) => binding.split(/\s+as\s+/).at(-1)!)
  for (const toolbar of source.matchAll(
    /<([\w.]+)\b[^>]*\brole\s*=\s*(?:["']toolbar["']|\{\s*["']toolbar["']\s*\})[^>]*>([\s\S]*?)<\/\1\s*>/g
  )) {
    const body = toolbar[2]
    const buttons = /<(?:button|Button|ToggleGroupItem|Toggle|ToolbarButton)\b/.test(body)
    const commands = /\btoggle(?:Bold|Italic|Strike|Underline|Highlight|Link)\s*\(/.test(body)
    const icons = markIcons.some((icon) => body.includes(`<${icon}`)) ||
      (markIcons.length > 0 && /<Icon\b/.test(body)) // A mapped mark-icon array.
    if (buttons && (commands || icons)) report(toolbar.index, "rich-text-toolbar")
  }

  // Rule 3: rich-text value imports distinguish editor history from tweak undo.
  const rendersRichText = values.some((entry) => {
    const modulePath = entry.module.startsWith("@/") ? entry.module.slice(2) :
      entry.module.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), entry.module)) : entry.module
    return modulePath.startsWith("lib/rich-text/") ||
      /^components\/admin\/(?:preview-inline-editor|rich-text-editor)$/.test(modulePath)
  })
  const keydown = /\bonKeyDown\b|["']keydown["']/.exec(source)
  if (
    rendersRichText && keydown && /\b(?:metaKey|ctrlKey)\b/.test(source) &&
    /\bkey(?:\.toLowerCase\(\))?\s*(?:[!=]==?)\s*["'][zy]["']/.test(source)
  ) report(keydown.index, "rich-text-history")

  // Object methods/properties are ProseMirror hooks. A React function named
  // handlePaste, passed to onPaste, is an ordinary clipboard handler.
  for (const match of source.matchAll(
    /(?:^|[,{])\s*(?:handlePaste|transformPasted\w*|clipboardTextParser)\s*(?:\(|:)|\bkeymap\s*\(/gm
  )) report(match.index + match[0].search(/\b(?:handlePaste|transformPasted\w*|clipboardTextParser|keymap)\b/), "rich-text-paste-keymap")
  return [...found]
}

describe("shared rich-text editor reuse", () => {
  test.each([
    ["new Editor({})", "editor-creation"],
    ["useEditor({})", "editor-creation"],
    ["<EditorContent editor={editor} />", "editor-creation"],
    ['import { type JSONContent, Editor as Local } from "@tiptap/core"', "editor-creation"],
    ['import { useEditor, EditorContent } from "@tiptap/react"', "editor-creation"],
    ['import { Bold } from "lucide-react"; <div role="toolbar"><button><Bold /></button></div>', "rich-text-toolbar"],
    ['<div role="toolbar"><Button onClick={() => editor.chain().toggleStrike().run()} /></div>', "rich-text-toolbar"],
    ['import { Bold } from "lucide-react"; const formats = [Bold]; <div role="toolbar">{formats.map(Icon => <button><Icon /></button>)}</div>', "rich-text-toolbar"],
    ['import { PreviewInlineEditor } from "../../preview-inline-editor"; <div onKeyDown={e => { if (e.metaKey && e.key.toLowerCase() === "z") undo() }} />', "rich-text-history"],
    ['import { read } from "@/lib/rich-text/title-write"; addEventListener("keydown", e => { if (e.ctrlKey && e.key === "y") redo() })', "rich-text-history"],
    ["new Plugin({ props: { handlePaste(view, event) {} } })", "rich-text-paste-keymap"],
    ["const props = { transformPastedHTML: html => html }", "rich-text-paste-keymap"],
    ["const props = { clipboardTextParser(text) {} }", "rich-text-paste-keymap"],
    ["keymap({ 'Mod-z': undo })", "rich-text-paste-keymap"],
  ])("detects %s", (source, rule) => {
    expect(violations("components/admin/page-editor/components/control.tsx", source, new Set()))
      .toEqual([`components/admin/page-editor/components/control.tsx:1 ${rule}`])
  })

  test("permits type imports, ordinary paste, visual undo and non-mark toolbars", () => {
    const source = `import type { Editor } from "@tiptap/core"
import { type Editor as E, type EditorContent } from "@tiptap/react"
import type { PreviewInlineFormat } from "@/components/admin/preview-inline-editor"
import Link from "next/link"
function handlePaste(event: React.ClipboardEvent) {}
addEventListener("keydown", e => { if (e.ctrlKey && e.key === "z") undoSpacing() })
<div role="toolbar"><button><Link href="/admin" /></button></div>`
    expect(violations("components/control.tsx", source, new Set())).toEqual([])
    expect(violations("components/control.tsx", "\nnew Editor({})", new Set()))
      .toEqual(["components/control.tsx:2 editor-creation"])
  })

  test("scans shipping overlays and exempts only exact shared paths", () => {
    expect(productionSource("scripts/starter/overlay/components/field.tsx")).toBe(true)
    for (const excluded of ["archive/a.ts", "parked/a.tsx", "node_modules/a.ts", "convex/_generated/api.ts", "lib/a.test.ts", "lib/a.spec.tsx", "tests/a.ts"])
      expect(productionSource(excluded), excluded).toBe(false)
    expect(violations("components/admin/rich-text-editor.tsx", "new Editor({})")).toEqual([])
    expect(violations("components/admin/rich-text-editor-copy.tsx", "new Editor({})")).toHaveLength(1)
    expect(violations("scripts/starter/overlay/components/field.tsx", "new Editor({})")).toHaveLength(1)
  })

  test("all tracked production sources reuse the shared editors", () => {
    const offenders = files.flatMap((file) => violations(file, readFileSync(path.join(root, file), "utf8")))
    expect(offenders, offenders.join("\n")).toEqual([])
  })
})
