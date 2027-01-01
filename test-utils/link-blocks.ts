// Blocks with links, written by hand, for the tests of the link rules (0.5.5 steps 3.1 and 4.1).
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import * as kit from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { readBlockPresentationCatalog, type BlockPresentationEntry } from "@/convex/lib/blocks/presentations"
import { duplicateBlock, duplicateRevision } from "@/lib/blocks/authoring/duplicate"
import { persistBlockSpec } from "@/lib/blocks/authoring/persist"
import { validateRendererBindings } from "@/lib/blocks/authoring/renderer-binding-rule"
import { fromCodeRowKey } from "@/lib/blocks/authoring/renderer-expression-rule"
import { scaffoldBlock, specToPrimitive, type BlockSpec, type FieldSpec } from "@/lib/blocks/authoring/scaffold"
import { blockPaths } from "@/lib/site/paths"
import { copyLibraryPaths } from "./fixture-place"

export const none = { type: "none" }
export const external = (url: string) => ({ type: "external", url })
export const rowKey = (depth: number) => fromCodeRowKey.replace(/\b(item|index)0\b/g, `$1${depth}`)
export const bound = (path: string, classes = "") => `fields={fields} fieldPath=${path.includes("$") ? `{\`${path}\`}` : `"${path}"`} ctx={ctx}` +
  (classes && ` className="${classes}"`)
export const words = (path: string, as = "span", classes = "") => `<Text ${bound(path, classes)} as="${as}" />`
/** `inside` is what the link holds; without it, the label alone. */
export const anchor = (row: string, n: number, path: string, classes = "", inside = words(`${path}link${n}Label`)) => {
  const read = `blockLinkAttrs(${row}.link${n}, ctx)?`
  return `<a${classes && ` className="${classes}"`} href={${read}.href ?? (ctx.previewLinklessButtons ? "#" : void 0)} target={${read}.target} ` +
    `rel={${read}.rel} download={${read}.download}>${inside}</a>`
}
export const rows = (depth: number, from: string, name: string, classes: string, row: string) =>
  `{Array.isArray(${from}.${name}) && ${from}.${name}.map((item${depth}, index${depth}) => (<li key={${rowKey(depth)}} className="${classes}">${row}</li>))}`
export const pair = (n: number): Record<string, FieldSpec> => ({ [`link${n}Label`]: { kind: "text" }, [`link${n}`]: { kind: "link", config: { pairsWith: `link${n}Label` } } })
export const listOf = (fields: Record<string, FieldSpec>): FieldSpec => ({ kind: "list", item: { kind: "group", fields } })
export const destination = (path: string) => ({ path, status: "structural" as const, reason: "Link destination with a separately bound text label." })
export const unproven = (path: string) => `${path} needs content unless its label and destination share one canonical link or button`

export function renderer(spec: BlockSpec, body: string, change = (source: string) => source) {
  const source = change(scaffoldBlock(spec, { customRendererBody: body }).rendererSource)
  const name = /function\*? (\w+)/.exec(source)![1]!
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
  const validate = (preview?: object) => validateRendererBindings(source, spec.type, { ...descriptor, preview: { primary: preview ?? spec.preview!.primary } }, true)
  const render = (primary: object, context = {}) => {
    const modules: Record<string, unknown> = {
      "@/components/block-kit": kit, "@/components/blocks/render-helpers": { blockLinkAttrs }, "./render-helpers": { blockLinkAttrs },
      "@/convex/lib/blocks": { [`${name[0]!.toLowerCase()}${name.slice(1)}Def`]: descriptor },
    }
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const component = new Function("React", "exports", "require", `${outputText}\nreturn exports.${name}`)(React, {}, (from: string) => modules[from])
    return renderToStaticMarkup(component({ block: { type: spec.type, id: "block", primary }, ctx: { locale: "en", defaultLocale: "en", pagePaths: {}, ...context } }))
  }
  return { source, validate, render }
}
/** Each drawn link: its words and its address. */
export const drawn = (html: string) => [...html.matchAll(/<a([^>]*)>(.*?)<\/a>/g)]
  .map(([, attributes, inside]) => [inside!.replace(/<[^>]*>/g, ""), / href="([^"]*)"/.exec(attributes!)?.[1]])

/** Saves a block in a project of its own, as Create does. The caller removes the folder. */
export async function saveBlock(spec: BlockSpec, body: string) {
  const root = await mkdtemp(join(tmpdir(), "link-blocks-"))
  await mkdir(join(root, ".formulacms"))
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir")
  await copyLibraryPaths(root, ["package.json", "tsconfig.json", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts", "convex/lib/blocks/formInputs.ts", "convex/lib/richtext",
    "convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx", "components/blocks/block-styles.css"])
  await persistBlockSpec(spec, { root, rendererBody: body })
  return root
}
/** The row that the catalog of blocks has for a block of that project. */
export const savedEntry = (type: string, root: string): BlockPresentationEntry => ({
  type: type as BlockPresentationEntry["type"], id: "default", label: "Default", state: "active", installed: true,
  contractSha256: "0".repeat(64), rendererSource: blockPaths(type, root).renderer,
})
export async function duplicateSaved(type: string, label: string, root: string) {
  const catalog = async () => {
    const real = await readBlockPresentationCatalog()
    const extra = savedEntry(type, root)
    return { ...real, installedTypes: [...real.installedTypes, extra.type], entries: [...real.entries, extra],
      contractDigests: { ...real.contractDigests, [extra.type]: extra.contractSha256 } }
  }
  return duplicateBlock(type, (await duplicateRevision(type, root))!, label, { root, catalog, unused: async () => true })
}
