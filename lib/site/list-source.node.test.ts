import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import ts from "typescript"
import { blockModulePaths, readListSource, SITE_BLOCK_MANIFEST, SITE_CONTENT_TYPE_MANIFEST } from "./list-source"
import { readManifest, manifestToRegistrations, syncRegistration } from "../blocks/authoring/registration"
import { CONTENT_TYPE_REGISTRATION_FILES, readContentTypeManifest, syncContentTypeRegistration } from "../content-types/authoring/registration"
import { parseBlockSpecJson } from "../blocks/authoring/persist"
import { scaffoldBlock } from "../blocks/authoring/scaffold"
import { readSiteRegistry } from "../factories/gate"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks() })
function put(root: string, path: string, value: unknown) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), JSON.stringify(value))
}
function fixture(place: "mother" | "child" = "child") {
  const root = mkdtempSync(join(tmpdir(), "site-lists-")); roots.push(root)
  put(root, ".formulacms/place.json", { format: 1, place })
  return root
}
const library = { blocks: "lib/blocks/blocks.manifest.json", contentTypes: "convex/lib/contentTypes/content-types.manifest.json" }
const site = { blocks: SITE_BLOCK_MANIFEST, contentTypes: SITE_CONTENT_TYPE_MANIFEST }
function both(root: string, blocks: unknown[] = [], contentTypes: unknown[] = []) {
  put(root, site.blocks, { $format: 1, blocks })
  put(root, site.contentTypes, { $format: 1, contentTypes })
}

test("mother uses library lists; a stray site is warned about and ignored", () => {
  const root = fixture("mother")
  expect(readListSource(root)).toEqual(library)
  both(root)
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
  expect(readListSource(root)).toEqual(library)
  expect(warning).toHaveBeenCalledWith(expect.stringContaining("Ignoring site/"))
})
test("a child selects both site lists, or the single transitional neither branch", () => {
  const root = fixture()
  expect(readListSource(root)).toEqual(library)
  both(root)
  expect(readListSource(root)).toEqual(site)
})
test.each([site.blocks, site.contentTypes])("one manifest refuses and names the missing twin: %s", (path) => {
  const root = fixture()
  put(root, path, [])
  expect(() => readListSource(root)).toThrow(path === site.blocks ? site.contentTypes : site.blocks)
})

const blockHosts = ["convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "components/blocks/block-registry.tsx", "components/blocks/block-sim-registry.tsx", "components/blocks/tweak-loc-modules.d.ts"]
function registrationFixture(emptyBlocks = false) {
  const root = fixture()
  for (const path of [...blockHosts, ...Object.values(CONTENT_TYPE_REGISTRATION_FILES), library.blocks, "engine.manifest.json"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(join(process.cwd(), path), join(root, path))
  }
  const block = { label: "Owner banner", description: "Fixture", icon: "Layout", group: "layout", admission: { exempt: [] } }
  const contentType = { selected: true, blockBody: true, renderer: "default-block-body", sharedFieldKeys: [], localizedFieldKeys: [] }
  both(root,
    emptyBlocks ? [] : [{ ...block, type: "owner-banner", origin: "user" }],
    [{ ...contentType, type: "page", module: "page", exportName: "pageContentType", labels: { en: { singular: "Owner page", plural: "Owner pages" }, fr: { singular: "Page du site", plural: "Pages du site" } } }])
  return root
}

test("child syncs all 11 files from its own lists and is idempotent", async () => {
  const root = registrationFixture()
  const entries = await readManifest(root)
  expect(entries.map((entry) => entry.type)).toEqual(["owner-banner"])
  expect(readSiteRegistry("blocks", root).manifest).toBe(site.blocks)
  expect(readSiteRegistry("content-types", root).manifest).toBe(site.contentTypes)
  const regs = manifestToRegistrations(entries)
  const types = await readContentTypeManifest(root)
  const blockResult = await syncRegistration(regs, { root })
  const typeResult = await syncContentTypeRegistration(types, { root })
  expect(blockResult.files).toHaveLength(5)
  expect(typeResult.files).toHaveLength(6)
  expect((await syncRegistration(regs, { root })).files).toEqual([])
  expect((await syncContentTypeRegistration(types, { root })).files).toEqual([])
  const index = readFileSync(join(root, blockHosts[0]), "utf8")
  expect(index).not.toContain('from "./contactForm"')
  expect(index).not.toContain('from "./hero"')
  expect(index).toContain('from "../../../site/blocks/owner-banner/descriptor"')
  expect(readFileSync(join(root, blockHosts[2]), "utf8")).toContain('../../site/blocks/owner-banner/renderer')
  expect(readFileSync(join(root, blockHosts[3]), "utf8")).toContain('@/site/blocks/owner-banner/renderer?tweak-loc')
  expect(readFileSync(join(root, CONTENT_TYPE_REGISTRATION_FILES.index), "utf8")).toContain('site/content-types/page/descriptor')
  for (const path of [...blockHosts, ...Object.values(CONTENT_TYPE_REGISTRATION_FILES)]) {
    const parsed = ts.createSourceFile(path, readFileSync(join(root, path), "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    expect((parsed as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics, path).toEqual([])
  }
})

// Case 3 (owner U1): a block's style file sits beside its renderer in each layout.
test("a block style file path follows the layout: flat in the library, in the block folder in a site", () => {
  expect(blockModulePaths("owner-banner", { blocks: library.blocks, contentTypes: library.contentTypes }).style)
    .toBe("components/blocks/owner-banner.custom.css")
  expect(blockModulePaths("owner-banner", site).style).toBe("site/blocks/owner-banner/custom.css")
})

// Case 3 and the written rule "block file loads last" (J5): the sync lists exactly the style files on disk.
test("child sync imports only the style files that exist, in layer site-blocks, and is idempotent", async () => {
  const root = registrationFixture()
  for (const path of ["components/blocks/block-styles.css", "app/globals.css"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(join(process.cwd(), path), join(root, path))
  }
  const regs = manifestToRegistrations(await readManifest(root))
  const index = () => readFileSync(join(root, "components/blocks/block-styles.css"), "utf8")
  await syncRegistration(regs, { root })
  expect(index()).not.toContain("owner-banner")
  mkdirSync(join(root, "site/blocks/owner-banner"), { recursive: true })
  writeFileSync(join(root, "site/blocks/owner-banner/custom.css"), "")
  expect((await syncRegistration(regs, { root })).files).toEqual(["components/blocks/block-styles.css"])
  expect(index().split("\n")).toContain('@import "../../site/blocks/owner-banner/custom.css" layer(site-blocks);')
  expect((await syncRegistration(regs, { root })).files).toEqual([])
  rmSync(join(root, "site/blocks/owner-banner/custom.css"))
  await syncRegistration(regs, { root })
  expect(index()).not.toContain("owner-banner")
})

test("the shipped list selector imports no starter tooling", () => {
  expect(readFileSync(join(process.cwd(), "lib/site/list-source.ts"), "utf8")).not.toMatch(/(?:from|import\s*\()[^\n]*scripts\/starter/)
})


test("a child Convex registry reaches descriptors through a plain map without TSX or Node imports", async () => {
  const root = registrationFixture()
  const descriptorPath = "site/blocks/owner-banner/descriptor.ts"
  mkdirSync(dirname(join(root, descriptorPath)), { recursive: true })
  const descriptor = readFileSync(join(process.cwd(), "test-utils/fixture-blocks.ts"), "utf8")
    .split("/** A heading over a button list without curated preview content. */")[0]
    .replace(/^import \{ toCamel \} .*authoring\/naming".*\n/m, "")
    .replace(/^import type .*BlockRegistry.*\n/m, "")
    .replace(/^import type .*(?:BlockOutlineDescriptor|BlockBuilder|BlockRenderContext).*\n/gm, "")
    .replace(/^import \{ LayoutGrid \}.*\n/m, "")
    .replaceAll("fixtureCardsDef", "ownerBannerDef")
    .replaceAll("FIXTURE_CARDS_TYPE", "OWNER_BANNER_TYPE")
    .replaceAll('"fixture-cards"', '"owner-banner"')
  writeFileSync(join(root, descriptorPath), descriptor)
  await syncRegistration(manifestToRegistrations(await readManifest(root)), { root })
  const visited = new Set<string>()
  const pending = [blockHosts[0]]
  while (pending.length) {
    const path = pending.pop()!
    if (visited.has(path)) continue
    visited.add(path)
    expect(path).not.toMatch(/\.tsx$/)
    const target = join(root, path)
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true })
      cpSync(join(process.cwd(), path), target)
    }
    const source = readFileSync(target, "utf8")
    for (const { fileName: specifier } of ts.preProcessFile(source, true, true).importedFiles) {
      expect(specifier, path).not.toMatch(/^node:/)
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) continue
      const dependency = specifier.startsWith("@/") ? join(root, specifier.slice(2)) : resolve(dirname(target), specifier)
      const file = [dependency, `${dependency}.ts`, `${dependency}.tsx`, join(dependency, "index.ts")]
        .find((candidate) => [candidate, join(process.cwd(), relative(root, candidate))].some((path) => existsSync(path) && statSync(path).isFile()))
      expect(file, `${path} -> ${specifier}`).toBeDefined()
      pending.push(relative(root, file!))
    }
  }
  expect(visited).toContain(descriptorPath)
  expect(visited).not.toContain("lib/site/list-source.ts")
  expect(readFileSync(join(root, blockHosts[0]), "utf8")).toContain('descriptor: "site/blocks/owner-banner/descriptor.ts"')
})


test("a child source revision includes the library list and place identity", async () => {
  const { readBlockModelSourceRevision } = await import("../blocks/authoring/model-source-revision")
  const { descriptorSource: descriptor, rendererSource: renderer } = scaffoldBlock(parseBlockSpecJson(JSON.stringify({
    type: "owner-banner", label: "Owner banner", description: "Fixture", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" } } },
  })))
  const source = { descriptor, renderer }
  const root = registrationFixture()
  for (const [part, path] of [
    ["descriptor", "site/blocks/owner-banner/descriptor.ts"], ["renderer", "site/blocks/owner-banner/renderer.tsx"],
    ["descriptor", "convex/lib/blocks/ownerBanner.ts"], ["renderer", "components/blocks/owner-banner.tsx"],
  ] as const) {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, source[part])
  }
  const original = await readBlockModelSourceRevision("owner-banner", root)
  const entries = JSON.parse(readFileSync(join(root, library.blocks), "utf8"))
  entries[0].label = "Changed library label"
  put(root, library.blocks, entries)
  const changed = await readBlockModelSourceRevision("owner-banner", root)
  expect(changed).not.toBe(original)
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
  put(root, ".formulacms/place.json", { format: 1, place: "mother" })
  expect(await readBlockModelSourceRevision("owner-banner", root)).not.toBe(changed)
  expect(warning).toHaveBeenCalled()
})

const missingPageMessage = "site/content-types.manifest.json has no Page content type (`page`). Every site needs it. Put back its entry in that file and the folder site/content-types/page, for example from a Git commit that still has them."

function fileContents(root: string, directory = ""): Record<string, string> {
  return Object.fromEntries(readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry): [string, string][] => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? Object.entries(fileContents(root, path)) : [[path, readFileSync(join(root, path)).toString("base64")]]
  }))
}

test.each([{ names: [] }, { names: ["other"] }])("site sync refuses missing internal page id without any write: $names", async ({ names }) => {
  const root = registrationFixture()
  const [page] = await readContentTypeManifest(root)
  // Even another type displayed as Page cannot replace the internal id.
  put(root, site.contentTypes, { $format: 1, contentTypes: names.map((type) => ({ ...page, type, labels: { en: { singular: "Page", plural: "Pages" } } })) })
  const before = fileContents(root)
  await expect(readContentTypeManifest(root).then((entries) => syncContentTypeRegistration(entries, { root })))
    .rejects.toThrow(new Error(missingPageMessage))
  expect(fileContents(root)).toEqual(before)
})

test("Page permits owner labels, fields, presentation and an empty starter selection alongside another type", async () => {
  const root = registrationFixture(true)
  const [page] = await readContentTypeManifest(root)
  const entries = [
    { ...page!, selected: false, labels: { en: { singular: "Story", plural: "Stories" } }, sharedFieldKeys: ["ownerField"], localizedFieldKeys: ["headline"], renderer: "none" as const, blockBody: false },
    { ...page!, type: "other", module: "other", exportName: "otherContentType", selected: false },
  ]
  put(root, site.contentTypes, { $format: 1, contentTypes: entries })
  expect(await readContentTypeManifest(root)).toEqual(entries)
  await syncContentTypeRegistration(await readContentTypeManifest(root), { root })
  expect(readFileSync(join(root, CONTENT_TYPE_REGISTRATION_FILES.selection), "utf8")).toContain("export const STARTER_CONTENT_TYPES = [\n\n] as const")
})

test.each(["mother", "child"] as const)("%s without site keeps the library reader result, including an empty library list", async (place) => {
  const root = fixture(place)
  const entries = JSON.parse(readFileSync(join(process.cwd(), library.contentTypes), "utf8"))
  put(root, library.contentTypes, entries)
  expect(await readContentTypeManifest(root)).toEqual(entries)
  put(root, library.contentTypes, [])
  expect(await readContentTypeManifest(root)).toEqual([])
})

test("mother ignores a site list with no Page", async () => {
  const root = fixture("mother")
  const entries = JSON.parse(readFileSync(join(process.cwd(), library.contentTypes), "utf8"))
  put(root, library.contentTypes, entries)
  both(root)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  expect(await readContentTypeManifest(root)).toEqual(entries)
})
