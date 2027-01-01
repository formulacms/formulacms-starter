// @vitest-environment node
import { createTranslator } from "next-intl"
import { getFunctionName } from "convex/server"
import en from "@/messages/admin/en.json"
import { duplicateBlockAction } from "@/app/(core)/admin/(authenticated)/blocks/actions"
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { tmpdir } from "node:os"
import { blockProfile } from "@/test-utils/block-profile"
import { convertedBlock } from "@/test-utils/converted-blocks"
import { copyLibraryPaths } from "@/test-utils/fixture-place"
import { savedEntry } from "@/test-utils/link-blocks"
import { dirname, join } from "node:path"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import { saveBackground, undoBackground } from "../visual-tweak/background-save"
import { hashTweakSource } from "../visual-tweak/class-operations"
import { enumerateTweakLocations } from "../visual-tweak/tweak-loc-core.cjs"
import { checkSiteFileImports } from "../../site/import-allowlist"
import { blockPaths } from "../../site/paths"
import { adaptPaste } from "./code/adapt-paste"
import { loadCurrentBlockDefinition } from "./despec"
import { duplicateBlock, duplicateRevision } from "./duplicate"
import { parseBlockSpecJson, persistBlockSpec, renameBlockMetadata } from "./persist"
import { blockOriginalReferencePaths } from "./reference"
import { readManifest } from "./registration"

let root: string
const read = (path: string) => readFile(join(root, path), "utf8")
const write = (path: string, value: string) => writeFile(join(root, path), value)
async function fixture() {
  root = await mkdtemp(join(tmpdir(), "duplicate-"))
  await mkdir(join(root, ".formulacms"))
  await write(".formulacms/place.json", JSON.stringify({ format: 1, place: "mother" }))
  await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir")
  await copyLibraryPaths(root, [
    "package.json", "tsconfig.json", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts", "convex/lib/blocks/keptFields.ts", "convex/lib/blocks/formTexts.ts", "convex/lib/blocks/formInputs.ts", "convex/lib/blocks/listSettings.ts",
    "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts",
    "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx",
    "components/blocks/block-styles.css",
    // The site owner can delete Rich text.
    ...["convex/lib/blocks/richText.ts", "components/blocks/rich-text.tsx", "components/blocks/rich-text.custom.css"].filter((path) => existsSync(path)),
  ])
}
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })

async function custom() {
  await fixture()
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "photo-card", label: "Portrait", description: "photo-card", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" }, photo: { kind: "image" } } },
    localizedSample: { fr: { "primary.caption": "photo-card" } },
  })), { root, styleSource: '[data-block="photo-card"] { --caption: "photo-card"; }\n.dark [data-block="photo-card"] { --bg: #111; }',
    rendererBody: '<section className="p-8"><Text fields={fields} fieldPath="primary.caption" ctx={ctx} /><KitImage fields={fields} fieldPath="primary.photo" ctx={ctx} /></section>' })
}
/** A text block of the site owner from before titles were required: an optional title over a long text. */
async function legacyText() {
  await fixture()
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "photo-card", label: "Portrait", description: "photo-card", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: {
      heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } },
      body: { kind: "richText", config: { profile: "full" } },
    } },
  })), { root, rendererBody: '<section><header className="mb-stack"><RichText fields={fields} fieldPath="primary.heading" ctx={ctx} /></header><RichText fields={fields} fieldPath="primary.body" ctx={ctx} /></section>' })
  const paths = blockPaths("photo-card", root)
  const descriptor = await read(paths.descriptor)
  const optional = descriptor.replace('heading: { role: "blockTitle" } }),', 'heading: { role: "blockTitle" } }).optional(),')
  expect(optional).not.toBe(descriptor)
  await write(paths.descriptor, optional)
  const renderer = await read(paths.renderer)
  const guarded = 'import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"\n' + renderer
    .replace("  const content = (", "  const hasHeading = isOutlineFieldVisible(block.primary.heading)\n  const content = (")
    .replace(/<header[\s\S]*<\/header>/, (header) => `{hasHeading && (${header})}`)
  expect(guarded).toContain("{hasHeading && (<header")
  expect(guarded).toContain("const hasHeading")
  await write(paths.renderer, guarded)
}
async function catalog(library = readBlockPresentationCatalog()) {
  const real = await library
  const types = ["notes", "photo-card"] as unknown as (typeof real.entries)[number]["type"][]
  return { ...real, installedTypes: [...real.installedTypes, ...types],
    contractDigests: { ...real.contractDigests, ...Object.fromEntries(types.map((type) => [type, "0".repeat(64)])) },
    entries: [...real.entries.map((entry) => ({ ...entry, rendererSource: blockPaths(entry.type, root).renderer })), ...types.map((type) => savedEntry(type, root))] }
}
async function copy(type: string, label: string, options: Partial<Parameters<typeof duplicateBlock>[3]> = {}) {
  return duplicateBlock(type, (await duplicateRevision(type, root))!, label, { root, catalog, unused: async () => true, ...options })
}
const facts = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown
const sources = (type: string) => {
  const { descriptor, renderer } = blockPaths(type, root)
  return Promise.all([descriptor, renderer].map(read))
}
async function definition(type: string) {
  return loadCurrentBlockDefinition(root, (await readManifest(root)).find(e => e.type === type)!)
}
test("Duplicate rewrites both selectors of a created block with dark twins", async () => {
  await fixture()
  const { spec, body: rendererBody, css } = convertedBlock("darkTwins")
  const asPasted = css!
  expect(rendererBody).toContain("dark:bg-background dark:text-foreground")
  expect(asPasted).toContain('[data-block="photo-card"]:not(:where(.dark *))')
  await persistBlockSpec(spec, { root, rendererBody, styleSource: asPasted })
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  expect(await read(blockPaths("new-portrait", root).style)).toBe(
    asPasted.replaceAll('[data-block="photo-card"]', '[data-block="new-portrait"]'))
})

test("Duplicate takes a code name of 61 letters, also when the name with its spaces is longer, and refuses 62", async () => {
  await custom()
  const words = "harbour ".repeat(7)
  expect(await copy("photo-card", words + "twelveletter")).toEqual({ type: "harbour-".repeat(7) + "twelveletter" })
  expect(await copy("photo-card", words + "twelveletters")).toEqual({ reason: "invalid" })
  expect(await copy("photo-card", "b".repeat(62))).toEqual({ reason: "invalid" })
})

test("Duplicate rewrites the whole CSS file of an AI block", async () => {
  await custom()
  const { styleSource } = adaptPaste({ type: "photo-card", body: "<section></section>" })
  expect(styleSource).toContain('[data-block="photo-card"] .prose {')
  await write(blockPaths("photo-card", root).style, styleSource)
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  expect(await read(blockPaths("new-portrait", root).style)).toBe(adaptPaste({ type: "new-portrait", body: "<section></section>" }).styleSource)
})

// C2 case 5: Duplicate runs creation admission; a From code paired link keeps its proof.
test("Duplicate copies a created block whose link has a separately bound label", async () => {
  await fixture()
  const { spec, body: rendererBody } = convertedBlock("link")
  Object.assign(spec, { type: "photo-card", label: "Portrait" })
  expect(spec.coverage).toEqual([expect.objectContaining({ path: "primary.link1", status: "structural" })])
  await persistBlockSpec(spec, { root, rendererBody })
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  const renderer = await read(blockPaths("new-portrait", root).renderer)
  expect(renderer).toContain("blockLinkAttrs(primary.link1, ctx)")
  expect(renderer).toContain('fieldPath="primary.link1Label"')
  expect((await definition("new-portrait")).coverage).toEqual(spec.coverage)
})

test("custom text and image keep their actual renderer, values and scoped style independently", async () => {
  await custom()
  expect(await copy("photo-card", "  New Portrait  ")).toEqual({ type: "new-portrait" })
  const original = await definition("photo-card")
  const clone = await definition("new-portrait")
  expect(clone.preview).toEqual(original.preview)
  expect(clone.localizedSample).toEqual(original.localizedSample)
  expect(clone.primary.default).toEqual(original.primary.default)
  const paths = blockPaths("new-portrait", root)
  expect(await read(paths.style)).toBe('[data-block="new-portrait"] { --caption: "photo-card"; }\n.dark [data-block="new-portrait"] { --bg: #111; }')
  expect(await read(paths.renderer)).toContain('className="p-8"')
  expect(await read(paths.renderer)).toContain("bindBlockFields(newPortraitDef, block)")
  await renameBlockMetadata("new-portrait", "New picture", root)
  expect((await readManifest(root)).slice(-2).map(e => e.label)).toEqual(["Portrait", "New picture"])
})
test.each([
  { description: "Portrait", shown: "New Portrait" },
  { description: "Photo card", shown: "New Portrait" },
  { description: "Portrait of a person", shown: "Portrait of a person" },
])("the description $description becomes $shown in the copy", async ({ description, shown }) => {
  await fixture()
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "photo-card", label: "Portrait", description, icon: "Layers", group: "misc",
    labels: { en: { label: "Portrait", description }, fr: { label: "Portrait", description: "Une photo et un nom" } },
    primary: { kind: "group", fields: { caption: { kind: "text" } } },
  })), { root })
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  expect((await readManifest(root)).at(-1)).toMatchObject({ type: "new-portrait", description: shown })
  expect((await definition("new-portrait")).labels).toEqual({
    en: { label: "New Portrait", description: shown }, fr: { label: "New Portrait", description: "Une photo et un nom" },
  })
})
test("registered Rich text keeps localized content, title role and body contract without legacy exemptions", blockProfile(["rich-text"]), async () => {
  await fixture()
  const before = await read(blockPaths("rich-text", root).descriptor)
  expect(await copy("rich-text", "Article prose")).toEqual({ type: "article-prose" })
  const original = await definition("rich-text")
  const clone = await definition("article-prose")
  expect(clone.preview).toEqual(original.preview)
  expect(clone.localizedSample).toEqual(original.localizedSample)
  expect(clone.labels?.fr?.label).toBe("Article prose")
  expect(clone.fieldLabels).toEqual(original.fieldLabels)
  expect(clone.markdownImport).toEqual(original.markdownImport)
  expect(await read(blockPaths("rich-text", root).descriptor)).toEqual(before)
  expect(await read("components/blocks/block-registry.tsx")).toContain("ArticleProseRenderer")
  expect((await readManifest(root)).at(-1)?.admission.exempt).toEqual([])
})

// The owner duplicated the Contact Form and was refused: the messages of both would have stood together.
test("a copy of the Contact Form has an identifier of its own, and the same questions, with one that a developer added", blockProfile(["contact-form"]), async () => {
  await fixture()
  await copyLibraryPaths(root, ["convex/lib/blocks/contactForm.ts", "components/blocks/contact-form.tsx"])
  const { descriptor, renderer } = blockPaths("contact-form", root)
  await write(descriptor, (await read(descriptor)).replace("  message: {", '  phone: { kind: "phone" },\n  message: {'))
  await write(renderer, (await read(renderer)).replace("                  <div>\n", '                  <div><Text fields={fields} fieldPath="primary.phoneLabel" as="span" ctx={ctx} /><KitInput fields={fields} ctx={ctx} name="phone" /><Text fields={fields} fieldPath="primary.phoneHelp" ctx={ctx} /></div>\n                  <div>\n'))
  const before = await sources("contact-form")
  expect(await copy("contact-form", "Ask us")).toEqual({ type: "ask-us" })
  const original = await definition("contact-form"), made = await definition("ask-us")
  expect([original.formId, made.formId]).toEqual(["contact", expect.stringMatching(/^form-[a-z0-9]{12}$/)])
  expect(Object.keys(made.inputs!)).toEqual(["name", "email", "phone", "message"])
  expect([made.inputs, made.localizedSample, made.requiresModule]).toEqual([original.inputs, original.localizedSample, "form"])
  expect(await sources("contact-form")).toEqual(before)
})

test("the Contact Form of before release 0.7 is not copied: its code sends under the identifier of the original", blockProfile(["contact-form"]), async () => {
  await fixture()
  await copyLibraryPaths(root, ["convex/lib/blocks/contactForm.ts", "components/blocks/contact-form.tsx"])
  const { descriptor } = blockPaths("contact-form", root)
  await write(descriptor, (await read(descriptor)).replace('  formId: "contact",\n  inputs,\n', ""))
  const prior = await files()
  expect(await copy("contact-form", "Ask us")).toHaveProperty("reason")
  expect(await files()).toEqual(prior)
})

for (const source of ["rich-text", "photo-card"]) {
  const needs = blockProfile(source === "rich-text" ? ["rich-text"] : [])
  const place = () => source === "rich-text" ? fixture() : legacyText()

  test(`${source} copies a legacy optional title over a full body as required`, needs, async () => {
    await place()
    expect(await read(blockPaths(source, root).descriptor)).toContain(".optional()")
    // A copy of the copy is a text block like the first one.
    for (const [from, name, type] of [[source, "Notes", "notes"], ["notes", "More notes", "more-notes"]] as const) {
      expect(await copy(from, name)).toEqual({ type })
      const paths = blockPaths(type, root)
      expect(await read(paths.descriptor)).not.toContain(".optional()")
      expect(await read(paths.renderer)).not.toContain("hasHeading && (")
      expect((await definition(type)).preview).toEqual((await definition(source)).preview)
    }
  })

  test(`review4 F1: customized ${source} with a basic body copies with a required heading`, needs, async () => {
    await place()
    const path = blockPaths(source, root).descriptor
    await write(path, (await read(path))
      .replace('profile: "full"', 'profile: "basic"')
      .replace('  markdownImport: { bodyField: "primary.body" },\n', ""))

    expect(await copy(source, "Notes")).toEqual({ type: "notes" })
    const notes = blockPaths("notes", root)
    const descriptor = await read(notes.descriptor)
    expect(descriptor).toContain('profile: "basic"')
    expect(descriptor).not.toContain(".optional()")
    expect(await read(notes.renderer)).not.toContain("hasHeading && (")
    expect((await definition("notes")).markdownImport).toBeUndefined()
  })
}

async function files() {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return Object.fromEntries(await Promise.all(entries.filter(e => e.isFile()).map(async e => {
    const path = join(e.parentPath, e.name)
    return [path, (await readFile(path)).toString("base64")]
  })))
}
test.each(["Create default", "Installed", "Reserved", "Local"])(
  "refuses a registration collision for %s before persistence", async name => {
    await custom()
    const index = "convex/lib/blocks/index.ts"
    const registry = "components/blocks/block-registry.tsx"
    await write(index, await read(index) + '\nexport { other as reservedDef } from "./other"\n')
    await write(registry, await read(registry) + '\nimport { Other as LocalRenderer } from "./other"\n')
    const before = await files()
    const afterStage = vi.fn()
    expect(await copy("photo-card", name, { afterStage })).toEqual({ reason: "taken" })
    expect(afterStage).not.toHaveBeenCalled()
    expect(await files()).toEqual(before)
  }
)

test.each([
  ["desktop reference", ["public/block-references/gallery.png"]],
  ["mobile reference", ["public/block-references/gallery.mobile.png"]],
  ["preserved original", null],
  ["comparison pair", ["public/block-sim/gallery.full.png", "public/block-sim/gallery.full.before.png"]],
  ["current comparison", ["public/block-sim/gallery.full.png"]],
  ["before comparison", ["public/block-sim/gallery.full.before.png"]],
  ["mobile comparison", ["public/block-sim/gallery.mobile.full.png"]],
  ["mobile before comparison", ["public/block-sim/gallery.mobile.full.before.png"]],
  ["catalog thumbnail", ["public/block-sim/gallery.png"]],
  ["before thumbnail", ["public/block-sim/gallery.before.png"]],
  ["mobile thumbnail", ["public/block-sim/gallery.mobile.png"]],
  ["mobile before thumbnail", ["public/block-sim/gallery.mobile.before.png"]],
  ["sample image", ["public/block-samples/gallery.webp"]],
] satisfies [string, string[] | null][])(
  "preserves the orphan %s and refuses the copy", async (_kind, paths) => {
    await custom()
    const assets = paths ?? [blockOriginalReferencePaths("gallery", root)[0]!]
    for (const path of assets) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await write(path, `unrelated asset at ${path}`)
    }
    const before = await files()
    const afterStage = vi.fn()
    expect(await copy("photo-card", "Gallery", { afterStage })).toEqual({ reason: "taken" })
    expect(afterStage).not.toHaveBeenCalled()
    expect(await files()).toEqual(before)
  }
)

test("creation rolls back all outputs through partial sync and cleanup, then retries", async () => {
  await custom()
  const before = await files()
  for (const failure of ["descriptor", "renderer", "style", "manifest", "registration:builder", "registration:block-styles", "cleanup"]) {
    let reached = false
    expect(await copy("photo-card", "Retry", { afterStage(stage) {
      if (stage === failure) { reached = true; throw new Error("injected") }
    } })).toEqual({ reason: "failed" })
    expect(reached, failure).toBe(true)
    expect(await files()).toEqual(before)
  }
  expect(await copy("photo-card", "Retry")).toEqual({ type: "retry" })
}, 30000)
test("duplicates a block with a numeric name segment and preserves its code name", async () => {
  await custom()
  expect(await copy("photo-card", "Name 3")).toEqual({ type: "name-3" })
  expect(await read(blockPaths("name-3", root).renderer)).toContain("bindBlockFields(name_3Def, block)")
})
test("rejects unsupported catalog choices, unavailable names, retained history and unsafe paths before writes", async () => {
  await custom()
  const before = await files()
  for (const name of ["", "   ", "1st", "a".repeat(81), "a/b", "constructor", "  PORTRAIT ", "Photo Card", (await readManifest(root))[0]!.type]) {
    expect(await copy("photo-card", name), name).toHaveProperty("reason")
  }
  expect(await copy("photo-card", "Retired", { unused: async () => false })).toEqual({ reason: "taken" })
  const base = await catalog()
  const choice = base.entries.at(-1)!
  for (const entries of [[], [...base.entries, { ...choice, id: "unused" }],
    [{ ...choice, installed: false }], [{ ...choice, state: "archived" as const }]]) {
    expect(await copy("photo-card", "Another", { catalog: async () => ({ ...base, entries }) }))
      .toEqual({ reason: "presentation" })
  }
  expect(await copy("../photo-card", "Other")).toHaveProperty("reason")
  expect(await copy("contact-form", "Other")).toHaveProperty("reason")
  expect(await files()).toEqual(before)
  const target = blockPaths("another", root).renderer
  await symlink(join(root, blockPaths("photo-card", root).renderer), join(root, target))
  expect(await copy("photo-card", "Another")).toHaveProperty("reason")
  expect(await files()).toEqual(before)
}, 20000)
test("a change to CSS, renderer or the sample invalidates the reviewed source", async () => {
  await custom()
  const paths = blockPaths("photo-card", root)
  for (const path of [paths.style, paths.renderer, paths.descriptor]) {
    const revision = (await duplicateRevision("photo-card", root))!
    await write(path, await read(path) + "\n")
    const before = await files()
    expect(await duplicateBlock("photo-card", revision, "Stale", { root, catalog, unused: async () => true }))
      .toEqual({ reason: "stale" })
    expect(await files()).toEqual(before)
  }
})
test("only one competing submit owns the normalized key", async () => {
  await custom()
  const results = await Promise.all(["Photo   panel", "photo-panel"].map(name => copy("photo-card", name)))
  expect(results.filter(r => "type" in r)).toEqual([{ type: "photo-panel" }])
  expect((await readManifest(root)).filter(e => e.type === "photo-panel")).toHaveLength(1)
})

test("explicit additions use fresh IDs and dispatch to separate persisted components after editing the copy", async () => {
  await custom()
  expect(await copy("photo-card", "Gallery")).toEqual({ type: "gallery" })
  const { updateBlockRendererBody } = await import("./persist")
  await updateBlockRendererBody("gallery",
    '<section className="p-12"><Text fields={fields} fieldPath="primary.caption" ctx={ctx} /><KitImage fields={fields} fieldPath="primary.photo" ctx={ctx} /></section>', root)
  // Load the generated registry in its own namespace, with shared runtime
  // modules from the checkout and both block implementations from this root.
  for (const file of ["identity", "occurrencePresentation", "sample", "walk", "iconNames"]) {
    const path = "convex/lib/blocks/" + file + ".ts"
    await cp(path, join(root, path))
  }
  for (const { type } of await readManifest(root)) {
    const paths = blockPaths(type, root)
    for (const file of [paths.renderer, paths.descriptor]) {
      if (!(await read(file).catch(() => null))) await symlink(join(process.cwd(), file), join(root, file))
    }
  }
  for (const path of ["lib/modules", "lib/forms", "convex/lib/definitions"])
    await symlink(join(process.cwd(), path), join(root, path))
  await write("tsconfig.json", JSON.stringify({ compilerOptions: {
    jsx: "react-jsx", paths: { "@/*": ["./*", join(process.cwd(), "*")] },
  } }))
  const { register } = await import("tsx/esm/api")
  const { pathToFileURL } = await import("node:url")
  const { renderToStaticMarkup } = await import("react-dom/server")
  vi.stubGlobal("React", await import("react"))
  const loader = register({ namespace: crypto.randomUUID(), tsconfig: join(root, "tsconfig.json") })
  const load = (file: string) => loader.import(pathToFileURL(join(root, file)).href, import.meta.url)
  try {
    const { createSampleBlock } = await load("convex/lib/blocks/sample.ts")
    const { BLOCK_COMPONENTS } = await load("components/blocks/block-registry.tsx")
    const source = createSampleBlock("photo-card", { locale: "fr" })
    const prior = JSON.stringify([source])
    const added = createSampleBlock("gallery", { locale: "fr" })
    expect(added.id).not.toBe(source.id)
    expect(added.primary).toEqual(source.primary)
    added.primary.caption = "Second image"
    expect(JSON.stringify([source])).toBe(prior)
    const page = [source, added]
    const html = page.map(block => renderToStaticMarkup(BLOCK_COMPONENTS[block.type](block, {})))
    expect(html[0]).toContain("p-8")
    expect(html[0]).toContain("photo-card")
    expect(html[1]).toContain("p-12")
    expect(html[1]).toContain("Second image")
  } finally {
    vi.unstubAllGlobals()
    await loader.unregister()
  }
})

test("the final precondition sees intervening source changes, and first use during sync rolls back", async () => {
  await custom()
  const paths = blockPaths("photo-card", root)
  const edited = (await read(paths.style)) + "\n"
  expect(await copy("photo-card", "Concurrent", { catalog: async () => {
    await write(paths.style, edited)
    return catalog()
  } })).toEqual({ reason: "stale" })
  expect(await read(paths.style)).toBe(edited)
  const before = await files()
  const unused = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await copy("photo-card", "Concurrent", { unused })).toEqual({ reason: "taken" })
  expect(unused.mock.calls).toEqual([["concurrent"], ["concurrent"]])
  expect(await files()).toEqual(before)
})

test("unsupported CSS, renderer dependencies and unknown installation refuse without writing", async () => {
  await custom()
  const paths = blockPaths("photo-card", root)
  const checks = [
    [paths.style, "body { color: red }"],
    [paths.style, '[data-block="photo-card"]:not(:where(.dark *)) p { color: red }'],
    [paths.style, '[data-block="photo-card"] .prose p { color: red }'],
    [paths.renderer, 'import "./other"\n' + await read(paths.renderer)],
    [".formulacms/place.json", "{}"],
  ] as const
  for (const [path, invalid] of checks) {
    const valid = await read(path)
    expect(invalid).not.toEqual(valid)
    await write(path, invalid)
    const prior = await files()
    expect(await copy("photo-card", "Another"), path).toHaveProperty("reason")
    expect(await files()).toEqual(prior)
    await write(path, valid)
  }
})

test("a block with a saved background picture is copied with it, and Undo in the original does not touch the copy", async () => {
  await custom()
  const before = await sources("photo-card")
  const backend = { address: "http://127.0.0.1:3210", read: async () => ({ fields: JSON.stringify(await definition("photo-card")), photos: false }) }
  const saved = await saveBackground({ root, type: "photo-card", operations: [], background: {
    target: enumerateTweakLocations(before[1]!, blockPaths("photo-card", root).renderer).find(({ tag }) => tag === "section")!.loc,
    sourceHash: hashTweakSource(before[1]!), strength: "50" } }, { backend, runGate: async () => {} })
  if (!saved.ok) throw new Error(saved.error)
  expect(await copy("photo-card", "Notes")).toEqual({ type: "notes" })
  const copied = await sources("notes")
  const drawn = (text: string) => text.slice(text.indexOf("<section"), text.lastIndexOf("</section>"))
  expect(drawn(copied[1]!)).toBe(drawn((await sources("photo-card"))[1]!))
  expect(drawn(copied[1]!)).toContain('fieldPath="primary.background"')
  const [original, clone] = [await definition("photo-card"), await definition("notes")]
  expect(facts(clone.primary)).toEqual(facts(original.primary))
  expect(clone.preview).toEqual(original.preview)
  expect(clone.fieldLabels).toEqual(original.fieldLabels)
  expect(await undoBackground({ root, type: "photo-card", checkpointId: saved.checkpointId! }, backend)).toMatchObject({ ok: true })
  expect(await sources("photo-card")).toEqual(before)
  expect(await sources("notes")).toEqual(copied)
  // A copy of the copy is copied in the same way.
  expect(await copy("notes", "New Portrait")).toEqual({ type: "new-portrait" })
}, 60_000)

test("a block with a field that is not required is copied with it, with a sample text and without one", async () => {
  await custom()
  const { descriptor } = blockPaths("photo-card", root)
  const required = await read(descriptor)
  const optional = required.replace(/caption: text\((.*?)\)/, "caption: text($1).optional()")
  expect(optional).not.toBe(required)
  await write(descriptor, optional)
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  expect(facts((await definition("new-portrait")).primary)).toEqual(facts((await definition("photo-card")).primary))
  const empty = optional.replace(/("?caption"?: )"[^"]+"/, `$1""`)
  expect(empty).not.toBe(optional)
  await write(descriptor, empty)
  expect(await copy("photo-card", "Second Portrait")).toEqual({ type: "second-portrait" })
  expect((await definition("second-portrait")).preview).toEqual((await definition("photo-card")).preview)
}, 60_000)

test("child selection writes only independent site-owned files and preserves the library", async () => {
  await fixture()
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "wall-note", label: "Wall note", description: "A library block", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" } } },
  })), root)
  const library = await read("lib/blocks/blocks.manifest.json")
  await write(".formulacms/place.json", JSON.stringify({ format: 1, place: "child" }))
  await mkdir(join(root, "site"))
  await write("site/blocks.manifest.json", JSON.stringify({ $format: 1, blocks: [] }))
  await write("site/content-types.manifest.json", JSON.stringify({ $format: 1, contentTypes: [] }))
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "photo-card", label: "Portrait", description: "Site photo", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" }, photo: { kind: "image" } } },
  })), root)
  expect(await copy("photo-card", "Wall note")).toEqual({ reason: "taken" })
  expect(await copy("photo-card", "Site photo")).toEqual({ type: "site-photo" })
  const copied = blockPaths("site-photo", root)
  expect(copied.descriptor).toBe("site/blocks/site-photo/descriptor.ts")
  expect(await read(copied.renderer)).toContain("bindBlockFields(sitePhotoDef, block)")
  expect(await read("lib/blocks/blocks.manifest.json")).toEqual(library)
  expect((await readManifest(root)).at(-1)).toMatchObject({ type: "site-photo", origin: "user" })

  // The owner's renderer uses a link and a part of the site.
  const renderer = blockPaths("photo-card", root).renderer
  const created = await read(renderer)
  const own = created.replace(/<Text\b[^>]*\/>/, '<Badge><Link href="/">$&</Link></Badge>')
  expect(own).toContain("<Badge><Link")
  const importing = (path: string) => write(renderer, `import Link from "next/link"\nimport { Badge } from "${path}"\n${own}`)
  await importing("@/site/parts/ui/badge")
  expect(await copy("photo-card", "Linked photo")).toEqual({ type: "linked-photo" })
  const linked = blockPaths("linked-photo", root)
  expect(await read(linked.renderer)).toContain('import { Badge } from "@/site/parts/ui/badge"')
  for (const path of [linked.descriptor, linked.renderer]) expect(checkSiteFileImports(path, await read(path))).toEqual([])
  // Not on the list of the site, and files that the copy would not have.
  for (const path of ["@/lib/auth/server", "./helper", "@/site/blocks/photo-card"]) {
    await importing(path)
    expect(await copy("photo-card", "Second photo"), path).toEqual({ reason: "source" })
  }
  // The visitor's address comes from a link field, never from a text of the page.
  await importing("@/site/parts/ui/badge")
  await write(renderer, (await read(renderer)).replace("</section>", '<a href={primary.caption}>More</a></section>'))
  expect(await copy("photo-card", "Second photo")).toEqual({ reason: "source" })

  // Another module of the site has the same names as the block. They stay: only the names of the block change.
  const shared = 'import { PhotoCard as Frame, PhotoCardBlock } from "@/site/parts/photo-card"'
  await write(renderer, `${shared}\n${created
    .replace("{ PhotoCardBlock }", "{ PhotoCardBlock as Own }").replace("block: PhotoCardBlock", "block: Own")
    .replace(/<Text\b[^>]*\/>/, '<Frame photoCardDef="x"><PhotoCardBlock>$&</PhotoCardBlock></Frame>')}`)
  expect(await copy("photo-card", "Framed photo")).toEqual({ type: "framed-photo" })
  const framed = await read(blockPaths("framed-photo", root).renderer)
  for (const text of [shared, "{ FramedPhotoBlock as Own }", "function FramedPhoto(", "bindBlockFields(framedPhotoDef, block)", '<Frame photoCardDef="x"><PhotoCardBlock>'])
    expect(framed).toContain(text)
  await write(renderer, `import { PhotoCard } from "@/site/parts/photo-card"\n${created}`)
  expect(await copy("photo-card", "Second photo")).toEqual({ reason: "source" })
})

test("Duplicate copies a block of the site whose links stand in a button of the site", async () => {
  await fixture()
  await write(".formulacms/place.json", JSON.stringify({ format: 1, place: "child" }))
  await mkdir(join(root, "site"))
  await write("site/blocks.manifest.json", JSON.stringify({ $format: 1, blocks: [] }))
  await write("site/content-types.manifest.json", JSON.stringify({ $format: 1, contentTypes: [] }))
  const { spec, body: rendererBody } = convertedBlock("linkAndRows")
  await persistBlockSpec(spec, { root, rendererBody })
  // By hand, as a site owner does: both links go into the button of the site.
  const source = blockPaths("photo-card", root)
  const own = `import { Button } from "@/site/parts/ui/button"\n${(await read(source.renderer))
    .replace(/<a\b[\s\S]*?<\/a>/g, '<Button asChild size="lg">$&</Button>')}`
  expect(own.match(/<Button asChild size="lg"><a\b/g)).toHaveLength(2)
  await write(source.renderer, own)
  const kept = () => Promise.all([source.descriptor, source.renderer, source.style].map(read))
  const before = await kept()
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  const copied = await read(blockPaths("new-portrait", root).renderer)
  const drawn = (text: string) => text.slice(text.indexOf("<section"), text.lastIndexOf("</section>"))
  expect(drawn(copied)).toBe(drawn(own))
  expect(copied).toContain('import { Button } from "@/site/parts/ui/button"')
  expect((await definition("new-portrait")).preview).toEqual((await definition("photo-card")).preview)
  expect(await kept()).toEqual(before)
})

test("Duplicate copies a block with a page field, as in the guide, and the copy starts without a page", async () => {
  await fixture()
  await write(".formulacms/place.json", JSON.stringify({ format: 1, place: "child" }))
  await mkdir(join(root, "site"))
  await write("site/blocks.manifest.json", JSON.stringify({ $format: 1, blocks: [] }))
  await write("site/content-types.manifest.json", JSON.stringify({ $format: 1, contentTypes: [] }))
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type: "photo-card", label: "Portrait", description: "photo-card", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" }, trips: { kind: "list", config: { min: 1 }, item: { kind: "group", fields: { name: { kind: "text" } } } } } },
  })), { root, rendererBody: '<section><Text fields={fields} fieldPath="primary.caption" ctx={ctx} />{primary.trips.map((row, index) => <Text fields={fields} fieldPath={`primary.trips[${index}].name`} ctx={ctx} />)}</section>' })
  const source = blockPaths("photo-card", root)
  await write(source.renderer, (await read(source.renderer))
    .replace("</section>", "<BookedSeats pageId={block.primary.bookedPage?.pageId} /></section>")
    .replace(/^/, 'import { BookedSeats } from "@/site/parts/booked-seats"\n'))
  const plain = await read(source.descriptor)
  const page = 'relation({ pageTypes: ["page"] })'
  await write(source.descriptor, plain.replace("import { group,", "import { group, relation,")
    .replace("primary = group({", `$& bookedPage: ${page}.optional(),`)
    .replace(/item: group\(\{|list\(\s*group\(\{/, `$& page: ${page}.optional(),`))
  expect((await read(source.descriptor)).split(page)).toHaveLength(3)
  expect(await copy("photo-card", "New Portrait")).toEqual({ type: "new-portrait" })
  const { primary, preview } = await definition("new-portrait")
  expect(primary.config.fields).toHaveProperty("bookedPage.kind", "relation")
  expect(primary.config.fields).toHaveProperty("trips.config.item.config.fields.page.kind", "relation")
  expect(preview!.primary).not.toHaveProperty("bookedPage")

  // The site owner chose pages in the sample. French has its own text and the same pages.
  const filled = (await read(source.descriptor))
    .replace(/(preview\w*: Infer<typeof primary\.validator> = \{|primary: \{)/, '$1\n    bookedPage: { pageId: "chosenpage1" as never },')
    .replace(/("trips": \[\s*\{)/, '$1 page: { pageId: "chosenpage2" as never, }, ')
    .replace(/\n  preview:/, '\n  localizedSample: { fr: { caption: "Le lac" } },$&')
  for (const id of [1, 2]) expect(filled).toContain(`chosenpage${id}`)
  await write(source.descriptor, filled)
  const before = await definition("photo-card")
  expect(JSON.stringify(before.preview)).toContain("chosenpage2")
  expect(await copy("photo-card", "Third Portrait")).toEqual({ type: "third-portrait" })
  const third = await definition("third-portrait")
  expect(await read(blockPaths("third-portrait", root).descriptor)).not.toContain("chosenpage")
  expect((third.preview!.primary as { trips: object[] }).trips).toHaveLength((before.preview!.primary as { trips: object[] }).trips.length)
  expect(third.localizedSample).toEqual({ fr: { caption: "Le lac" } })
  expect(await read(source.descriptor)).toBe(filled)

  // An id that the copy cannot find in the sample itself is never copied in silence.
  await write(source.descriptor, filled.replace('"chosenpage1" as never', "chosen as never").replace(/\nconst primary/, '\nconst chosen = "chosenpage1"$&'))
  expect(await copy("photo-card", "Fourth Portrait")).toEqual({ reason: "source" })
  await write(source.descriptor, filled.replace('{ pageId: "chosenpage1"', '{ ...{}, pageId: "chosenpage1"'))
  expect(await copy("photo-card", "Fourth Portrait")).toEqual({ reason: "source" })
  await write("site/chosen.ts", 'export const chosen = "chosenpage1"\n')
  await write(source.descriptor, `import { chosen } from "@/site/chosen"\n${filled.replace('"chosenpage1" as never', "chosen as never")}`)
  expect(await copy("photo-card", "Fourth Portrait")).toEqual({ reason: "source" })

  // A list whose rows are page fields themselves.
  await write(source.descriptor, filled.replace("primary = group({", `$& pages: list(${page}, { min: 1 }),`)
    .replace("bookedPage: { pageId", 'pages: [{ pageId: "chosenpage3" as never }, { pageId: "chosenpage4" as never }],\n    $&'))
  expect(JSON.stringify((await definition("photo-card")).preview)).toContain("chosenpage4")
  expect(await copy("photo-card", "Fifth Portrait")).toEqual({ type: "fifth-portrait" })
  expect(await read(blockPaths("fifth-portrait", root).descriptor)).not.toContain("chosenpage")
  expect((await definition("fifth-portrait")).preview!.primary).toHaveProperty("pages", [{}, {}])
})

const usage = vi.hoisted(() => vi.fn())
let library: ReturnType<typeof readBlockPresentationCatalog>
vi.mock("@/lib/auth/server", () => ({
  requireAuth: async () => {},
  fetchAuthQuery: (query: never, args: { type: string }) =>
    getFunctionName(query) === "cms/blocks:getPresentationCatalog"
      ? catalog(library) : usage(args.type),
}))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: async () => {} }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: never) => createTranslator({ locale: "en", messages: en, namespace }),
}))

describe("the action on the site owner's block", () => {
  // The running site knows the block of `custom()`.
  const registered = REGISTERED_BLOCK_TYPES as unknown as string[]
  beforeAll(async () => {
    library = Promise.resolve(await readBlockPresentationCatalog())
    registered.push("photo-card")
  })
  afterAll(() => { registered.splice(registered.indexOf("photo-card"), 1) })

test.each(["deleted", "archived", "incomplete", "malformed", "offline", "missing", "cleanup", "local", "free"])(
  "Duplicate action shows the correct result for %s", async scenario => {
    await custom()
    const before = await files()
    const free = { complete: true, archived: false, hasHistory: false, usageCount: 0 }
    usage.mockReset().mockResolvedValue({ ...free, hasHistory: true })
    if (scenario === "archived") usage.mockResolvedValue({ ...free, archived: true })
    if (scenario === "incomplete") usage.mockResolvedValue({ ...free, complete: false, usageCount: 1 })
    if (scenario === "malformed") usage.mockResolvedValue({ ...free, hasHistory: null })
    if (scenario === "offline") usage.mockRejectedValue(new Error("offline"))
    if (scenario === "missing") usage.mockResolvedValue(undefined)
    if (scenario === "cleanup") usage.mockResolvedValueOnce(free)
    if (scenario === "free") usage.mockResolvedValue(free)
    const revision = (await duplicateRevision("photo-card", root))!
    const cwd = process.cwd()
    try {
      process.chdir(root)
      const result = await duplicateBlockAction("photo-card", revision, scenario === "local" ? "Portrait" : "My copy")
      if (scenario === "free") {
        expect(result).toEqual({ type: "my-copy" })
        expect(usage).toHaveBeenCalledTimes(2)
        expect(await read("components/blocks/my-copy.tsx")).toContain("MyCopy")
        return
      }
      if (!("reason" in result) || result.reason === "unconfirmed") throw new Error("Expected refusal")
      const t = createTranslator({ locale: "en", messages: en, namespace: "blocks.catalog.duplicate" })
      const message = t(result.reason, { type: "photo-card", field: result.field ?? "" })
      if (scenario === "local") {
        expect(usage).not.toHaveBeenCalled()
        expect(message).toBe(en.blocks.catalog.duplicate.taken)
      } else {
        expect(usage).toHaveBeenCalledWith("my-copy")
        const expected = ["deleted", "archived", "cleanup"].includes(scenario)
          ? en.blocks.nameReserved : en.blocks.nameUnverified
        expect(message).toBe(expected.replace("{name}", "my-copy"))
      }
      expect(await files()).toEqual(before)
    } finally {
      process.chdir(cwd)
    }
  }, 20000
)
})
