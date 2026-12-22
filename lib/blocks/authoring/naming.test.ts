// @vitest-environment happy-dom

import ts from "typescript"
import { describe, expect, test } from "vitest"
import * as kit from "@/components/block-kit"
import manifest from "../blocks.manifest.json"
import { blockReleaseFilePaths, fromCamel, kitValueExports, rendererComponentName, toCamel, toPascal } from "./naming"
import { scaffoldBlock, type BlockSpec } from "./scaffold"

describe("block type names", () => {
  test("numeric segments produce valid descriptor and renderer identifiers", () => {
    for (const type of ["testimonial-2", "terms-of-service-1", "walk-t2-cl-testimonial-2"]) {
      expect(toCamel(type)).toMatch(/^[a-z]\w*$/)
      expect(toPascal(type)).toMatch(/^[A-Z]\w*$/)
    }
  })

  test("preserves existing code names and release paths for the block manifest", () => {
    for (const { type } of manifest) {
      const words = type.split("-")
      const pascal = words.map(word => word[0]!.toUpperCase() + word.slice(1)).join("")
      const camel = type[0]! + pascal.slice(1)
      expect(toCamel(type)).toBe(camel)
      expect(toPascal(type)).toBe(pascal)
      expect(blockReleaseFilePaths(type)).toEqual([
        `convex/lib/blocks/${camel}.ts`, `convex/lib/blocks/${camel}.test.ts`,
        `components/blocks/${type}.tsx`, `components/blocks/${type}.custom.css`,
        `components/blocks/${type}.test.tsx`,
        ...(type === "contact-form" ? ["lib/forms/contact-presentation.tsx", "lib/forms/contact-presentation.test.tsx"] : []),
      ])
    }
  })

  test("distinguishes numeric boundaries and reverses every segment", () => {
    expect(toCamel("testimonial-2")).toBe("testimonial_2")
    expect(toCamel("testimonial2")).toBe("testimonial2")
    expect(toPascal("testimonial-2")).not.toBe(toPascal("testimonial2"))
    const other = blockReleaseFilePaths("testimonial2")
    expect(blockReleaseFilePaths("testimonial-2").some(path => other.includes(path))).toBe(false)
    for (const type of ["testimonial-2", "testimonial2", "a-01b-2-3-c4", "walk-t2-cl-testimonial-2"])
      expect(fromCamel(toCamel(type))).toBe(type)
  })
})

describe("rendererComponentName", () => {
  test("reads the kit's value exports from its source", () => {
    expect([...kitValueExports()].sort()).toEqual(
      Object.keys(kit).sort()
    )
    expect(kitValueExports().has("BlockDescriptor")).toBe(false)
  })

  test("adds Section only when the name equals a kit export", () => {
    expect(rendererComponentName("rich-text")).toBe("RichTextSection")
    expect(rendererComponentName("text")).toBe("TextSection")
    expect(rendererComponentName("hero")).toBe("Hero")
    expect(rendererComponentName("rich-text-content")).toBe("RichTextContent")
    expect(toPascal("rich-text")).toBe("RichText")
  })

  const spec: BlockSpec = {
    type: "rich-text",
    label: "Rich text",
    description: "A section of formatted text.",
    icon: "Type",
    group: "content",
    primary: {
      kind: "group",
      fields: {
        title: { kind: "richText", config: { contract: "title" } },
        body: { kind: "richText", config: { contract: "basic" } },
      },
    },
  }

  /** Declaration clashes against the kit, whose value exports are stubbed;
   * every other import stays unresolved and is ignored. */
  function clashes(source: string): string[] {
    const fileName = "/components/blocks/rich-text.tsx"
    const kitFile = "/kit.d.ts"
    const kitStub = [...kitValueExports()]
      .map((name) => `export declare const ${name}: any`)
      .join("\n")
    const options: ts.CompilerOptions = {
      noLib: true,
      types: [],
      baseUrl: "/",
      paths: { "@/components/block-kit": [kitFile] },
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2022,
    }
    const files: Record<string, string> = { [fileName]: source, [kitFile]: kitStub }
    const host = ts.createCompilerHost(options)
    host.fileExists = (name) => name in files
    host.readFile = (name) => files[name]
    host.getSourceFile = (name, target) =>
      name in files
        ? ts.createSourceFile(name, files[name]!, target, true, name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
        : undefined
    const program = ts.createProgram([fileName], options, host)
    return program
      .getSemanticDiagnostics(program.getSourceFile(fileName))
      .filter((diagnostic) => [2300, 2440, 2451].includes(diagnostic.code))
      .map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
      )
  }

  test("a scaffolded block named like a kit export compiles", () => {
    const { rendererSource } = scaffoldBlock(spec)
    expect(rendererSource).toContain("export function RichTextSection(")
    expect(rendererSource).toContain("block: RichTextBlock")
    expect(rendererSource).toMatch(/import \{[^}]*\bRichText\b[^}]*\} from "@\/components\/block-kit"/)
    expect(clashes(rendererSource)).toEqual([])
    // The plain Pascal name would collide with the kit import it renders with.
    expect(
      clashes(rendererSource.replace("function RichTextSection(", "function RichText("))
    ).not.toEqual([])
  })
})
