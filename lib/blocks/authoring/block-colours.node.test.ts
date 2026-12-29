// Release 0.5.5 step 12: the owner gives parts of a pasted block the named colours of the site.
// The saved block can then still be changed and duplicated.
import { cp, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { blockRows, pickColour, type ColourRow } from "@/app/(sim)/block-sim/[type]/colour-rows"
import { tweakTargetsForSource } from "@/app/(sim)/block-sim/[type]/tweak-target"
import { duplicateSaved, saveBlock } from "@/test-utils/link-blocks"
import { blockPaths } from "../../site/paths"
import { applyClassOperationFileBatch } from "../visual-tweak/class-operation-files"
import type { ClassTweakOperation } from "../visual-tweak/class-operations"
import { ownColours, refusedColour } from "../visual-tweak/own-colours"
import { COLOUR_AXES, SITE_CORNER } from "../visual-tweak/map-target"
import { emitScopedSpacingUtility, findExpectedSpacingUtility, operationGroup } from "../visual-tweak/spacing-operation"
vi.mock("@/config/site-modes", () => ({ SITE_MODES: "both" }))
import { generateFromCode } from "./code/server"
import { loadCurrentBlockDefinition } from "./despec"
import { readBlockModelSourceRevision } from "./model-source-revision"
import { readManifest } from "./registration"
import { validateRendererBindings } from "./renderer-binding-rule"
import { readStoredBlockSpec, updateBlockModel } from "./service"
import { siteColours } from "./style-values"

const card = (name: string, price: string) => `<li class="rounded-lg border border-gray-200 p-6 hover:bg-gray-50 dark:border-neutral-700 dark:hover:bg-neutral-700"><h3 class="text-lg font-semibold text-gray-900">${name}</h3>
<p class="mt-2 text-sm text-gray-700">${price}</p>
<a class="mt-6 inline-block rounded-md bg-indigo-600 px-4 py-2 text-white hover:bg-transparent hover:text-indigo-600" href="#">Choose a plan</a></li>`
const paste = `<section class="bg-blue-100 py-12 text-[#0e7490] dark:bg-blue-500/20 dark:text-white"><h2 class="text-3xl font-bold text-gray-900">Plans for every team</h2>
<p class="mt-2">Pay by the month.</p><p class="mt-4">No contract.</p>
<ul class="mt-8 grid gap-6">${[card("Starter", "12 a month"), card("Team", "29 a month"), card("Company", "79 a month")].join("\n")}</ul></section>`

let root = ""
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = "" })

const file = () => blockPaths("price-cards", root).renderer
const source = (type = "price-cards") => readFile(join(root, blockPaths(type, root).renderer), "utf8")
const check = async (type: string) => validateRendererBindings(await source(type), type,
  await loadCurrentBlockDefinition(root, (await readManifest(root)).find(entry => entry.type === type)!), false)
const targets = (text: string) => tweakTargetsForSource(text, file()).map(target => ({ ...target, label: target.tag, path: target.loc }))
const row = (text: string, use: string, name: string) => blockRows(targets(text), {}, false).find(row => row.places[0]!.use === use && row.name === name)!

/** Saves one pick as the editor does. */
async function pick(row: ColourRow, name: string, own = false) {
  const operations = operationsOf(row, name, own)
  expect(await applyClassOperationFileBatch({ root, type: "price-cards", operations })).toMatchObject({ ok: true, applied: operations.length })
}
const operationsOf = (row: ColourRow, name: string, own = false) => pickColour(row, name, {}, own).map(({ axis, edit: { target, suffix, remove } }): ClassTweakOperation => {
    const next = emitScopedSpacingUtility(axis, suffix, "desktop")
    const expected = findExpectedSpacingUtility(target.sourceClassTokens, axis, "desktop")
    const common = { target: target.loc, tag: target.tag, sourceHash: target.sourceHash, scope: "desktop" as const, group: operationGroup(axis) }
    return remove ? { ...common, kind: "class.remove", expected: expected!, postcondition: { kind: "class-absent" } }
      : { ...common, kind: "class.replace", expected, next, postcondition: { kind: "class-token", value: next } }
  })

it("saves the names of the site's colours, and a field change, Duplicate and the block check accept them", async () => {
  const { spec, rendererBody } = await generateFromCode(paste, "html", "Price cards", "as-pasted")
  root = await saveBlock(spec, rendererBody)
  await cp("app/globals.css", join(root, "app/globals.css"))
  const pasted = await source()
  expect(blockRows(targets(pasted), {}, false).map(({ name, places }) => `${[...new Set(places.map(({ use }) => use))].join("+")} ${name} ${places.length}`)).toEqual([
    "color [#0e7490] 1", "color gray-900 2", "color gray-700 1", "color white 1", "background-color blue-100 1", "background-color indigo-600 1",
    "border-color gray-200 1", "hover:background-color gray-50 1",
  ])

  await pick(row(pasted, "color", "gray-900"), "primary")
  const swapped = pasted.replaceAll("text-gray-900", "text-primary")
  expect(await source()).toBe(swapped)
  await pick(row(swapped, "background-color", "indigo-600"), "accent-brand")
  const linked = swapped.replace("bg-indigo-600 px-4", "bg-accent-brand px-4")
  expect(await source()).toBe(linked)

  // A border, a background under the pointer, and a background that is see-through in dark mode.
  for (const [use, from, to] of [["border-color", "gray-200", "border"], ["hover:background-color", "gray-50", "muted"], ["background-color", "blue-100", "primary"]])
    await pick(row(await source(), use!, from!), to!)
  const follows = linked.replace("border-gray-200", "border-border").replace(" dark:border-neutral-700", "")
    .replace(" hover:bg-gray-50", " hover:bg-muted").replace(" dark:hover:bg-neutral-700", "")
    .replace("bg-blue-100", "bg-primary").replace("dark:bg-blue-500/20", "dark:bg-primary/20")
  expect(await source()).toBe(follows)
  // The site's corner on the words of the link.
  const words = targets(follows).find(({ tag, loc }) => {
    const [line, column] = loc.split(":").slice(-2).map(Number)
    return tag === "Text" && follows.split("\n")[line! - 1]!.slice(column! - 1).split("/>")[0]!.includes("Label`}")
  })!
  const cornered = "lg:[&&&]:rounded-lg"
  expect(await applyClassOperationFileBatch({ root, type: "price-cards", operations: [{ kind: "class.replace", target: words.loc, tag: "Text", sourceHash: words.sourceHash,
    scope: "desktop", group: "radius:rounded", expected: null, next: cornered, postcondition: { kind: "class-token", value: cornered } }] })).toMatchObject({ ok: true })
  const before = await source()
  expect(before).toContain(`<Text className="${cornered}" `)

  // A paragraph that gets its colour, and that of dark mode, from the section.
  const paragraph = targets(before).find(({ sourceClassTokens }) => sourceClassTokens.join(" ") === "mt-2")!
  await pick({ name: "[#0e7490]", places: [{ use: "color", target: paragraph }], dark: false }, "primary")
  const saved = await source()
  expect(saved.replace("mt-2 text-primary", "mt-2")).toBe(before)
  expect(await check("price-cards")).toEqual([])

  const changed = { ...(await readStoredBlockSpec("price-cards", root))!, preview: spec.preview }
  const [field] = Object.entries(changed.primary.fields).find(([, { kind }]) => kind === "text")!
  changed.primary.fields[field] = { kind: "text", config: { maxLength: 60 } }
  expect(await updateBlockModel(
    { specJson: JSON.stringify(changed), expectedType: "price-cards", expectedSourceRevision: (await readBlockModelSourceRevision("price-cards", root))! },
    {
      runModelGate: async type => { const failures = await check(type); if (failures.length) throw new Error(failures.join("\n")) },
    },
    root,
  )).toMatchObject({ type: "price-cards" })
  expect(await source()).toBe(saved)
  expect(await duplicateSaved("price-cards", "Price copy", root)).toEqual({ type: "price-copy" })
  expect(await source("price-copy")).toContain("mt-2 text-primary")
  expect(await source("price-copy")).toContain(cornered)
  expect(await check("price-copy")).toEqual([])

  // Undo after Save, for every change of this test: the pasted source is back. A class that had left stands
  // last, and the words of the link, without a class before, keep an empty list.
  const first = targets(pasted)
  const operations = targets(saved).flatMap((target, index) => [...COLOUR_AXES, SITE_CORNER].flatMap((axis): ClassTweakOperation[] => {
    const [expected, next] = [target, first[index]!].map(({ sourceClassTokens }) => findExpectedSpacingUtility(sourceClassTokens, axis, "desktop"))
    const common = { target: target.loc, tag: target.tag, sourceHash: target.sourceHash, scope: "desktop" as const, group: operationGroup(axis) }
    return expected === next ? [] : next ? [{ ...common, kind: "class.replace", expected: expected!, next, postcondition: { kind: "class-token", value: next } }]
      : [{ ...common, kind: "class.remove", expected: expected!, postcondition: { kind: "class-absent" } }]
  }))
  expect(await applyClassOperationFileBatch({ root, type: "price-cards", operations })).toMatchObject({ ok: true, applied: operations.length })
  const sorted = (text: string) => text.replace(' className=""', "").replace(/className="([^"]*)"/g, (_, classes: string) => `className="${classes.split(" ").sort().join(" ")}"`)
  expect(sorted(await source())).toBe(sorted(pasted))
}, 60_000)

it("saves a colour of the block for one mode, and refuses a colour that no menu offers", async () => {
  const { spec, rendererBody } = await generateFromCode(paste, "html", "Price cards", "as-pasted")
  root = await saveBlock(spec, rendererBody)
  await cp("app/globals.css", join(root, "app/globals.css"))
  const pasted = await source()
  const names = ownColours(pasted, siteColours(await readFile("app/globals.css", "utf8"))).map(({ name }) => name)
  expect(names).toEqual(expect.arrayContaining(["gray-900", "gray-700", "[#0e7490]", "indigo-600", "neutral-700"]))
  expect(names).not.toEqual(expect.arrayContaining(["transparent"]))
  // The title had one class for both modes: dark mode keeps it.
  await pick(row(pasted, "color", "gray-900"), "indigo-600", true)
  const saved = await source()
  expect(saved).toBe(pasted.replaceAll("text-gray-900", "text-indigo-600 dark:text-gray-900").replace(/(text-indigo-600) dark:text-gray-900([^"]+)"/g, '$1$2 dark:text-gray-900"'))
  for (const name of ["red-500", "[#123456]", "(--admin-line)", "indigo-600/x"]) {
    expect(await applyClassOperationFileBatch({ root, type: "price-cards", operations: operationsOf(row(saved, "color", "gray-700"), name) })).toMatchObject({ ok: false, code: "invalid-operation" })
    expect(await source()).toBe(saved)
  }
  await pick(row(saved, "color", "gray-700"), "gray-900", true)
}, 60_000)

it("offers a colour that the site's CSS gets, and none of the admin", async () => {
  const css = await readFile("app/globals.css", "utf8")
  const names = (text: string) => siteColours(text).flatMap(({ name, second }) => second ? [] : [name])
  expect(names(css)).toContain("primary")
  expect(names(css).filter(name => /admin|sidebar/.test(name))).toEqual([])
  const more = css.replace("@theme inline {", "@theme inline {\n  --color-harbour: var(--harbour);") + "\n:root { --harbour: #123456; }"
  expect(names(more).filter(name => !names(css).includes(name))).toEqual(["harbour"])
  expect(siteColours(more).find(({ name }) => name === "harbour")).toEqual({ name: "harbour", value: "var(--harbour)" })
})

it("takes None on a button of the site in both modes", async () => {
  const css = await readFile("app/globals.css", "utf8")
  const refused = (next: string) => refusedColour([{ target: "jsx.1", tag: "Button", sourceHash: "", scope: "desktop", group: operationGroup("background-color"),
    kind: "class.replace", expected: "bg-primary", next, postcondition: { kind: "class-token", value: next } }], "bg-primary", "bg-primary", css)
  expect(["bg-transparent", "dark:bg-transparent", "bg-red-500"].filter(refused)).toEqual(["bg-red-500"])
  // The words of a formatted text: a colour of the block or of the site, and dark mode as it was.
  const rich = (next: string) => refusedColour([{ target: "jsx.1", tag: "RichText", sourceHash: "", scope: "desktop", group: operationGroup("rich:color"),
    kind: "class.replace", expected: null, next, postcondition: { kind: "class-token", value: next } }], "bg-[#6B6860]", "", css)
  expect(["rich:text-[#6B6860]", "rich:text-primary", "dark:rich:text-inherit", "rich:text-red-500"].filter(rich)).toEqual(["rich:text-red-500"])
  const line = (next: string) => refusedColour([{ target: "jsx.1", tag: "div", sourceHash: "", scope: "desktop", group: operationGroup("border-style"),
    kind: "class.replace", expected: null, next, postcondition: { kind: "class-token", value: next } }], "border-dotted", "", css)
  expect(["border-none", "border-dotted", "border-dashed"].filter(line)).toEqual(["border-dashed"])
})
