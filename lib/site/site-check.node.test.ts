import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import ts from "typescript"
import { afterEach, describe, expect, test } from "vitest"
import { factoryChecksReport } from "../factories/gate"
import { runFirstCopies, type Runners } from "./first-copies"
import { firstCopyList, type FirstCopyList } from "./first-copy-list"
import { isIgnoredByGit } from "./git-history"
import { originalPath, readRecord, serializeRecord, writeRecord, type FirstCopyRecord, type RecordItem } from "./record"
import {
  checkSite, declaredTokenNames, motherSiteProblem, selectorsOutsidePublicUi, siteRefusalText, siteWarningsText,
  type SiteCheckResult,
} from "./site-check"

// Fixture sites live in a temporary folder outside the repository. Names are
// invented ("promo", "strip") so that no block inventory sees them.

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function tmp() {
  const root = mkdtempSync(join(tmpdir(), "site-check-"))
  roots.push(root)
  return root
}
function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout
}

function item(kind: string, name: string, paths: string[], required: boolean): RecordItem {
  return { kind, name, template: name, origin: "first-copy", required, paths, original: originalPath(kind, name) }
}

const RECORD: FirstCopyRecord = {
  $format: 1,
  motherVersion: "1.2.3",
  items: [
    item("block", "promo", ["site/blocks/promo/descriptor.ts", "site/blocks/promo/renderer.tsx"], true),
    item("part", "strip", ["site/parts/strip.tsx"], false),
  ],
  deleted: [],
}

const DESCRIPTOR = `import { text } from "@/convex/lib/blocks/primitives"\nexport const promo = { title: text({}) }\n`
const RENDERER = `import { cn } from "@/lib/utils"\nimport { useState } from "react"\nimport { promo } from "./descriptor"\nexport const Promo = () => { const [n] = useState(0); return <p className={cn("x")}>{n}{String(promo)}</p> }\n`
const TOKENS = `[data-public-ui] {\n  --public-gap: 4px;\n  --custom-brand: red;\n}\n@theme inline {\n  --color-brand: var(--custom-brand);\n}\n@font-face { font-family: X; src: url(x.woff2); }\n@keyframes spin { from { opacity: 0 } to { opacity: 1 } }\n`
const PUBLIC_CSS = `@import "x.css";\n@layer owner { [data-public-ui] h1 { color: red } }\n@media (min-width: 1px) { .dark [data-public-ui] a { color: blue } }\n`

/** A committed, clean child with `site/` made as the first-copy step makes it. */
function cleanChild(options: { commit?: boolean } = {}) {
  const root = tmp()
  put(root, "site/.formulacms/first-copies.json", serializeRecord(RECORD))
  for (const entry of RECORD.items) put(root, entry.original, "{}\n")
  put(root, "site/blocks/promo/descriptor.ts", DESCRIPTOR)
  put(root, "site/blocks/promo/renderer.tsx", RENDERER)
  put(root, "site/parts/strip.tsx", `export const Strip = () => null\n`)
  put(root, "site/blocks.manifest.json", `{"$format":1,"blocks":[]}\n`)
  put(root, "site/content-types.manifest.json", `{"$format":1,"contentTypes":[]}\n`)
  put(root, "site/styles/tokens.css", TOKENS)
  put(root, "site/styles/public.css", PUBLIC_CSS)
  if (options.commit !== false) {
    git(root, "init", "-q", "-b", "main")
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "start")
  }
  return root
}

/** Every file outside `.git` with its hash, and the bytes of the Git index. */
function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {}
  const visit = (directory: string) => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory ? `${directory}/${entry.name}` : entry.name
      if (entry.name === ".git" && !directory) continue
      if (entry.isDirectory()) visit(path)
      else result[path] = createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
    }
  }
  visit("")
  try {
    result[".git/index"] = createHash("sha256").update(readFileSync(join(root, ".git/index"))).digest("hex")
  } catch { /* not a repository */ }
  return result
}

describe("a clean site", () => {
  test("passes with no refusal and no warning, and the run writes nothing", () => {
    const root = cleanChild()
    const before = snapshot(root)
    expect(checkSite({ root })).toEqual({ refusals: [], warnings: [] })
    expect(checkSite({ root })).toEqual({ refusals: [], warnings: [] })
    expect(snapshot(root)).toEqual(before)
  })

  test("a run on a site with problems writes nothing either", () => {
    const root = cleanChild()
    put(root, "site/blocks/promo/renderer.tsx", `import x from "@/lib/foo"\nexport default x\n`)
    put(root, "site/styles/public.css", `body { margin: 0 }\n`)
    const before = snapshot(root)
    const result = checkSite({ root })
    expect(result.refusals.length).toBeGreaterThan(0)
    expect(result.warnings.length).toBeGreaterThan(0)
    expect(snapshot(root)).toEqual(before)
  })
})

describe("no record", () => {
  test("a child without site/ is refused with the one message", () => {
    const result = checkSite({ root: tmp() })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/.formulacms/first-copies.json is missing")
    expect(result.refusals[0]).toContain("Run `pnpm dev` once on your computer (or `pnpm site:first-copies`), commit all changes")
  })

  test("a site/ with files and no record is refused", () => {
    const root = tmp()
    put(root, "site/styles/tokens.css", TOKENS)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("first-copies.json is missing")
  })

  test("an empty site/ folder counts as no site/", () => {
    const root = tmp()
    mkdirSync(join(root, "site"))
    expect(checkSite({ root }).refusals).toHaveLength(1)
  })

  test("the other checks run whenever site/ exists, with or without a record", () => {
    const root = tmp()
    put(root, "site/blocks/promo/renderer.tsx", `import x from "@/lib/foo"\nexport default x\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(2)
    expect(result.refusals[0]).toContain("first-copies.json is missing")
    expect(result.refusals[1]).toContain('"@/lib/foo"')
  })
})

describe("refusals, one plain message each", () => {
  test("a required file is missing and Git has it: the exact git restore command", () => {
    const root = cleanChild()
    rmSync(join(root, "site/blocks/promo/renderer.tsx"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/blocks/promo/renderer.tsx is missing")
    expect(result.refusals[0]).toContain("`git restore site/blocks/promo/renderer.tsx`")
    expect(result.refusals[0]).toContain("not `pnpm site:restore`")
  })

  test("a required file is missing and Git has no copy: the original that holds its content", () => {
    const root = cleanChild({ commit: false })
    rmSync(join(root, "site/blocks/promo/renderer.tsx"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("Git has no copy")
    expect(result.refusals[0]).toContain("site/.formulacms/originals/block--promo.json")
    expect(result.refusals[0]).toContain("does not have changes you made later")
  })

  test("an unknown record format", () => {
    const root = cleanChild()
    put(root, "site/.formulacms/first-copies.json", `{"$format":2,"motherVersion":"1","items":[],"deleted":[]}\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("is not a record this release understands")
    expect(result.refusals[0]).toContain("format is 2")
  })

  test("an unknown manifest format, and a manifest that is not JSON", () => {
    const root = cleanChild()
    put(root, "site/blocks.manifest.json", `{"$format":2,"blocks":[]}\n`)
    put(root, "site/content-types.manifest.json", `<<<<<<< HEAD\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(2)
    expect(result.refusals[0]).toContain("site/blocks.manifest.json has the format 2")
    expect(result.refusals[1]).toContain("site/content-types.manifest.json is not valid JSON")
  })

  test("an import outside the list", () => {
    const root = cleanChild()
    put(root, "site/parts/strip.tsx", `import { thing } from "@/lib/foo"\nexport const Strip = () => thing\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/parts/strip.tsx imports \"@/lib/foo\"")
    expect(result.refusals[0]).toContain("lib/site/import-allowlist.json")
  })

  test("a part that a pasted section uses and that the owner removed", () => {
    const root = cleanChild()
    put(root, "site/blocks/prices/renderer.tsx", `import { Badge } from "@/site/parts/ui/badge" // from the pasted section\nexport const Prices = () => <Badge>New</Badge>\n`)
    expect(checkSite({ root }).refusals).toEqual(["site/blocks/prices/renderer.tsx uses Badge from site/parts/ui/badge.tsx, and this file is gone. Put the file back, for example from Git, or delete this block in the admin, on the Blocks page."])
    put(root, "site/parts/ui/badge.tsx", `export const Badge = ({ children }) => <span>{children}</span>\n`)
    expect(checkSite({ root }).refusals).toEqual([])
  })

  test("a look field", () => {
    const root = cleanChild()
    put(root, "site/blocks/promo/descriptor.ts", `import { select, text } from "@/convex/lib/blocks/primitives"\nexport const promo = { title: text({}), backgroundColor: select({}) }\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/blocks/promo/descriptor.ts (line 2) declares \"backgroundColor\"")
  })

  test("a declaration file under site/ does not stop the check: it is read, and its imports are checked", () => {
    const root = cleanChild()
    for (const name of ["theme.d.ts", "theme.d.mts", "theme.d.cts"]) put(root, `site/types/${name}`, `declare module "leaflet-plugin" {\n  export const plugin: number\n}\nexport interface Theme { brand: string }\n`)
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "types")
    expect(checkSite({ root })).toEqual({ refusals: [], warnings: [] })
    // A refused import in one of them is named with its file; a syntax error gives the normal message. Neither throws.
    put(root, "site/types/theme.d.ts", `import type { X } from "@/lib/foo"\nexport type Y = X\n`)
    put(root, "site/types/theme.d.mts", `export interface {\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(2)
    expect(result.refusals.filter((message) => message.includes('site/types/theme.d.ts imports "@/lib/foo"'))).toHaveLength(1)
    expect(result.refusals.filter((message) => message.includes("site/types/theme.d.mts could not be read"))).toHaveLength(1)
    expect(factoryChecksReport([{ name: "Site folder", failure: siteRefusalText(result) }]).text).not.toContain("could not run")
  })

  describe("test files in site/ (through the build check, with files on disk)", () => {
    const OFF_LIST = `import { x } from "@/lib/foo"\nimport y from "../../lib/outside"\nexport const a = [x, y]\n`
    function withTest() {
      const root = cleanChild({ commit: false })
      put(root, "site/blocks/promo/renderer.test.tsx", OFF_LIST)
      put(root, "site/blocks/promo/descriptor.test.ts", OFF_LIST)
      return root
    }

    test("a test file with any import passes", () => {
      const result = checkSite({ root: withTest() })
      expect(result.refusals).toEqual([])
    })

    test("a normal file with the same imports is refused", () => {
      const root = withTest()
      put(root, "site/parts/other.tsx", OFF_LIST)
      const result = checkSite({ root })
      expect(result.refusals.filter((message) => message.startsWith("site/parts/other.tsx"))).toHaveLength(2)
      expect(result.refusals.filter((message) => message.includes("renderer.test") || message.includes("descriptor.test"))).toEqual([])
    })

    test("a normal file that imports a test file is refused, so a test file is no way around the list", () => {
      const root = withTest()
      put(root, "site/parts/other.tsx", `import { a } from "@/site/blocks/promo/renderer.test"\nimport { b } from "../blocks/promo/descriptor.test.ts"\nexport const c = [a, b]\n`)
      const result = checkSite({ root })
      expect(result.refusals).toHaveLength(2)
      for (const message of result.refusals) {
        expect(message).toContain("site/parts/other.tsx")
        expect(message).toContain("is a test file")
      }
    })
  })

  test("a site that is a file, not a folder", () => {
    const root = tmp()
    put(root, "site", "x")
    expect(checkSite({ root }).refusals[0]).toContain("not a plain folder")
  })

  test("every problem of one run is shown together, and a damaged record does not skip the other checks", () => {
    const root = cleanChild()
    put(root, "site/.formulacms/first-copies.json", `{"$format":2}\n`)
    put(root, "site/blocks.manifest.json", `{"$format":9}\n`)
    put(root, "site/parts/strip.tsx", `import a from "@/lib/foo"\nimport b from "@/lib/bar"\nexport default [a, b]\n`)
    put(root, "site/blocks/promo/descriptor.ts", `import { text } from "@/convex/lib/blocks/primitives"\nexport const promo = { fontSize: text({}) }\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(5)
    const text = siteRefusalText(result)
    expect(text).toContain("5 problems")
    for (const part of ["first-copies.json is not a record", "blocks.manifest.json has the format 9", '"@/lib/foo"', '"@/lib/bar"', '"fontSize"']) {
      expect(text).toContain(part)
    }
  })
})

// ---- every script that a file under site/ can import is checked --------------
// Review finding 1 (fix round 5): a script in `site/.formulacms/`, a linked
// script and a linked folder each escaped the check, so that an import outside
// the list could reach `pnpm build`. Each test below puts a normal file under
// `site/` that imports the helper, and proves with TypeScript's own resolver
// (the one the build uses) that the import really reaches the helper on disk.

/** The real path of the file that an import resolves to, or `undefined`. */
function resolvedFile(root: string, from: string, specifier: string): string | undefined {
  const { resolvedModule } = ts.resolveModuleName(specifier, join(root, from), {
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, allowImportingTsExtensions: true,
  }, ts.sys)
  return resolvedModule ? realpathSync(resolvedModule.resolvedFileName) : undefined
}

/** A normal file under `site/` that imports `specifier` and uses the binding. */
function importer(root: string, specifier: string, path = "site/parts/strip.tsx") {
  put(root, path, `import { Button } from ${JSON.stringify(specifier)}\nexport const Strip = () => Button\n`)
}

/** A folder outside the site, for the targets of links. */
function elsewhere(files: Record<string, string> = {}) {
  const folder = tmp()
  for (const [name, text] of Object.entries(files)) put(folder, name, text)
  return folder
}

/** Commit everything, so that the "not committed" warning has nothing to say. */
function commitAll(root: string) {
  git(root, "add", "-A")
  git(root, "commit", "-q", "-m", "more")
}

const OFF_LIST_HELPER = `export { Button } from "@/components/ui/button"\n`
const CLEAN: SiteCheckResult = { refusals: [], warnings: [] }

describe("a script in site/.formulacms/ is checked like any other script", () => {
  test("a script there that imports outside the list, and that a normal file imports, is refused with its own name", () => {
    const root = cleanChild()
    put(root, "site/.formulacms/button.ts", OFF_LIST_HELPER)
    importer(root, "../.formulacms/button")
    expect(resolvedFile(root, "site/parts/strip.tsx", "../.formulacms/button")).toBe(realpathSync(join(root, "site/.formulacms/button.ts")))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain('site/.formulacms/button.ts imports "@/components/ui/button"')
  })

  test("a script there whose imports are all allowed passes, with no refusal and no warning", () => {
    const root = cleanChild()
    put(root, "site/.formulacms/helper.ts", `import { cn } from "@/lib/utils"\nexport const helper = cn("x")\n`)
    put(root, "site/parts/strip.tsx", `import { helper } from "../.formulacms/helper"\nexport const Strip = () => helper\n`)
    commitAll(root)
    expect(checkSite({ root })).toEqual(CLEAN)
  })

  test("the JSON that the tools keep there is no script: a clean site with its record and originals passes", () => {
    const root = cleanChild()
    expect(readdirSync(join(root, "site/.formulacms/originals")).every((name) => name.endsWith(".json"))).toBe(true)
    expect(checkSite({ root })).toEqual(CLEAN)
  })
})

describe("a link under site/ that the check cannot see through is refused, and nothing behind it is read", () => {
  test("a script that is a link to a script outside site/: refused, and the message names the link", () => {
    const root = cleanChild()
    const outside = elsewhere({ "helper.ts": OFF_LIST_HELPER })
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync(join(outside, "helper.ts"), join(root, "site/lib/helper.ts"))
    importer(root, "../lib/helper")
    expect(resolvedFile(root, "site/parts/strip.tsx", "../lib/helper")).toBe(realpathSync(join(outside, "helper.ts")))
    const result = checkSite({ root })
    // One refusal only: the code behind the link is not read, so its import is not judged.
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/helper.ts is a link")
    expect(result.refusals[0]).toContain("cannot check the code behind a link")
    expect(result.refusals[0]).toContain("real file")
  })

  test("a folder that is a link to a folder outside site/: refused, and the message names the link", () => {
    const root = cleanChild()
    const outside = elsewhere({ "util.ts": OFF_LIST_HELPER })
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync(outside, join(root, "site/lib/shared"))
    importer(root, "../lib/shared/util")
    expect(resolvedFile(root, "site/parts/strip.tsx", "../lib/shared/util")).toBe(realpathSync(join(outside, "util.ts")))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/shared is a link")
    expect(result.refusals[0]).toContain("cannot check the code behind a link")
    expect(result.refusals[0]).toContain("real folder")
  })

  test("a folder inside site/.formulacms/ that is a link to a folder outside site/: refused, and the message names the link", () => {
    const root = cleanChild()
    const outside = elsewhere({ "util.ts": OFF_LIST_HELPER })
    symlinkSync(outside, join(root, "site/.formulacms/shared"))
    importer(root, "../.formulacms/shared/util")
    expect(resolvedFile(root, "site/parts/strip.tsx", "../.formulacms/shared/util")).toBe(realpathSync(join(outside, "util.ts")))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/.formulacms/shared is a link")
  })

  test("a script-named link to nothing is refused too, and the check does not throw", () => {
    const root = cleanChild()
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync(join(tmp(), "gone.ts"), join(root, "site/lib/gone.ts"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/gone.ts is a link")
  })

  test("a script-named link that points to itself is refused too, and the check does not throw", () => {
    const root = cleanChild()
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync("loop.ts", join(root, "site/lib/loop.ts"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/loop.ts is a link")
  })

  test("a link to a folder is refused whatever its name is, also a folder with a script name", () => {
    const root = cleanChild()
    const outside = elsewhere({ "util.ts": "export {}\n" })
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync(outside, join(root, "site/lib/shared.ts"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/shared.ts is a link")
    expect(result.refusals[0]).toContain("real folder")
  })

  test("a link whose final target is a script is refused, whatever its own name is (webpack tries the exact name first and follows the link)", () => {
    const root = cleanChild()
    put(root, "components/ui/button.tsx", `export const Button = () => null\n`)
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync("../../components/ui/button.tsx", join(root, "site/lib/helper"))
    put(root, "site/parts/strip.tsx", `const { Button } = require("./helper")\nexport const Strip = () => Button\n`)
    const result = checkSite({ root })
    // One refusal only: the code behind the link is not read.
    expect(result.refusals).toHaveLength(1)
    expect(result.refusals[0]).toContain("site/lib/helper is a link")
    expect(result.refusals[0]).toContain("real file")
  })

  test("a link to a link to a script is refused too: the final target counts", () => {
    const root = cleanChild()
    put(root, "components/ui/button.tsx", `export const Button = () => null\n`)
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync("../../components/ui/button.tsx", join(root, "site/lib/first.png"))
    symlinkSync("first.png", join(root, "site/lib/second"))
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(2)
    expect(result.refusals.filter((message) => message.includes("site/lib/first.png is a link"))).toHaveLength(1)
    expect(result.refusals.filter((message) => message.includes("site/lib/second is a link"))).toHaveLength(1)
  })

  test("every link of one run is named, together with the other problems", () => {
    const root = cleanChild()
    const outside = elsewhere({ "helper.ts": OFF_LIST_HELPER })
    mkdirSync(join(root, "site/lib"), { recursive: true })
    symlinkSync(join(outside, "helper.ts"), join(root, "site/lib/helper.ts"))
    symlinkSync(outside, join(root, "site/lib/shared"))
    put(root, "site/parts/strip.tsx", `import x from "@/lib/foo"\nexport default x\n`)
    const result = checkSite({ root })
    expect(result.refusals).toHaveLength(3)
    const text = siteRefusalText(result)
    for (const part of ["site/lib/helper.ts is a link", "site/lib/shared is a link", '"@/lib/foo"']) expect(text).toContain(part)
  })
})

describe("what stays allowed under site/ (no refusal, no new warning)", () => {
  test("a link to an image file passes", () => {
    const root = cleanChild()
    const outside = elsewhere({ "photo.png": "not really a picture" })
    mkdirSync(join(root, "site/blocks/promo/assets"), { recursive: true })
    symlinkSync(join(outside, "photo.png"), join(root, "site/blocks/promo/assets/photo.png"))
    commitAll(root)
    expect(checkSite({ root })).toEqual(CLEAN)
  })

  test("a link to nothing with a name that is not a script passes, and the check does not throw", () => {
    const root = cleanChild()
    mkdirSync(join(root, "site/blocks/promo/assets"), { recursive: true })
    symlinkSync(join(tmp(), "gone.png"), join(root, "site/blocks/promo/assets/missing.png"))
    commitAll(root)
    expect(() => checkSite({ root })).not.toThrow()
    expect(checkSite({ root })).toEqual(CLEAN)
  })

  test("a link that points to itself, with a name that is not a script, passes, and the check does not throw", () => {
    const root = cleanChild()
    mkdirSync(join(root, "site/blocks/promo/assets"), { recursive: true })
    symlinkSync("loop.png", join(root, "site/blocks/promo/assets/loop.png"))
    commitAll(root)
    expect(() => checkSite({ root })).not.toThrow()
    expect(checkSite({ root })).toEqual(CLEAN)
  })

  test("an ordinary site with no links, with folders inside folders, passes", () => {
    const root = cleanChild()
    put(root, "site/lib/shared/util.ts", `import { cn } from "@/lib/utils"\nexport const util = cn("x")\n`)
    put(root, "site/lib/shared/deep/more.ts", `export { util } from "../util"\n`)
    put(root, "site/parts/strip.tsx", `import { util } from "../lib/shared/deep/more"\nexport const Strip = () => util\n`)
    commitAll(root)
    expect(checkSite({ root })).toEqual(CLEAN)
  })
})

describe("a site made by formulacms's own tools (the real writers, then what a killed run leaves)", () => {
  const TOOL_LIST: FirstCopyList = {
    items: [
      { kind: "manifest", name: "blocks", template: "blocks", required: true, files: [{ to: "site/blocks.manifest.json", content: `{"$format":1,"blocks":[]}\n` }] },
      { kind: "manifest", name: "content-types", template: "content-types", required: true, files: [{ to: "site/content-types.manifest.json", content: `{"$format":1,"contentTypes":[]}\n` }] },
      {
        kind: "content-type", name: "page", template: "page", required: true,
        files: [{ to: "site/content-types/page/descriptor.ts", content: DESCRIPTOR }, { to: "site/content-types/page/renderer.tsx", content: RENDERER }],
      },
      {
        kind: "block", name: "promo", template: "promo", required: false,
        files: [{ to: "site/blocks/promo/descriptor.ts", content: DESCRIPTOR }, { to: "site/blocks/promo/renderer.tsx", content: RENDERER }],
        manifestEntry: { list: "blocks", entry: { type: "promo" } },
      },
      { kind: "part", name: "strip", template: "strip", required: false, files: [{ to: "site/parts/strip.tsx", content: `export const Strip = () => null\n` }] },
      { kind: "styles", name: "tokens", template: "tokens", required: true, files: [{ to: "site/styles/tokens.css", content: TOKENS }] },
    ],
    additive: [{ file: "site/styles/tokens.css", selector: "[data-public-ui]", entries: [{ name: "--public-width", value: "40rem" }] }],
  }
  const UUID = "0b9f6f0e-4f4e-4a8e-9b0a-2f3f6f1d9c11"

  /** The first-copy step (record, originals, copies), a rerun that adds a token name (`writeFileDurably`), and a record write; then a commit. */
  async function toolMadeSite() {
    const root = tmp()
    put(root, ".formulacms/place.json", JSON.stringify({ format: 1, place: "child" }))
    put(root, "engine.manifest.json", JSON.stringify({ engineVersion: "9.9.9" }))
    put(root, "starter.provenance.json", JSON.stringify({ schemaVersion: 2, files: [], exceptions: [] }))
    put(root, "tsconfig.build.json", JSON.stringify({ exclude: ["node_modules"] }))
    git(root, "init", "-q", "-b", "main")
    // The staging folder as a run killed during the typecheck leaves it: the step builds it, then removes it itself.
    const killed = join(tmp(), "staging")
    const runners: Runners = {
      typecheck: ({ root: base }) => { cpSync(join(base, ".site-staging"), killed, { recursive: true }) },
      syncBlocks: async () => {},
      syncContentTypes: async () => {},
    }
    await runFirstCopies({ root, list: TOOL_LIST, runners })
    await runFirstCopies({ root, list: TOOL_LIST, runners })
    writeRecord(root, readRecord(root)!)
    commitAll(root)
    return { root, killed }
  }

  /** Every file under a folder of the site, as POSIX paths. */
  function filesUnder(root: string, folder: string): string[] {
    return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(root, `${folder}/${entry.name}`) : [`${folder}/${entry.name}`])).sort()
  }

  test("passes with no refusal and no warning: site/.formulacms/ holds JSON only", async () => {
    const { root } = await toolMadeSite()
    const inside = filesUnder(root, "site/.formulacms")
    expect(inside).toContain("site/.formulacms/first-copies.json")
    expect(inside.length).toBeGreaterThan(1)
    expect(inside.every((path) => path.endsWith(".json"))).toBe(true)
    expect(readFileSync(join(root, "site/styles/tokens.css"), "utf8")).toContain("--public-width: 40rem")
    expect(checkSite({ root })).toEqual(CLEAN)
  })

  test("what a killed run leaves (temporary files in site/ and the root folder .site-staging) refuses nothing", async () => {
    const { root, killed } = await toolMadeSite()
    // The step removes its staging folder on every ordinary end, so only a kill leaves it. This copy came from the real writer.
    cpSync(killed, join(root, ".site-staging"), { recursive: true })
    expect(readdirSync(join(root, ".site-staging/blocks/promo")).sort()).toEqual(["descriptor.ts", "renderer.tsx"])
    // A killed write leaves its temporary file beside the target. Only a kill can; these are named as each writer names them.
    const leftovers = [
      `site/.formulacms/.${UUID}.site-write.tmp`, // lib/site/record.ts: the record
      `site/.formulacms/originals/.${UUID}.site-write.tmp`, // lib/site/record.ts: an original
      `site/styles/.${UUID}.site-write.tmp`, // lib/site/record.ts: the additive step
      `site/blocks/promo/.${UUID}.block-write.tmp`, // lib/blocks/authoring/write-lock.ts
      `site/blocks/promo/.renderer.tsx.${UUID}.tmp`, // lib/factories/atomic-write.ts
      `site/blocks/promo/.promo.formulacms-tweak-${UUID}.tmp`, // lib/blocks/visual-tweak/class-operation-files.ts
    ]
    for (const path of leftovers) put(root, path, "{")
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    // The one warning is the old one: a killed write is not committed. The folder outside site/ is not named.
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain("not committed")
    for (const path of leftovers) expect(result.warnings[0]).toContain(path)
    expect(result.warnings[0]).not.toContain(".site-staging")
  })
})

describe("warnings never stop the build", () => {
  test("uncommitted files under site/, only when Git can tell", () => {
    const root = cleanChild()
    put(root, "site/parts/extra.tsx", `export const Extra = () => null\n`)
    put(root, "site/parts/strip.tsx", `export const Strip = () => 1\n`)
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain("site/parts/extra.tsx, site/parts/strip.tsx")
    expect(result.warnings[0]).toContain("not committed")
    // No Git in the folder (an extracted copy): nothing to compare, no warning.
    const plain = cleanChild({ commit: false })
    expect(checkSite({ root: plain }).warnings).toEqual([])
    const noGit = tmp()
    put(noGit, "site/styles/tokens.css", TOKENS)
    expect(checkSite({ root: noGit }).warnings).toEqual([])
  })

  test("owner CSS outside [data-public-ui], with its file and line", () => {
    const root = cleanChild()
    put(root, "site/styles/public.css", `/* note */\n[data-public-ui] p { margin: 0 }\nbody, [data-public-ui] a { margin: 0 }\n@media (min-width: 1px) {\n  .admin-shell { color: red }\n}\n`)
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "css")
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    expect(result.warnings).toHaveLength(2)
    expect(result.warnings[0]).toContain('site/styles/public.css (line 3) has a rule for "body"')
    expect(result.warnings[1]).toContain('site/styles/public.css (line 5) has a rule for ".admin-shell"')
  })

  test("a token name that formulacms reads and tokens.css lacks, and a name outside the catalog and --custom-*", () => {
    const root = cleanChild()
    const tokens = { catalog: ["--public-gap", "--public-width"], read: ["--public-gap", "--public-width"] }
    const none = checkSite({ root })
    expect(none.warnings).toEqual([]) // no catalog yet: both token warnings are skipped
    put(root, "site/styles/tokens.css", `[data-public-ui] {\n  --public-gap: 1px;\n  --custom-brand: red;\n  --brand-extra: blue;\n}\n`)
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "tokens")
    const result = checkSite({ root, tokens })
    expect(result.refusals).toEqual([])
    expect(result.warnings).toHaveLength(2)
    expect(result.warnings[0]).toContain("no value for this name that formulacms reads: --public-width")
    expect(result.warnings[0]).toContain("pnpm dev")
    expect(result.warnings[1]).toContain("--brand-extra")
    expect(result.warnings[1]).toContain("--custom-")
    expect(result.warnings[1]).not.toContain("--custom-brand")
    expect(result.warnings[1]).not.toContain("--public-gap")
  })

  test("an optional item whose files are gone names the admin delete or site:remove, and a required item does not warn", () => {
    const root = cleanChild()
    const record: FirstCopyRecord = {
      ...RECORD,
      items: [...RECORD.items, item("block", "side", ["site/blocks/side/descriptor.ts"], false)],
    }
    put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
    put(root, record.items[2].original, "{}\n")
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "record")
    rmSync(join(root, "site/parts/strip.tsx"))
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    const warnings = result.warnings.filter((message) => message.includes("is optional"))
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('The part "strip"')
    expect(warnings[0]).toContain("pnpm site:remove strip")
    expect(warnings[1]).toContain('The block "side"')
    expect(warnings[1]).toContain("admin delete")
  })

  test("each optional file of the first copy that is gone: the text names site:remove only for a part, which is all that command takes", () => {
    const root = cleanChild()
    const optional = firstCopyList.items.filter((entry) => !entry.required)
    const record: FirstCopyRecord = {
      ...RECORD,
      items: [...RECORD.items, ...optional.map((entry) => item(entry.kind, entry.name, entry.files.map(({ to }) => to), false))],
    }
    put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
    expect(optional.map(({ name }) => name)).toEqual(expect.arrayContaining(["fonts", "shadcn", "words-en", "words-fr"]))
    const { warnings } = checkSite({ root })
    for (const { kind, name, files } of optional) {
      const own = warnings.filter((message) => message.includes(files[0].to))
      expect(own, name).toHaveLength(1)
      expect(own[0].includes("site:remove"), name).toBe(kind === "part")
      // Until the sync has run, the build stops on the generated files: a text without that command would not be true.
      if (kind === "content-type") {
        // The admin has no delete for a content type: the text names the steps that work.
        expect(own[0], name).toContain("`pnpm content-types:sync`")
        expect(own[0], name).not.toContain("admin delete")
      } else if (kind !== "part" && kind !== "block") expect(own[0], name).toContain("After `pnpm blocks:sync`")
      if (kind === "text" || name === "fonts") expect(own[0]).toContain("There is nothing else to do")
      if (name === "shadcn") expect(own[0]).toContain("put the file back")
    }
  })

  test("an item of a kind this release does not know is ignored: a missing required or optional file warns once and refuses nothing", () => {
    const root = cleanChild()
    const record: FirstCopyRecord = {
      ...RECORD,
      items: [...RECORD.items, item("gadget", "odd", ["site/gadgets/odd.ts"], true), item("gizmo", "other", ["site/gadgets/other.ts"], false)],
    }
    put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "record")
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    expect(result.warnings.filter((message) => message.includes('"odd"'))).toHaveLength(1)
    expect(result.warnings.filter((message) => message.includes('"other"'))).toHaveLength(1)
    expect(result.warnings.filter((message) => /odd|other/.test(message))).toHaveLength(2)
    expect(result.warnings.every((message) => !message.includes("is optional"))).toBe(true)
    // The gate stays green: a warning alone never stops the build.
    expect(factoryChecksReport([{ name: "Site folder", failure: siteRefusalText(result) }]).passed).toBe(true)
  })

  test("a record kind this release does not know warns", () => {
    const root = cleanChild()
    const record: FirstCopyRecord = { ...RECORD, items: [...RECORD.items, item("gadget", "odd", ["site/odd.ts"], false)] }
    put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
    put(root, "site/odd.ts", "export {}\n")
    put(root, record.items[2].original, "{}\n")
    const result = checkSite({ root })
    expect(result.refusals).toEqual([])
    expect(result.warnings.some((message) => message.includes('"gadget"'))).toBe(true)
  })

  test("a warning alone leaves the gate green; a refusal fails it", () => {
    const warned = checkSite({ root: (() => { const root = cleanChild(); put(root, "site/styles/public.css", "body { margin: 0 }\n"); return root })() })
    expect(warned.warnings.length).toBeGreaterThan(0)
    expect(siteWarningsText(warned)).toContain("They do not stop the build.")
    expect(siteWarningsText({ refusals: ["x"], warnings: ["y"] })).not.toContain("do not stop the build")
    expect(siteRefusalText(warned)).toBeUndefined()
    expect(factoryChecksReport([{ name: "Site folder", failure: siteRefusalText(warned) }]).passed).toBe(true)
    const refused = checkSite({ root: tmp() })
    const report = factoryChecksReport([{ name: "Site folder", failure: siteRefusalText(refused) }])
    expect(report.passed).toBe(false)
    expect(report.text).toContain("Build refused")
  })
})

describe("the owner CSS scanner", () => {
  const outside = (css: string) => selectorsOutsidePublicUi(css).map((rule) => rule.selector)

  test("at-rules are not selectors; groups are read inside", () => {
    const css = [
      `@import "a.css";`,
      `@source "../x";`,
      `@theme inline { --color-a: red; }`,
      `@font-face { font-family: A; src: url("a;b.woff2"); }`,
      `@keyframes spin { from { opacity: 0 } 50% { opacity: .5 } to { opacity: 1 } }`,
      `@property --x { syntax: "<length>"; inherits: false; initial-value: 0px; }`,
      `@layer a, b;`,
      `@layer a { :root { --x: 1 } }`,
      `@supports (display: grid) { .grid { display: grid } }`,
      `@media (min-width: 1px) { @layer c { footer { color: red } } }`,
    ].join("\n")
    expect(outside(css)).toEqual([":root", ".grid", "footer"])
  })

  test("a selector list is judged one selector at a time; :not() does not count; comments and strings are skipped", () => {
    const css = `/* body { } */\n[data-public-ui] a, :where([data-public-ui]) b, .x [data-public-ui="1"] c, html:not([data-public-ui]) d, a[href=","] { }\n.dark [data-public-ui] { }\n[data-public-ui].dark { }\n`
    expect(outside(css)).toEqual(["html:not([data-public-ui]) d", 'a[href=","]'])
  })

  test("declared token names", () => {
    expect(declaredTokenNames(`/* --no: 1 */ [data-public-ui] { --a: 1; color: var(--b); }\n@theme { --c-d:2 }`).sort()).toEqual(["--a", "--c-d"])
  })
})

describe("in the formulacms source", () => {
  test("site/ absent passes, an empty site/ passes", () => {
    const root = tmp()
    git(root, "init", "-q", "-b", "main")
    expect(motherSiteProblem(root)).toBeUndefined()
    mkdirSync(join(root, "site"))
    expect(motherSiteProblem(root)).toBeUndefined()
  })

  test("site/ ignored by Git passes", () => {
    const root = tmp()
    git(root, "init", "-q", "-b", "main")
    put(root, ".gitignore", "/site/\n")
    put(root, "site/parts/strip.tsx", "export {}\n")
    expect(isIgnoredByGit(root, "site/")).toBe(true)
    expect(motherSiteProblem(root)).toBeUndefined()
  })

  test("site/ present and not ignored refuses, and so does a tracked site/", () => {
    const root = tmp()
    git(root, "init", "-q", "-b", "main")
    put(root, "site/parts/strip.tsx", "export {}\n")
    expect(isIgnoredByGit(root, "site/")).toBe(false)
    const message = motherSiteProblem(root)
    expect(message).toContain("site/ folder that Git does not ignore")
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "x")
    expect(motherSiteProblem(root)).toContain("does not ignore")
  })

  test("a folder that is not a Git checkout passes, because Git cannot tell", () => {
    const root = tmp()
    put(root, "site/parts/strip.tsx", "export {}\n")
    expect(motherSiteProblem(root)).toBeUndefined()
  })
})
