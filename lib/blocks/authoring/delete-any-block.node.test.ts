import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, relative, sep } from "node:path"
import { afterEach, expect, test } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"
import { libraryGeneratedFiles, writeFixturePlace } from "@/test-utils/fixture-place"
import { readReleaseFacts } from "@/lib/site/release-facts"
import { runDeletionGate } from "./gate"
import { readManifest } from "./registration"
import { deleteBlockModelForCurrentRequest } from "./service"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

/** The files that the site owner added outside site/, such as functions that read a table in site/. */
const facts = readReleaseFacts(process.cwd())
const added = new Set(facts.sure ? facts.added : [])

/** The code of formulacms as a site that has no files in site/ yet: its blocks belong to the site owner, who archived two of them. */
async function site(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "delete-any-block-"))
  roots.push(root)
  const left = new Set(["node_modules", ".git", ".next", ".handoffs", ".convex", "archive", "docs", "e2e", "parked", "public", "site"])
  for (const entry of readdirSync(process.cwd()).filter((name) => !left.has(name)))
    cpSync(join(process.cwd(), entry), join(root, entry), { recursive: true, filter: (path) => !added.has(relative(process.cwd(), path).split(sep).join("/")) && !/\.(test|prototype)\.tsx?$|\.tsbuildinfo$|^\.env/.test(basename(path)) })
  symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"))
  for (const [path, text] of Object.entries(await libraryGeneratedFiles())) writeFileSync(join(root, path), text)
  writeFixturePlace(root, "child")
  const list = join(root, "lib/blocks/blocks.manifest.json")
  const blocks: { type: string }[] = JSON.parse(readFileSync(list, "utf8"))
  writeFileSync(list, `${JSON.stringify(blocks.map((block) => ({ ...block, origin: "user", ...(block.type === "rich-text" ? {} : { archived: true }) })), null, 2)}\n`)
  return root
}

function files(root: string, directory = ""): Record<string, string> {
  return Object.assign({}, ...readdirSync(join(root, directory), { withFileTypes: true }).map((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return path === ".formulacms" ? {} : files(root, path)
    return entry.isFile() ? { [path]: createHash("sha256").update(readFileSync(join(root, path))).digest("hex") } : {}
  }))
}

const remove = (type: string, root: string) => deleteBlockModelForCurrentRequest({ type }, {
  assertRetirementAllowed: async () => null,
  readRetirementUsage: async () => ({ usageCount: 0, archived: true, complete: true, hasHistory: false, pageCount: 0, deletedPageCount: 0, menus: [], pages: [] }),
  runDeletionGate: (selected) => runDeletionGate(type, selected),
  backendAddress: undefined,
  readBackendTypes: async () => (await readManifest(root)).map((entry) => entry.type),
}, root)

// Owner, 2026-12-23: every block of a site can be deleted. Hero is the last
// block with a list, and the contact form is the block of a module.
test("a site deletes the contact form and Hero with its real type check, or says which file still uses the block", { ...blockProfile(["contact-form", "hero", "rich-text"]), timeout: 240_000 }, async () => {
  const root = await site()
  const user = join(root, "components/site-promo.tsx")
  writeFileSync(user, 'export { ContactForm as Promo } from "@/components/blocks/contact-form"\n')
  const before = files(root)
  await expect(remove("contact-form", root)).rejects.toMatchObject({
    name: "BlockDeletionGateError",
    files: ["components/site-promo.tsx"],
  })
  expect(files(root)).toEqual(before)

  rmSync(user)
  for (const [type, own] of [
    ["contact-form", ["components/blocks/contact-form.tsx", "convex/lib/blocks/contactForm.ts"]],
    ["hero", ["components/blocks/hero.custom.css", "components/blocks/hero.tsx", "convex/lib/blocks/hero.ts"]],
  ] as const) {
    const present = files(root)
    await expect(remove(type, root)).resolves.toMatchObject({ status: "deleted" })
    const after = files(root)
    expect(Object.keys(present).filter((path) => !(path in after)).sort()).toEqual(own)
  }
})
