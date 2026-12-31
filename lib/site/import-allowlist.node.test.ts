import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { scaffoldBlock, type BlockSpec } from "../blocks/authoring/scaffold"
import { scaffoldContentType } from "../content-types/authoring/scaffold"
import { parseContentTypeSpecJson } from "../content-types/authoring/spec"
import { HEAVY_INTERACTION_PACKAGES } from "../blocks/authoring/renderer-safety"
import { ALLOWED_MOTHER_MODULES, checkSiteFileImports, checkSiteImports } from "./import-allowlist"

// Fixture children live in a temporary folder outside the repository.
const roots: string[] = []
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function child(): string {
  const root = mkdtempSync(join(tmpdir(), "site-import-allowlist-"))
  roots.push(root)
  const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  put(".formulacms/place.json", JSON.stringify({ format: 1, place: "child" }))
  put("site/blocks.manifest.json", JSON.stringify({ $format: 1, blocks: [] }))
  put("site/content-types.manifest.json", JSON.stringify({ $format: 1, contentTypes: [] }))
  return root
}

const ok = (path: string, source: string) => expect(checkSiteFileImports(path, source)).toEqual([])
const refused = (path: string, source: string) => checkSiteFileImports(path, source)
const FILE = "site/blocks/offer/renderer.tsx"

const bannerSpec: BlockSpec = {
  type: "owner-banner",
  label: "Owner banner",
  description: "A banner with a title, text, picture and buttons",
  icon: "Layers",
  group: "heroes",
  primary: {
    kind: "group",
    fields: {
      title: { kind: "text" },
      subtitle: { kind: "richText", optional: true, config: { profile: "inline" } },
      image: { kind: "image", optional: true },
    },
  },
  items: { item: { kind: "ref", ref: "button" }, max: 2 },
}

function contentTypeSpec(blockBody: boolean) {
  return parseContentTypeSpecJson(JSON.stringify({
    type: blockBody ? "owner-story" : "owner-note",
    labels: { en: { singular: "Owner story", plural: "Owner stories" } },
    renderer: "custom",
    routing: { pathPrefix: blockBody ? "stories" : "notes" },
    capabilities: { blockBody, revisions: true, scheduling: true, presence: true, requiresBodyContent: false },
    sharedFields: {
      level: { kind: "select", public: true, config: { options: ["a", "b"], default: "a", labels: { a: "A", b: "B" } } },
      startsAt: { kind: "datetime", public: true },
    },
    localizedFields: { summary: { kind: "text", optional: true, public: true } },
    referenceCard: { title: { scope: "localized", field: "title" } },
  }))
}

describe("what the scaffolds write into site/ passes", () => {
  test("block scaffold: deterministic renderer and a renderer with every kit helper", () => {
    const root = child()
    const body = [
      "<>", "<PageHeading />", "<RichText />", "<Text />", "<Buttons />", "<KitImage />",
      "<RichTextContent />", "<BlockImage />", "<BlockButtons />", "<BlockIcon />", "</>",
    ].join("\n")
    for (const custom of [undefined, body]) {
      const out = scaffoldBlock(bannerSpec, { root, customRendererBody: custom })
      expect(out.descriptorPath).toBe("site/blocks/owner-banner/descriptor.ts")
      expect(out.rendererPath).toBe("site/blocks/owner-banner/renderer.tsx")
      // The helper imports must be in the output, or this test proves nothing.
      if (custom) expect(out.rendererSource).toContain('"@/components/blocks/render-helpers"')
      expect(out.rendererSource).toContain('"@/components/block-kit"')
      expect(out.descriptorSource).toContain('"@/convex/lib/blocks/primitives"')
      expect(checkSiteImports([
        { path: out.descriptorPath, source: out.descriptorSource },
        { path: out.rendererPath, source: out.rendererSource },
      ])).toEqual([])
    }
  })

  test.each([true, false])("content type scaffold with block body %s", (blockBody) => {
    const root = child()
    const out = scaffoldContentType(contentTypeSpec(blockBody), root)
    expect(out.descriptorPath).toMatch(/^site\/content-types\/owner-(?:story|note)\/descriptor\.ts$/)
    expect(out.rendererPath).toMatch(/^site\/content-types\/owner-(?:story|note)\/renderer\.tsx$/)
    expect(out.rendererSource).toContain("@/site/content-types/")
    expect(out.rendererSource).toContain('"@/convex/lib/contentTypes/exposure"')
    expect(out.rendererSource).toContain('"@/components/content-types/types"')
    if (blockBody) expect(out.rendererSource).toContain('"@/components/blocks/block-list"')
    else expect(out.rendererSource).toContain('"@/components/block-kit"')
    expect(checkSiteImports([
      { path: out.descriptorPath, source: out.descriptorSource },
      { path: out.rendererPath!, source: out.rendererSource! },
    ])).toEqual([])
  })
})

describe("the list", () => {
  test("accepts every listed module, written with @/, and its index form", () => {
    for (const entry of ALLOWED_MOTHER_MODULES) {
      ok(FILE, `import * as m from "@/${entry.path}"\nexport { m }`)
      ok(FILE, `import type { T } from "@/${entry.path}/index"`)
    }
  })

  test("accepts the typed names of the owner's Convex functions and the hook that gives a sample", () => {
    ok("site/parts/booked-seats.tsx", 'import { api } from "@/convex/_generated/api"\nimport { useLiveData } from "@/lib/site/live-data"\nexport const a = [api, useLiveData]')
  })

  test("accepts site imports, packages, assets and every import syntax with a plain string", () => {
    ok(FILE, [
      'import { helper } from "./helper"',
      'import type { Shape } from "../shared/shape"',
      'import { other } from "@/site/blocks/other/descriptor"',
      'import "./offer.css"',
      'import "../styles/tokens.css"',
      'import picture from "./offer.webp"',
      'import data from "./offer.json"',
      'import React from "react"',
      'import Link from "next/link"',
      'import { ArrowRight } from "lucide-react"',
      'import { v } from "convex/values"',
      'import { clsx } from "clsx"',
      'import { thing } from "@scope/package/sub-path"',
      'import { join } from "node:path"',
      'export { x } from "./x"',
      'export * from "./y"',
      'export type { Z } from "./z"',
      'type T = import("./types").Shape',
      'const lazy = () => import("./lazy")',
      'const lazyTemplate = () => import(`./lazy`)',
      'const old = require("./old")',
      'import legacy = require("legacy-package")',
    ].join("\n"))
  })

  test("a file that is not a script is skipped; a script outside site/ is named", () => {
    expect(checkSiteFileImports("site/styles/tokens.css", "@import '../../app/globals.css';")).toEqual([])
    expect(checkSiteFileImports("site/text/en.json", "{}")).toEqual([])
    const outside = checkSiteFileImports("lib/x.ts", 'import "react"')
    expect(outside).toHaveLength(1)
    expect(outside[0].message).toContain("not a file under site/")
  })

  test("refuses a formulacms module that is not on the list, and says what to do", () => {
    const [refusal, ...rest] = refused(FILE, 'import { ContactForm } from "@/lib/forms/contact-form-client"')
    expect(rest).toEqual([])
    expect(refusal.file).toBe(FILE)
    expect(refusal.specifier).toBe("@/lib/forms/contact-form-client")
    expect(refusal.message).toContain(FILE)
    expect(refusal.message).toContain('"@/lib/forms/contact-form-client"')
    expect(refusal.message).toContain("not on the list")
    expect(refusal.message).toContain("Copy what you need into site/")
    // A sub-path of a listed module is not listed itself.
    expect(refused(FILE, 'import x from "@/components/block-kit/accordion"')).toHaveLength(1)
    expect(refused(FILE, 'import x from "@/convex/lib/blocks/hero"')).toHaveLength(1)
    expect(refused(FILE, 'import x from "@/app/globals.css"')).toHaveLength(1)
    // With this provider a part would show its sample to visitors for ever.
    expect(refused(FILE, 'import { SampleDataProvider } from "@/lib/site/sample-data"')).toHaveLength(1)
  })

  test("refuses a relative path that leaves site/; names the @/ form when the module is listed", () => {
    const listed = refused(FILE, 'import { resolveLink } from "../../../lib/blocks/links"')
    expect(listed).toHaveLength(1)
    expect(listed[0].message).toContain("leaves the site/ folder")
    expect(listed[0].message).toContain('"@/lib/blocks/links"')
    const unlisted = refused(FILE, 'import { x } from "../../../lib/forms/contact-form-client"')
    expect(unlisted).toHaveLength(1)
    expect(unlisted[0].message).toContain("leaves the site/ folder")
    expect(unlisted[0].message).not.toContain('Write it as "@/')
    expect(refused(FILE, 'import "../../../app/globals.css"')).toHaveLength(1)
    expect(refused("site/a.ts", 'import x from "../../../../outside"')).toHaveLength(1)
    expect(refused(FILE, 'import x from "@/../outside"')).toHaveLength(1)
  })

  test.each(HEAVY_INTERACTION_PACKAGES)("takes the package %s in a part, and refuses it in a renderer with the place where it belongs", (name) => {
    ok("site/parts/move-cards.tsx", `"use client"\nimport x from "${name}"\nimport y from "${name}/more"`)
    const [refusal, ...rest] = refused(FILE, `import x from "${name}"`)
    expect(rest).toEqual([])
    expect(refusal.message).toContain(`${FILE} imports "${name}"`)
    expect(refusal.message).toContain("Put this in a client part in site/parts")
    expect(refused(FILE, `import x from "${name}/more"`)).toHaveLength(1)
  })

  test("refuses a computed import() or require(), and still reads the plain ones", () => {
    const result = refused(FILE, ['const a = (n: string) => import(n)', 'const b = (n: string) => import(`./${n}`)', 'const c = (n: string) => require(n)', 'import ok from "react"'].join("\n"))
    expect(result).toHaveLength(3)
    expect(result[0].message).toContain("line 1")
    expect(result[0].message).toContain("import()")
    expect(result[2].message).toContain("require()")
    expect(result.every((entry) => entry.message.startsWith(FILE))).toBe(true)
  })

  test("a file that does not parse gives one refusal that names it, and never throws", () => {
    for (const source of ["import { from", "export const = ;", "const x = <div>", "\u0000\u0001"]) {
      const result = checkSiteFileImports(FILE, source)
      expect(result).toHaveLength(1)
      expect(result[0].message).toContain(FILE)
      expect(result[0].message).toContain("could not be read")
    }
    expect(() => checkSiteImports([{ path: "site/a.ts", source: "import {" }, { path: "site/b.ts", source: 'import "react"' }])).not.toThrow()
  })

  test("refuses a name that is neither a package nor a path", () => {
    expect(refused(FILE, 'import x from "https://example.com/x.js"')).toHaveLength(1)
    expect(refused(FILE, 'import x from "/abs/path"')).toHaveLength(1)
  })
})

describe("a worker, and a package name with ..", () => {
  const check = (source: string) => checkSiteFileImports("site/parts/a.tsx", source).map(({ message }) => message)

  test("the address of a worker is judged as an import; any other address is not", () => {
    for (const name of ["Worker", "SharedWorker", "window.Worker"]) {
      expect(check(`new ${name}(new URL("../../lib/w.ts", import.meta.url))`)).toEqual([expect.stringContaining('"../../lib/w.ts", which leaves the site/ folder')])
      expect(check(`new ${name}(new URL("./w.ts", import.meta.url), { type: "module" })`)).toEqual([])
    }
    expect(check(`const at = "../../lib/w.ts"; new Worker(new URL(at, import.meta.url))`)).toEqual([expect.stringContaining("a worker with a computed module name")])
    expect(check(`new Worker(new URL("some-package/worker.js", import.meta.url))`)).toEqual([])
    expect(check(`new Worker(new URL("https://example.com/w.js", import.meta.url)); new Worker("/w.js")`)).toEqual([])
    expect(check(`new Request(new URL("../../public/x.json", import.meta.url))`)).toEqual([])
  })

  test("a package name does not climb out of the package", () => {
    for (const name of ["next/../../lib/utils", "@scope/a/b/../../../x", "next/.."]) {
      expect(check(`import x from "${name}"`), name).toEqual([expect.stringContaining("is not a package name")])
    }
    expect(check(`import x from "a/b..c"`)).toEqual([])
  })
})

describe("declaration files", () => {
  const kinds = ["theme.d.ts", "theme.d.mts", "theme.d.cts"]

  test.each(kinds)("%s passes, with a plain interface and with an ambient module", (name) => {
    ok(`site/types/${name}`, "export interface Theme { brand: string }\n")
    ok(`site/types/${name}`, 'declare module "leaflet-plugin" {\n  export const plugin: number\n}\n')
    ok(`site/types/${name}`, 'import type { Link } from "@/lib/blocks/links"\nexport type Where = Link\n')
  })

  test.each(kinds)("%s keeps its imports checked", (name) => {
    const result = refused(`site/types/${name}`, 'import type { X } from "@/lib/foo"\nexport type Y = X\n')
    expect(result).toHaveLength(1)
    expect(result[0].specifier).toBe("@/lib/foo")
    expect(result[0].message).toContain("not on the list")
  })

  test.each(kinds)("%s with a syntax error gives the normal message and never throws", (name) => {
    const result = refused(`site/types/${name}`, "export interface {\n")
    expect(result).toHaveLength(1)
    expect(result[0].message).toContain(`site/types/${name}`)
    expect(result[0].message).toContain("could not be read")
  })
})

describe("test files in site/", () => {
  const OUTSIDE = 'import { x } from "@/lib/foo"\nimport { y } from "../../../lib/y"\nimport z from "https://example.com/z.js"\nconst a = require(name)\nexport const b = [x, y, z, a]\n'

  test("a test file may import anything: the list does not apply to it", () => {
    for (const path of ["site/blocks/offer/renderer.test.tsx", "site/blocks/offer/descriptor.test.ts", "site/lib/helper.test.ts", "site/a/b/deep.test.tsx"]) ok(path, OUTSIDE)
  })

  test("the same imports in a normal file are refused", () => {
    expect(refused("site/blocks/offer/renderer.tsx", OUTSIDE).length).toBeGreaterThan(0)
    expect(refused("site/lib/helper.ts", 'import { x } from "@/lib/foo"\nexport const b = x\n')).toHaveLength(1)
  })

  test.each([
    ["@/site/blocks/offer/renderer.test", "with no extension"],
    ["@/site/blocks/offer/renderer.test.tsx", "with its extension"],
    ["./renderer.test", "a relative path with no extension"],
    ["./renderer.test.tsx", "a relative path with its extension"],
    ["../offer/descriptor.test.ts", "a relative path that climbs"],
    ["./renderer.test.js", "with a .js extension"],
    ["@/site/lib/helper.test", "a helper test file"],
  ])("a normal file that imports the test file %s (%s) is refused, so a test file is no way around the list", (specifier) => {
    const result = refused(FILE, `import { x } from "${specifier}"\nexport const b = x\n`)
    expect(result).toHaveLength(1)
    expect(result[0].message).toContain(FILE)
    expect(result[0].message).toContain(`"${specifier}"`)
    expect(result[0].message).toContain("test file")
    expect(result[0].message).not.toMatch(/allowlist|authoring/i)
    // The same holds for a re-export and a dynamic import.
    expect(refused(FILE, `export { x } from "${specifier}"\n`)).toHaveLength(1)
    expect(refused(FILE, `export const load = () => import("${specifier}")\n`)).toHaveLength(1)
  })

  test("a test file may import another test file; a name that only looks like a test file is an ordinary module", () => {
    ok("site/blocks/offer/renderer.test.tsx", 'import { x } from "./helper.test"\nexport const b = x\n')
    for (const specifier of ["./latest", "./contest.ts", "@/site/blocks/offer/attest", "./test", "./my.testing", "./renderer.tests"]) {
      ok(FILE, `import { x } from "${specifier}"\nexport const b = x\n`)
    }
  })
})
