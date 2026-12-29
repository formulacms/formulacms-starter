import { ESLint } from "eslint"
import { describe, expect, test } from "vitest"
import { ALLOWED_MOTHER_MODULES, SCRIPT_EXTENSION, checkSiteFileImports } from "./import-allowlist"
import allowedModules from "./import-allowlist.json"

// ESLint (the editor) and the site check (the build) read one list:
// lib/site/import-allowlist.json. These tests lint text with the repository's
// own eslint.config.mjs; no file is written.

const eslint = new ESLint({ cwd: process.cwd() })

async function refusedImports(path: string, source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: path })
  return result.messages.filter((message) => message.ruleId === "no-restricted-imports").map((message) => message.message)
}

describe("ESLint for site/**", () => {
  test("a refused import shows in the editor with the plain message; an allowed one does not", async () => {
    const path = "site/blocks/promo/renderer.tsx"
    const refused = await refusedImports(path, `import { x } from "@/lib/foo"\nexport const a = x\n`)
    expect(refused).toHaveLength(1)
    expect(refused[0]).toContain("not on the list")
    expect(refused[0]).toContain("lib/site/import-allowlist.json")
    expect(await refusedImports(path, `import { cn } from "@/lib/utils"\nexport const a = cn\n`)).toEqual([])
    expect(await refusedImports(path, `import { api } from "@/convex/_generated/api"\nimport { useLiveData } from "@/lib/site/live-data"\nexport const a = [api, useLiveData]\n`)).toEqual([])
    expect(await refusedImports(path, `import { SampleDataProvider } from "@/lib/site/sample-data"\nexport const a = SampleDataProvider\n`)).toHaveLength(1)
    expect(await refusedImports(path, `import { y } from "@/site/blocks/promo/descriptor"\nexport const a = y\n`)).toEqual([])
    expect(await refusedImports(path, `import { useState } from "react"\nimport { z } from "./descriptor"\nexport const a = [useState, z]\n`)).toEqual([])
  })

  test("it reads the same list as the site check: every listed module passes in both, and unlisted ones are refused by both", async () => {
    expect(ALLOWED_MOTHER_MODULES).toEqual(allowedModules.modules)
    const path = "site/blocks/promo/renderer.tsx"
    for (const entry of ALLOWED_MOTHER_MODULES) {
      for (const specifier of [`@/${entry.path}`, `@/${entry.path}/index`, `@/${entry.path}.ts`]) {
        const source = `import * as m from "${specifier}"\nexport const a = m\n`
        expect(await refusedImports(path, source), specifier).toEqual([])
        expect(checkSiteFileImports(path, source), specifier).toEqual([])
      }
    }
    for (const specifier of ["@/lib/foo", "@/components/ui/button", "@/lib/utils2", "@/convex/lib/blocks/promoo", "@/lib"]) {
      const source = `import * as m from "${specifier}"\nexport const a = m\n`
      expect(await refusedImports(path, source), specifier).toHaveLength(1)
      expect(checkSiteFileImports(path, source), specifier).toHaveLength(1)
    }
  }, 120_000)

  const OUTSIDE_LIST = `import { x } from "@/lib/foo"\nimport { y } from "@/components/ui/button"\nexport const a = [x, y]\n`

  test("a test file may import anything: the list does not apply to it (both readers)", async () => {
    for (const path of ["site/blocks/promo/renderer.test.tsx", "site/blocks/promo/descriptor.test.ts", "site/lib/helper.test.ts"]) {
      expect(await refusedImports(path, OUTSIDE_LIST), path).toEqual([])
      expect(checkSiteFileImports(path, OUTSIDE_LIST), path).toEqual([])
    }
    // A test file may import another test file.
    expect(await refusedImports("site/blocks/promo/renderer.test.tsx", `import { x } from "./helper.test"\nexport const a = x\n`)).toEqual([])
  })

  test("a normal file with the same imports is refused (both readers)", async () => {
    expect(await refusedImports("site/blocks/promo/renderer.tsx", OUTSIDE_LIST)).toHaveLength(2)
    expect(checkSiteFileImports("site/blocks/promo/renderer.tsx", OUTSIDE_LIST)).toHaveLength(2)
  })

  test("a normal file that imports a test file is refused, so a test file is no way around the list (both readers)", async () => {
    const path = "site/blocks/promo/renderer.tsx"
    for (const specifier of [
      "@/site/blocks/promo/renderer.test", "@/site/blocks/promo/renderer.test.tsx", "./renderer.test", "./renderer.test.tsx",
      "../promo/descriptor.test.ts", "./renderer.test.js", "@/site/lib/helper.test",
    ]) {
      const source = `import { x } from "${specifier}"\nexport const a = x\n`
      const refused = await refusedImports(path, source)
      expect(refused, specifier).toHaveLength(1)
      expect(refused[0]).toContain("test file")
      expect(checkSiteFileImports(path, source), specifier).toHaveLength(1)
    }
    // A name that only looks like a test file is an ordinary module.
    for (const specifier of ["./latest", "./contest.ts", "@/site/blocks/promo/attest", "./test", "./renderer.tests", "react"]) {
      const source = `import x from "${specifier}"\nexport const a = x\n`
      expect(await refusedImports(path, source), specifier).toEqual([])
      expect(checkSiteFileImports(path, source), specifier).toEqual([])
    }
  })

  // Every file ending that the site check reads. ESLint's glob for site/ must
  // read the same endings, so that the editor shows what the build refuses.
  const SITE_SCRIPT_ENDINGS = ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"]

  describe.each(SITE_SCRIPT_ENDINGS)("a .%s file under site/", (ending) => {
    test("both readers allow a listed module, refuse an unlisted one (import and re-export) and refuse a test file import", async () => {
      const path = `site/lib/helper.${ending}`
      const listed = ALLOWED_MOTHER_MODULES[0].path
      const allowed = `import * as m from "@/${listed}"\nexport const a = m\n`
      expect.soft(await refusedImports(path, allowed), "listed module: ESLint").toEqual([])
      expect.soft(checkSiteFileImports(path, allowed), "listed module: site check").toEqual([])
      const refusedSources = {
        "unlisted import": `import { x } from "@/lib/foo"\nexport const a = x\n`,
        "unlisted re-export": `export { x } from "@/lib/foo"\n`,
        "test file import": `import { x } from "./helper.test"\nexport const a = x\n`,
      }
      for (const [what, source] of Object.entries(refusedSources)) {
        expect.soft(await refusedImports(path, source), `${what}: ESLint`).toHaveLength(1)
        expect.soft(checkSiteFileImports(path, source), `${what}: site check`).toHaveLength(1)
      }
    }, 60_000)
  })

  test("the endings above are every ending that the site check reads", () => {
    const probe = `import { x } from "@/lib/foo"\nexport const a = x\n`
    const letters = "abcdefghijklmnopqrstuvwxyz"
    const candidates: string[] = []
    const extend = (prefix: string) => {
      if (prefix) candidates.push(prefix)
      if (prefix.length < 4) for (const letter of letters) extend(prefix + letter)
    }
    extend("")
    const read = candidates.filter((ending) => checkSiteFileImports(`site/lib/helper.${ending}`, probe).length > 0)
    expect(read.sort()).toEqual([...SITE_SCRIPT_ENDINGS].sort())
    const named = candidates.filter((ending) => SCRIPT_EXTENSION.test(`helper.${ending}`))
    expect(named.sort()).toEqual([...SITE_SCRIPT_ENDINGS].sort())
  })

  test("it covers a re-export, and it stays off outside site/", async () => {
    expect(await refusedImports("site/parts/strip.ts", `export { x } from "@/lib/foo"\n`)).toHaveLength(1)
    expect(await refusedImports("components/admin/example-strip.tsx", `import { x } from "@/lib/foo"\nexport const a = x\n`)).toEqual([])
  })
})
