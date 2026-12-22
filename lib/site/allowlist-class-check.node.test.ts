import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, posix } from "node:path"
import ts from "typescript"
import { describe, expect, test } from "vitest"
import { ALLOWED_MOTHER_MODULES } from "./import-allowlist"
import { checkLookFields, checkSiteLookFields } from "./look-field-check"

const root = process.cwd()
const EXTENSIONS = [".ts", ".tsx", ".d.ts", "/index.ts", "/index.tsx"]
const VISIBLE_ATTRIBUTES = new Set(["alt", "title", "placeholder", "aria-label"])

function moduleFile(path: string): string | undefined {
  return EXTENSIONS.map((extension) => `${path}${extension}`).find((file) => existsSync(join(root, file)))
}

/**
 * Look and visitor text in a source file: a `className` or `class` attribute
 * or property value, text between JSX tags, a string child in braces, and the
 * text attributes `alt`, `title`, `placeholder` and `aria-label`. A type
 * member such as `className: string` carries no value, so it is not a hit.
 */
function lookFindings(file: string, source: string): string[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const script = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const found: string[] = []
  const report = (node: ts.Node, what: string) => found.push(`${file}:${script.getLineAndCharacterOfPosition(node.getStart(script)).line + 1}: ${what}`)
  const classWord = (name: string) => name === "className" || name === "class"
  function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(script)
      if (classWord(name)) report(node, `${name} attribute`)
      else if (VISIBLE_ATTRIBUTES.has(name) && node.initializer && ts.isStringLiteral(node.initializer)) report(node, `${name} text`)
    } else if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const name = ts.isShorthandPropertyAssignment(node) ? node.name.text : ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name) ? node.name.text : ""
      if (classWord(name)) report(node, `${name} value`)
    } else if (ts.isJsxText(node) && node.text.trim() !== "") {
      report(node, `JSX text "${node.text.trim().slice(0, 30)}"`)
    } else if (ts.isJsxExpression(node) && node.expression && ts.isStringLiteralLike(node.expression) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      report(node, `JSX text "${node.expression.text.slice(0, 30)}"`)
    }
    ts.forEachChild(node, visit)
  }
  visit(script)
  return found
}

const behaviour = ALLOWED_MOTHER_MODULES.filter((entry) => entry.kind === "behaviour")

describe("allowlisted modules carry no look and no visitor text", () => {
  test("every listed module exists, once, outside site/ and scripts/starter", () => {
    const paths = ALLOWED_MOTHER_MODULES.map((entry) => entry.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) {
      expect(moduleFile(path), `${path} must exist today (list only modules that exist now)`).toBeDefined()
      expect(path).not.toMatch(/^(?:site|scripts)\//)
    }
    expect(ALLOWED_MOTHER_MODULES.every((entry) => entry.reason.length > 0)).toBe(true)
  })

  test("modules that hold look today are frozen, not behaviour", () => {
    const frozen = ALLOWED_MOTHER_MODULES.filter((entry) => entry.kind === "frozen").map((entry) => entry.path)
    expect(frozen).toEqual(expect.arrayContaining([
      "components/block-kit", "components/blocks/render-helpers", "components/blocks/block-list",
      "components/blocks/_shared/default-block-body", "lib/media/image-presentation",
    ]))
    // These hold class names today. A hit here means the entry is in the wrong class.
    for (const path of ["components/block-kit", "components/blocks/render-helpers", "components/blocks/block-list", "components/blocks/_shared/default-block-body"]) {
      const file = moduleFile(path)!
      expect(lookFindings(file, readFileSync(join(root, file), "utf8")).length, `${path} holds look today`).toBeGreaterThan(0)
    }
  })

  test.each(behaviour.map((entry) => [entry.path]))("behaviour module %s has no class name and no JSX text", (path) => {
    const file = moduleFile(path)!
    expect(lookFindings(file, readFileSync(join(root, file), "utf8"))).toEqual([])
  })

  test("a planted className or JSX text in a listed module is caught", () => {
    const real = moduleFile("lib/utils")!
    const source = readFileSync(join(root, real), "utf8")
    expect(lookFindings(real, source)).toEqual([])
    expect(lookFindings(real, `${source}\nexport const planted = { className: "p-4 text-red-500" }\n`)).toHaveLength(1)
    expect(lookFindings(real, `${source}\nexport const planted = { "class": "p-4" }\n`)).toHaveLength(1)
    expect(lookFindings("lib/utils.tsx", `${source}\nexport const a = <div className="p-4" />\n`)).toHaveLength(1)
    expect(lookFindings("lib/utils.tsx", `${source}\nexport const b = <p>Read more</p>\n`)).toEqual([expect.stringContaining('JSX text "Read more"')])
    expect(lookFindings("lib/utils.tsx", `${source}\nexport const c = <p>{"Read more"}</p>\n`)).toHaveLength(1)
    expect(lookFindings("lib/utils.tsx", `${source}\nexport const d = <img alt="A cat" src={x} />\n`)).toHaveLength(1)
    // A type member and an expression child are not look and not text.
    expect(lookFindings("lib/utils.tsx", `${source}\nexport type T = { className: string }\nexport const e = <p>{value}</p>\n`)).toEqual([])
  })

  test("the list module never imports scripts/starter and nothing Convex bundles imports it", () => {
    for (const path of ["lib/site/import-allowlist.ts", "lib/site/look-field-check.ts"]) {
      expect(readFileSync(join(root, path), "utf8")).not.toMatch(/(?:from|import\s*\()\s*["'][^"']*scripts\/starter/)
    }
    const importers: string[] = []
    function walk(directory: string) {
      for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
        const path = posix.join(directory, entry.name)
        if (entry.isDirectory()) { if (entry.name !== "node_modules" && entry.name !== "_generated") walk(path); continue }
        if (/\.tsx?$/.test(entry.name) && /lib\/site\/(?:import-allowlist|look-field-check)/.test(readFileSync(join(root, path), "utf8"))) importers.push(path)
      }
    }
    walk("convex")
    expect(importers).toEqual([])
  })
})

describe("look field check", () => {
  test("the shipped button group keeps its variant select (a style name, not a colour, size or spacing)", () => {
    const path = "convex/lib/blocks/fields.ts"
    expect(checkLookFields(path, readFileSync(join(root, path), "utf8"))).toEqual([])
  })

  const header = 'import { group, text, select, number, image } from "@/convex/lib/blocks/primitives"\n'
  test.each([
    ["a colour select", 'const a = group({ backgroundColor: select({ options: ["red", "blue"], default: "red" }) })'],
    ["a size number", "const a = group({ fontSize: number({}) })"],
    ["a spacing number, optional", "const a = group({ paddingTop: number({}).optional() })"],
    ["a text colour field", "const a = group({ textColour: text().optional().public() })"],
    ["an alignment select", 'const a = group({ "text-align": select({ options: ["left", "right"], default: "left" }) })'],
  ])("fails %s", (_name, body) => {
    const problems = checkLookFields("site/blocks/offer/descriptor.ts", `${header}${body}\n`)
    expect(problems).toHaveLength(1)
    expect(problems[0].file).toBe("site/blocks/offer/descriptor.ts")
    expect(problems[0].message).toContain("site/blocks/offer/descriptor.ts")
    expect(problems[0].message).toContain("design tokens")
  })

  test("fails a look field kind that is not an editable kind", () => {
    const problems = checkLookFields("site/blocks/offer/descriptor.ts", 'import { group, color } from "@/convex/lib/blocks/primitives"\nconst a = group({ accent: color() })\n')
    expect(problems.map((problem) => problem.name)).toEqual(["color"])
  })

  test("passes content fields, an image with a size in its sample, width and height content, and a local helper", () => {
    expect(checkLookFields("site/blocks/offer/descriptor.ts", `${header}const widthField = group({ videoWidth: number({}), videoHeight: number({}) })\nconst sizeOf = () => 1\nconst a = group({ title: text(), picture: image(), caption: text().optional() })\nconst sample = { image: { width: 1500, height: 1201 } }\nsizeOf()\n`)).toEqual([])
  })

  test("passes names that are also content, such as a product size or colour", () => {
    expect(checkLookFields("site/content-types/product/descriptor.ts", `${header}const a = group({ size: select({ options: ["S", "M"], default: "S" }), color: text(), width: number({}), weight: number({}), height: number({}), shoeSize: number({}), background: text(), margin: number({}) })\n`)).toEqual([])
  })

  describe("a renamed import and a namespace import see the real factory name", () => {
    const lanes = [
      ["a block descriptor", "site/blocks/offer/descriptor.ts"],
      ["a content type descriptor", "site/content-types/product/descriptor.ts"],
    ]
    // Also the spellings that the import list accepts: with a script extension, and with /index.
    // The last five name the blocks barrel, which exports the same field builders (`export * from "./primitives"`).
    const MODULES = [
      "@/convex/lib/blocks/primitives", "@/convex/lib/blocks/fields", "../../lib/primitives",
      "@/convex/lib/blocks/primitives.ts", "@/convex/lib/blocks/fields.js", "../../lib/primitives.mts",
      "@/convex/lib/blocks/primitives/index", "../../lib/fields/index.ts",
      "@/convex/lib/blocks", "@/convex/lib/blocks/index", "@/convex/lib/blocks/index.ts", "@/convex/lib/blocks/index.js", "../../convex/lib/blocks",
    ]
    // One test per lane and spelling, so that one wrong spelling never hides another.
    const spellings = lanes.flatMap(([lane, path]) => MODULES.map((from) => [lane, from, path]))

    const LOOK_BODIES = [
      "const a = group({ fontSize: n({}) })",
      'const a = group({ backgroundColor: pick({ options: ["red"], default: "red" }) })',
      "const a = group({ paddingTop: n({}).optional() })",
      "const a = group({ textColour: t().optional().public() })",
    ]
    const NAMESPACE_BODIES = [
      "const a = p.group({ fontSize: p.number({}) })",
      'const a = p.group({ backgroundColor: p.select({ options: ["red"], default: "red" }) })',
      "const a = p.group({ paddingTop: p.number({}).optional() })",
      "const a = p.group({ textColour: p.text().optional().public() })",
    ]

    test.each(spellings)("a look name behind a renamed factory is refused in %s, from %s", (_lane, from, path) => {
      const renamed = `import { group, number as n, select as pick, text as t } from "${from}"\n`
      for (const body of LOOK_BODIES) {
        expect(checkLookFields(path, `${renamed}${body}\n`), `${from}: ${body}`).toHaveLength(1)
      }
    })

    test.each(spellings)("a look name behind a namespace factory is refused in %s, from %s", (_lane, from, path) => {
      const namespace = `import * as p from "${from}"\n`
      for (const body of NAMESPACE_BODIES) {
        expect(checkLookFields(path, `${namespace}${body}\n`), `${from}: ${body}`).toHaveLength(1)
      }
    })

    test.each(spellings)("a look name behind a plain factory is refused in %s, from %s", (_lane, from, path) => {
      const plain = `import { group, number, select, text } from "${from}"\n`
      for (const body of [
        "const a = group({ fontSize: number({}) })",
        'const a = group({ backgroundColor: select({ options: ["red"], default: "red" }) })',
        "const a = group({ paddingTop: number({}).optional() })",
        "const a = group({ textColour: text().optional().public() })",
      ]) {
        expect(checkLookFields(path, `${plain}${body}\n`), `${from}: ${body}`).toHaveLength(1)
      }
    })

    test.each(spellings)("a look kind is refused in %s, from %s, and named by its real name", (_lane, from, path) => {
      const renamed = checkLookFields(path, `import { group, color as c } from "${from}"\nconst a = group({ accent: c() })\n`)
      expect(renamed.map((problem) => problem.name), `${from}: color as c`).toEqual(["color"])
      const namespace = checkLookFields(path, `import * as p from "${from}"\nconst a = p.group({ accent: p.color() })\n`)
      expect(namespace.map((problem) => problem.name), `${from}: p.color()`).toEqual(["color"])
      const plain = checkLookFields(path, `import { group, color } from "${from}"\nconst a = group({ accent: color() })\n`)
      expect(plain.map((problem) => problem.name), `${from}: color`).toEqual(["color"])
    })

    test.each(spellings)("the content names size, color, width, weight and height still pass in %s, from %s, in plain, renamed and namespace form", (_lane, from, path) => {
      const fields = 'size: SELECT({ options: ["S", "M"], default: "S" }), color: TEXT(), width: NUMBER({}), weight: NUMBER({}), height: NUMBER({}), shoeSize: NUMBER({}), background: TEXT(), margin: NUMBER({})'
      const plain = `import { group, number, select, text } from "${from}"\nconst a = group({ ${fields.replace(/SELECT/g, "select").replace(/TEXT/g, "text").replace(/NUMBER/g, "number")} })\n`
      expect(checkLookFields(path, plain), `${from}: plain`).toEqual([])
      const renamed = `import { group as g, number as n, select as pick, text as t } from "${from}"\nconst a = g({ ${fields.replace(/SELECT/g, "pick").replace(/TEXT/g, "t").replace(/NUMBER/g, "n")} })\n`
      expect(checkLookFields(path, renamed), `${from}: renamed`).toEqual([])
      const namespace = `import * as p from "${from}"\nconst a = p.group({ ${fields.replace(/SELECT/g, "p.select").replace(/TEXT/g, "p.text").replace(/NUMBER/g, "p.number")} })\n`
      expect(checkLookFields(path, namespace), `${from}: namespace`).toEqual([])
    })

    test("a name that only looks like a factory is not one: a local number() and an unrelated namespace pass", () => {
      const path = "site/blocks/offer/descriptor.ts"
      expect(checkLookFields(path, 'import * as other from "@/lib/utils"\nconst a = { fontSize: other.number({}) }\n')).toEqual([])
      expect(checkLookFields(path, 'import { number as n } from "some-package"\nconst a = { fontSize: n({}) }\n')).toEqual([])
    })

    test.each(lanes)("an unrelated module whose path only ends in blocks is not a field builder in %s", (_lane, path) => {
      // Renamed and namespace form: a plain `number(...)` keeps its written name whatever the module is, so it says nothing about the module.
      for (const from of ["some-package/blocks", "some-package/blocks/index.ts", "@/lib/blocks", "../../lib/blocks", "my-convex/lib/blocks", "@/convex/lib/blocks/hero"]) {
        expect(checkLookFields(path, `import { number as n, select as pick } from "${from}"\nconst a = { fontSize: n({}), backgroundColor: pick({}) }\n`), `${from}: renamed`).toEqual([])
        expect(checkLookFields(path, `import * as p from "${from}"\nconst a = { fontSize: p.number({}), accent: p.color() }\n`), `${from}: namespace`).toEqual([])
        expect(checkLookFields(path, `import { color as c } from "${from}"\nconst a = { accent: c() }\n`), `${from}: color as c`).toEqual([])
      }
    })
  })

  test("the site selection reads only block and content type descriptors under site/", () => {
    const bad = `${header}const a = group({ backgroundColor: text() })\n`
    const problems = checkSiteLookFields([
      { path: "site/blocks/offer/descriptor.ts", source: bad },
      { path: "site/content-types/story/descriptor.ts", source: bad },
      { path: "site/blocks/offer/renderer.tsx", source: bad },
      { path: "convex/lib/blocks/hero.ts", source: bad },
    ])
    expect(problems.map((problem) => problem.file)).toEqual(["site/blocks/offer/descriptor.ts", "site/content-types/story/descriptor.ts"])
  })
})
