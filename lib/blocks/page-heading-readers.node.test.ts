// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, test } from "vitest"

// Page Heading is a host responsibility. A block's own `heading` is unrelated.
const allowed = new Set([
  "convex/lib/contentTypes/pageHeading.ts",
  "convex/lib/contentTypes/page.ts",
  // The first copy of Post: the same definition and page that a site has in `site/`.
  "lib/site/templates/post/descriptor.ts",
  "lib/site/templates/post/renderer.tsx",
  "convex/lib/definitions/check.ts",
  "convex/lib/richtext/write.ts",
  "convex/lib/publishing/checklist.ts",
  "lib/blocks/page-outline.ts",
  "components/block-kit/heading-slot.tsx",
  "components/block-kit/index.tsx",
  "components/blocks/_shared/default-block-body.tsx",
  "components/admin/page-live-preview-canvas.tsx",
  "components/admin/page-editor.tsx",
  "components/admin/page-editor/lib/editor-state.ts",
  "components/admin/page-editor/lib/translated-locale-apply.ts",
  "components/admin/page-editor/hooks/use-page-save.ts",
  "components/admin/live-preview-frame-bridge.ts",
  "convex/lib/agents/translationWorkflow.ts",
  "convex/agents/localizer.ts",
  "convex/cms/aiJobs.ts", // Pins and applies the translated page Heading.
  // Every registered descriptor, including a factory-made one, derives its
  // Heading validator from `pageHeadingFields`.
  ...(
    JSON.parse(
      readFileSync("convex/lib/contentTypes/content-types.manifest.json", "utf8")
    ) as { module: string }[]
  ).map(({ module }) => `convex/lib/contentTypes/${module}.ts`),
])

function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : productionFiles(file)
    return /\.tsx?$/.test(file) && !/\.(test|testFixtures)\./.test(file)
      ? [file]
      : []
  })
}

function headingReceiver(node: ts.Node): ts.Expression | undefined {
  if (ts.isPropertyAccessExpression(node) && node.name.text === "heading")
    return node.expression
  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    ts.isStringLiteral(node.argumentExpression) &&
    node.argumentExpression.text === "heading"
  )
    return node.expression
}

function hasMetaTitle(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.isUnionOrIntersection())
    return type.types.some((part) => hasMetaTitle(part, checker))
  return (
    checker.getPropertyOfType(checker.getApparentType(type), "metaTitle") !==
    undefined
  )
}

function violations(
  source: ts.SourceFile,
  checker: ts.TypeChecker,
  permitted = allowed
): string[] {
  const file = path
    .relative(process.cwd(), source.fileName)
    .split(path.sep)
    .join("/")
  const consumer = file.replace(/^scripts\/starter\/overlay\//, "")
  if (
    permitted.has(consumer) ||
    /^components\/content-types\/[^/]+\.tsx$/.test(consumer)
  )
    return []
  const failures: string[] = []
  function visit(node: ts.Node) {
    const receiver = headingReceiver(node)
    if (
      receiver &&
      hasMetaTitle(checker.getTypeAtLocation(receiver), checker)
    ) {
      const { line } = source.getLineAndCharacterOfPosition(
        node.getStart(source)
      )
      failures.push(`${file}:${line + 1}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return failures
}

function fixture(text: string) {
  const file = path.resolve("lib/blocks/pageHeadingReaderControl.ts")
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    strict: true,
  }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = (name) => (name === file ? source : undefined)
  const program = ts.createProgram([file], options, host)
  return { source, checker: program.getTypeChecker() }
}

describe("page Heading readers", () => {
  test("only the page host, editor, translation and storage seams read page Heading", () => {
    // Only roots that actually access a heading need a checker. Dependencies
    // resolve normally, so the test uses receiver types rather than field names.
    const candidates = [
      "convex",
      "lib",
      "components",
      "app",
    ]
      .flatMap(productionFiles)
      .filter((file) =>
        /\.heading\b|\[\s*["']heading["']\s*\]/.test(readFileSync(file, "utf8"))
      )
    const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile)
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      process.cwd()
    )
    const program = ts.createProgram(candidates, {
      ...parsed.options,
      noEmit: true,
      incremental: false,
    })
    const checker = program.getTypeChecker()
    expect(
      candidates.flatMap((file) =>
        violations(program.getSourceFile(file)!, checker)
      )
    ).toEqual([])
  }, 60_000)

  test.each(["content.heading", "content?.heading", 'content["heading"]'])(
    "refuses page access %s outside the host",
    (access) => {
      const { source, checker } = fixture(
        `declare const content: {heading?: string; metaTitle?: string}; const value = ${access}`
      )
      expect(violations(source, checker)).toEqual([
        "lib/blocks/pageHeadingReaderControl.ts:1",
      ])
    }
  )

  test("accepts a block heading even when a page Heading access in the same file is refused", () => {
    const { source, checker } = fixture(
      "declare const block: {heading:string}; declare const page: {heading?:string; metaTitle?:string} | {title:string}; const a=block.heading; const b=page.heading;"
    )
    // Narrow the union as a real reader must do before accessing Heading.
    const narrowed = fixture(
      "declare const block: {heading:string}; declare const page: {heading?:string; metaTitle?:string}; const a=block.heading; const b=page.heading;"
    )
    expect(violations(narrowed.source, narrowed.checker)).toHaveLength(1)
    expect(violations(source, checker)).toHaveLength(1)
  })

  test("an allowlist entry is an exact file path", () => {
    const { source, checker } = fixture(
      "declare const page: {heading:string; metaTitle?:string}; page.heading"
    )
    expect(
      violations(
        source,
        checker,
        new Set(["lib/blocks/pageHeadingReaderControl.ts"])
      )
    ).toEqual([])
    expect(
      violations(
        source,
        checker,
        new Set(["components/content-types/page.tsx"])
      )
    ).toHaveLength(1)
  })
})
