import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { drawingProblems } from "./drawing-check"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

test("a drawing that still uses a removed field is named with its file and line, until it is corrected", () => {
  const root = mkdtempSync(join(tmpdir(), "drawing-check-"))
  roots.push(root)
  const write = (path: string, text: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text) }
  write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", types: [], paths: { "@/*": ["./*"] } } }))
  const fields = (names: string) => write("site/blocks/event/descriptor.ts", `export type EventBlock = { primary: { ${names} } }\n`)
  const drawing = (words: string) => write("site/blocks/event/renderer.tsx", `import type { EventBlock } from "@/site/blocks/event/descriptor"
export const Event = ({ block }: { block: EventBlock }) => [
  block.primary.title,
${words}]
`)
  fields("title: string; subtitle: string")
  drawing("  block.primary.subtitle,\n")
  write("site/blocks/other/renderer.tsx", "export const Other = () => null\n")
  expect(drawingProblems(root)).toEqual([])
  fields("title: string")
  expect(drawingProblems(root)).toEqual(["site/blocks/event/renderer.tsx:4  block.primary.subtitle,"])
  expect(drawingProblems(root, ["other"])).toEqual([])
  drawing("")
  expect(drawingProblems(root, ["event"])).toEqual([])
})
