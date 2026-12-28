import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { appendMissing } from "@/lib/site/additive"
import { buildDesignSystemInventory } from "./inventory"
import { parseScript, walkScript } from "./source-scan"

// Exclusions by name: test files are fixtures, not shipped CSS or class strings.
// node_modules is third-party code; .next is generated output.
// .handoffs and archive are historical evidence; docs is documentation.
// patches/next-themes@0.4.6.patch is a library runtime style.
// scripts/capture-block-thumbnails.ts and scripts/lib/block-fidelity-browser.ts
// are test tooling, not shipped. git ls-files enforces this.
// The named unlayered Sonner close-button rule is intentional: it keeps the
// 24px target against Sonner's unlayered library CSS for every toaster.
// The admin go-to-field ring is unlayered to win over focus utility colours.
const unlayeredSonnerCloseButton =
  '[data-sonner-toaster] [data-sonner-toast] button[data-close-button]'
const unlayeredGoToFieldRing = '[data-admin-ui] .go-to-field-ring'
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  // The files in site/ are the site owner's.
  .filter((path) => path && !path.startsWith("site/"))
const isTest = (path: string) => /(?:^|\/)[^/]+\.(?:test|spec)\.[^.]+$/.test(path)
const cssPaths = tracked.filter((path) =>
  /^(?:app|components|lib|scripts\/starter\/overlay)\/.*\.css$/.test(path) && !isTest(path)
)
const excludedScripts = ["scripts/capture-block-thumbnails.ts", "scripts/lib/block-fidelity-browser.ts"]
  .filter((path) => existsSync(path))
const scriptPaths = tracked.filter((path) =>
  /\.tsx?$/.test(path) && !isTest(path) &&
  !excludedScripts.includes(path)
)
const important = /!important/i
const importantClasses = (value: string) =>
  value.split(/\s+/).filter((token) => /(^|:)!|!$/.test(token))
const temporaryClassExceptions = [{
  path: "components/admin/page-editor/components/editor-split.tsx",
  token: "max-xl:block!",
  reason: "B621: react-resizable-panels writes display:flex inline; removed by step 1b",
}] as const

function literalClassViolations(path: string, content: string): string[] {
  const source = parseScript({ path, content })
  const found = new Set<string>()
  const classLiterals = new Set<ts.Node>()
  // A quoted key such as "className": has the same meaning as the bare name.
  const contextName = (name: ts.PropertyName) => ts.isStringLiteralLike(name) ? name.text : name.getText(source)
  const inspect = (root: ts.Node) => walkScript(root, (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) classLiterals.add(node)
  })
  walkScript(source, (node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "className" && node.initializer) inspect(node.initializer)
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "classNames" && node.initializer) inspect(node.initializer)
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["cn", "cva", "classNames"].includes(node.expression.text)) node.arguments.forEach(inspect)
    if (ts.isPropertyAssignment(node) && ["className", "classNames"].includes(contextName(node.name))) inspect(node.initializer)
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "classNames" && node.initializer) inspect(node.initializer)
  })
  // All literal parts are scanned. Class contexts reject every important token;
  // elsewhere only class-shaped tokens are flagged to avoid ordinary prose.
  // Class contexts: JSX className and classNames attributes, cn, cva and
  // classNames calls, className and classNames properties, classNames variables.
  // Bare-word tokens outside class contexts and runtime-assembled classes are
  // missed; the cost is an important utility shipping until a later review.
  walkScript(source, (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      importantClasses(node.text).filter((token) => classLiterals.has(node) || /[-:\[]/.test(token)).forEach((token) => found.add(token))
    }
  })
  return [...found].map((value) => `${path}: ${value}`)
}

describe("formulacms styles", () => {
  it("keeps tracked CSS and literal class strings free of important declarations and modifiers", () => {
    const cssViolations = cssPaths.filter((path) => important.test(readFileSync(path, "utf8")))
    const classViolations = scriptPaths.flatMap((path) => literalClassViolations(path, readFileSync(path, "utf8")))
    expect(cssViolations).toEqual([])
    expect(temporaryClassExceptions).toHaveLength(1)
    expect(classViolations).toEqual(temporaryClassExceptions.map(({ path, token }) => `${path}: ${token}`))
    for (const { path, token } of temporaryClassExceptions) {
      expect(readFileSync(path, "utf8").split(token)).toHaveLength(2)
    }
    // The starter leaves out its own overlay copy, so that one is checked only where it exists.
    for (const path of ["app/globals.css", ...["scripts/starter/overlay/app/globals.css"].filter((file) => existsSync(file))]) {
      expect(readFileSync(path, "utf8")).toContain(unlayeredSonnerCloseButton)
      expect(readFileSync(path, "utf8")).toContain(unlayeredGoToFieldRing)
    }
  })

  it("detects important modifiers in class contexts and other class-shaped literals without flagging prose", () => {
    const cases = [
      ['cva("bg-primary!")', "bg-primary!"],
      ['cva("", { variants: { tone: { primary: "bg-primary!" } } })', "bg-primary!"],
      ['const ring = ["ring-emerald-600!"] as const', "ring-emerald-600!"],
      ['const value = `size-3! ${suffix}`', "size-3!"],
      ['const view = <div className="hidden!" />', "hidden!"],
    ] as const
    for (const [content, token] of cases) expect(literalClassViolations("fixture.tsx", content)).toEqual([`fixture.tsx: ${token}`])
    // Every named class context rejects a prefix and a suffix modifier (rule D2).
    const contexts = [
      (value: string) => `const view = <div className="${value}" />`,
      (value: string) => `const view = cn("${value}")`,
      (value: string) => `const view = cva("${value}")`,
      (value: string) => `const props = { className: "${value}" }`,
      (value: string) => `const props = { "className": "${value}" }`,
      (value: string) => `const props = { classNames: { root: "${value}" } }`,
      (value: string) => `const classNames = { root: "${value}" }`,
      (value: string) => `const view = <Widget classNames={{ root: "${value}" }} />`,
      (value: string) => `const view = classNames("${value}")`,
    ]
    for (const context of contexts) {
      for (const token of ["!hidden", "hidden!"]) {
        expect(literalClassViolations("fixture.tsx", context(token))).toEqual([`fixture.tsx: ${token}`])
      }
      expect(literalClassViolations("fixture.tsx", context("We're hiring and ready"))).toEqual([])
    }
    expect(literalClassViolations("fixture.ts", `const a = "We're hiring!"; const b = "Nous recrutons !"`)).toEqual([])
  })

  it("keeps generated fixture CSS free of important declarations", async () => {
    const additive = appendMissing("", {
      file: "site/styles/tokens.css", selector: "[data-public-ui]",
      entries: [{ name: "--brand", value: "#123456" }],
    })
    expect(additive.added).toHaveLength(1)
    expect(additive.text).not.toMatch(important)

    // The generated starter omits these source-only design-system writers.
    // In the source repository they must exist and their output is checked.
    const sourceRepository = tracked.some((path) => path.startsWith("scripts/starter/overlay/"))
    const writerFiles = ["lib/design-system/classification.ts", "lib/design-system/edit.ts"]
      .filter((file) => existsSync(file))
    if (sourceRepository) expect(writerFiles).toHaveLength(2)
    if (writerFiles.length !== 2) return
    const classificationModule = "./classification"
    const editModule = "./edit"
    const { classifyStylingSystem } = await import(classificationModule)
    const { planDeclarationEdit } = await import(editModule)
    const files = [
      { path: "app/globals.css", content: '@import "tailwindcss";\n@layer public-tokens { [data-public-ui] { --brand: #123456; } }' },
      { path: "components/public/example.tsx", content: 'export function Example() { return <div data-public-ui className="text-brand" /> }' },
    ]
    const inventory = buildDesignSystemInventory(files)
    const declaration = inventory.declarations.find((entry) => entry.name === "--brand")
    expect(declaration).toBeDefined()
    const result = planDeclarationEdit({ files, inventory, classification: classifyStylingSystem(files), request: { declarationId: declaration!.id, nextValue: "#654321" } })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.nextSource).not.toMatch(important)
    // authoring/persist.ts writes TS/TSX, and visual-tweak/write.ts writes
    // class strings; neither emits a CSS stylesheet.
  })
})
