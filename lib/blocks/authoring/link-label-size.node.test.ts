// Release 0.5.5 step 13, repair 3. The owner of a site makes the words of a link larger in the block editor,
// in a block made from a pasted section. The block can then still be changed and duplicated.
import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { tweakTargetsForSource } from "@/app/(sim)/block-sim/[type]/tweak-target"
import { duplicateSaved, renderer, saveBlock } from "@/test-utils/link-blocks"
import { blockPaths } from "../../site/paths"
import { applyClassOperationFileBatch } from "../visual-tweak/class-operation-files"
import { hashTweakSource, type ClassTweakOperation } from "../visual-tweak/class-operations"
import { generateFromCode } from "./code/server"
import { loadCurrentBlockDefinition } from "./despec"
import { readBlockModelSourceRevision } from "./model-source-revision"
import { readManifest } from "./registration"
import { validateRendererBindings } from "./renderer-binding-rule"
import { readStoredBlockSpec, updateBlockModel } from "./service"

// Price cards of a real form: each card has a name, a price and a link; one more link stands below the cards.
const card = (name: string, price: string) => `<li class="rounded-lg border p-6"><h3 class="text-lg font-semibold">${name}</h3>
<p class="mt-2 text-sm">${price}</p>
<a class="mt-6 inline-block rounded-md px-4 py-2" href="#">Choose a plan</a></li>`
const paste = `<section class="py-12"><h2 class="text-3xl font-bold">Plans for every team</h2>
<ul class="mt-8 grid gap-6">${[card("Starter", "12 a month"), card("Team", "29 a month"), card("Company", "79 a month")].join("\n")}</ul>
<a class="mt-8 inline-block underline" href="#">Compare all plans</a></section>`

let root = ""
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = "" })

const source = (type: string) => readFile(join(root, blockPaths(type, root).renderer), "utf8")
/** The registered check of a saved block. */
const check = async (type: string) => validateRendererBindings(await source(type), type,
  await loadCurrentBlockDefinition(root, (await readManifest(root)).find(entry => entry.type === type)!), false)

it.each([
  ["a larger font on the words of a link of the block", 'fieldPath="primary.link1Label"', false],
  ["a larger font on the words of a link of a row", "[${index0}].link1Label`}", false],
  // The editor takes its classes away and leaves an empty className.
  ["a larger font that is saved, undone and saved again", 'fieldPath="primary.link1Label"', true],
])("%s: a field change, Duplicate and the block check accept it", async (_case, label, undone) => {
  const { spec, rendererBody } = await generateFromCode(paste, "html", "Price cards", "as-pasted")
  // No address in the sample, as in every pasted section.
  expect(JSON.stringify(spec.preview)).not.toMatch(/"type":"(?:external|internal)"/)
  root = await saveBlock(spec, rendererBody)
  const file = blockPaths("price-cards", root).renderer
  const words = (text: string) => {
    const lines = text.split("\n")
    const found = tweakTargetsForSource(text, file).filter(({ tag, loc }) => {
      const [line, column] = loc.split(":").slice(-2).map(Number)
      return tag === "Text" && lines[line! - 1]!.slice(column! - 1).split("/>")[0]!.includes(label)
    })
    expect(found).toHaveLength(1)
    return { target: found[0]!.loc, tag: "Text", scope: "desktop" as const, sourceHash: hashTweakSource(text) }
  }
  const sizes = [["typography:text", "lg:[&&&]:text-[24px]"], ["typography:leading", "lg:[&&&]:leading-[1.375]"]] as const
  const save = async (operations: ClassTweakOperation[]) =>
    expect(await applyClassOperationFileBatch({ root, type: "price-cards", operations })).toMatchObject({ ok: true, applied: 2 })
  let host = words(await source("price-cards"))
  await save(sizes.map(([group, next]) => ({ ...host, kind: "class.replace", group, expected: null, next, postcondition: { kind: "class-token", value: next } })))
  if (undone) {
    host = words(await source("price-cards"))
    await save(sizes.map(([group, expected]) => ({ ...host, kind: "class.remove", group, expected, postcondition: { kind: "class-absent" } })))
  }
  const written = `<Text className="${undone ? "" : sizes.map(([, next]) => next).join(" ")}" `
  const saved = await source("price-cards")
  expect(saved).toContain(written)
  expect(await check("price-cards")).toEqual([])

  // The sent definition keeps its sample, so the link of the sample still has no address.
  const changed = { ...(await readStoredBlockSpec("price-cards", root))!, preview: spec.preview }
  changed.primary.fields.link1Label = { kind: "text", config: { maxLength: 60 } }
  expect(await updateBlockModel(
    { specJson: JSON.stringify(changed), expectedType: "price-cards", expectedSourceRevision: (await readBlockModelSourceRevision("price-cards", root))! },
    {
      readUsage: async () => ({ usageCount: 1, hasHistory: false }) as never,
      runModelGate: async type => { const failures = await check(type); if (failures.length) throw new Error(failures.join("\n")) },
    },
    root,
  )).toMatchObject({ type: "price-cards" })
  expect((await readStoredBlockSpec("price-cards", root))!.primary.fields.link1Label).toMatchObject({ config: { maxLength: 60 } })
  expect(await source("price-cards")).toBe(saved)

  expect(await duplicateSaved("price-cards", "Price copy", root)).toEqual({ type: "price-copy" })
  expect(await source("price-copy")).toContain(written)
  expect(await check("price-copy")).toEqual([])
}, 60_000)

it("refuses every other class on the words of a link", async () => {
  const { spec, rendererBody } = await generateFromCode(paste, "html", "Price cards", "as-pasted")
  const validate = (attribute: string) => renderer(spec, rendererBody, text =>
    text.replace('fieldPath="primary.link1Label"', `$& ${attribute}`)).validate()
  expect(validate('className="lg:[&&&]:text-[24px]"')).toEqual([])
  for (const attribute of ['className=" "', 'className="sr-only"', 'className="lg:[&&&]:text-[24px] hidden"', 'className="lg:[&&&]:hidden"',
    'className={"lg:[&&&]:text-[24px]"}', 'className="lg:[&&&]:text-[24px]" className="lg:[&&&]:leading-[1.375]"'])
    expect(validate(attribute), attribute).not.toEqual([])
})
