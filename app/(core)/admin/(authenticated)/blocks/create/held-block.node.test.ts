// Release 0.5.5 step 8c: Create sends the id of the answer that the server holds, and exactly the block that
// was shown is saved. Every section and every answer here is written by hand.
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createTranslator } from "next-intl"
import { renderToStaticMarkup } from "react-dom/server"
import sharp from "sharp"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { clearCodePreviewAction } from "@/app/(sim)/block-sim/from-code/actions"
import { heldAnswer, heldBlock, holdAnswer, holdVersion, holdWithoutPaste } from "@/app/(sim)/block-sim/from-code/held"
import PreviewPage from "@/app/(sim)/block-sim/from-code/[nonce]/page"
import { aiBlockFrom, aiBlockWithoutPaste, type AiAnswer } from "@/lib/blocks/authoring/code/answer-block"
import { cellsLimit, compareBlock } from "@/lib/blocks/authoring/code/compare-block"
import { readContentList } from "@/lib/blocks/authoring/code/content-list"
import { siteStyles } from "@/lib/blocks/authoring/code/site-styles"
import { createBlockRecoverably } from "@/lib/blocks/authoring/create"
import { loadCurrentBlockDefinition } from "@/lib/blocks/authoring/despec"
import { readManifest } from "@/lib/blocks/authoring/registration"
import { specToPrimitive, type FieldSpec } from "@/lib/blocks/authoring/scaffold"
import { recoverBlockChange } from "@/lib/blocks/authoring/write-lock"
import { applyClassOperationBatch, hashTweakSource } from "@/lib/blocks/visual-tweak/class-operations"
import { enumerateTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-core.cjs"
import { blockPaths } from "@/lib/site/paths"
import en from "@/messages/admin/en.json"
import { copyLibraryPaths } from "@/test-utils/fixture-place"
import { anchor, bound, listOf, none, pair, rows, words } from "@/test-utils/link-blocks"
import { createHeldBlockAction, persistGeneratedBlock } from "./actions"

const mocks = vi.hoisted(() => ({ usage: vi.fn(), auth: vi.fn(), owner: vi.fn(), gate: vi.fn(), revalidate: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ requireAuth: mocks.auth, fetchAuthQuery: mocks.usage }))
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: never) => createTranslator({ locale: "en", messages: en, namespace }),
}))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: mocks.owner }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))
vi.mock("../gate", () => ({ runBlockGate: mocks.gate }))
vi.mock("@/lib/blocks/authoring/create", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/blocks/authoring/create")>()
  return { ...actual, createBlockRecoverably: vi.fn(actual.createBlockRecoverably) }
})

// Each test runs in a project of its own, with the real checks, the real held files and the real writer.
const repository = process.cwd()
let root: string
const free = { complete: true, archived: false, hasHistory: false, usageCount: 0 }
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.usage.mockReset().mockResolvedValue(free)
  root = mkdtempSync(join(tmpdir(), "held-block-"))
  mkdirSync(join(root, ".formulacms"))
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  symlinkSync(join(repository, "node_modules"), join(root, "node_modules"), "dir")
  await copyLibraryPaths(root, ["package.json", "tsconfig.json", "app/globals.css", "app/site.css", "app/site-styles.generated.css", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts",
    "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "lib/blocks/blocks.manifest.json",
    "components/blocks/block-registry.tsx"])
  process.chdir(root)
})
afterEach(() => {
  process.chdir(repository)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const svg = '<svg class="size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 4h9"/></svg>'
const icon = (path: string) => `<KitIcon ${bound(path, "size-5")} place="pasted" />`
const doc = (...content: object[]) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content }] })
/** A section with an icon, a list, a text with a link and a link that has no name. The tidy step rewrites `[10rem]`. */
function crew(title: string, people = ["Ann", "Bob"]): [paste: string, answer: AiAnswer] {
  const person = (name: string) => `<li class="py-2"><p class="font-bold">${name}</p></li>`
  return [
    `<section class="bg-slate-50 min-h-[10rem]">${svg}<p class="text-slate-900">${title}</p>\n` +
      `<div class="mt-2">Read <a href="/story">our story</a> today.</div>\n` +
      `<ul class="mt-4">${people.map(person).join("\n")}</ul>\n<a class="text-gray-700" href="#">${svg}</a></section>`,
    {
      fields: {
        icon1: { kind: "icon" }, heading: { kind: "text" }, copy: { kind: "richText", config: { profile: "inline" } },
        people: listOf({ name: { kind: "text" } }), icon2: { kind: "icon" }, ...pair(1),
      },
      sample: {
        icon1: "", heading: title, icon2: "", link1Label: "", link1: none, people: people.map(name => ({ name })),
        copy: doc({ type: "text", text: "Read " }, { type: "text", text: "our story", marks: [{ type: "link", attrs: { href: "" } }] }, { type: "text", text: " today." }),
      },
      body: `<section className="bg-slate-50 min-h-[10rem]">${icon("primary.icon1")}${words("primary.heading", "p", "text-slate-900")}` +
        `<RichText ${bound("primary.copy", "mt-2")} />` +
        `<ul className="mt-4">${rows(0, "primary", "people", "py-2", words("primary.people[${index0}].name", "p", "font-bold"))}</ul>` +
        `${anchor("primary", 1, "primary.", "text-gray-700", `${icon("primary.icon2")}<span className="sr-only">${words("primary.link1Label")}</span>`)}</section>`,
    },
  ]
}
/** Holds a finished answer, as Preview does, and gives its id. */
async function hold(title: string, name = "Crew", body = (checked: string) => checked) {
  const [paste, answer] = crew(title)
  const block = await aiBlockFrom(paste, name, answer)
  if (!block.ok) throw new Error(JSON.stringify([block.reason, block.details]))
  return holdAnswer([paste, name, "as-pasted"], answer, { ...block, body: body(block.body) }).nonce
}
const heldFolder = () => join(root, ".formulacms/local/from-code")
const heldFile = (id: string) => join(heldFolder(), `${id}.jsx`)
const gone = { status: "refused", reason: "held" }
const own = (message: string) => ({ status: "refused", reason: "own", message })
/** The whole project without the held answers: a refused Create may leave no trace in it. */
const files = () => Object.fromEntries(["app", "components", "convex", "lib", "public", "docs"].map(folder => join(root, folder)).filter(existsSync)
  .flatMap(folder => readdirSync(folder, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
  .map(entry => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), "base64")]))
const written = (type: string) => {
  const { renderer, style } = blockPaths(type, root)
  return { renderer: readFileSync(join(root, renderer), "utf8"), css: readFileSync(join(root, style), "utf8") }
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value))
const indented = (body: string) => body.split("\n").map(line => line && `    ${line}`).join("\n")

test("saves a version with the styles of the site letter for letter, and a colour of the Block editor then changes only its own place", async () => {
  const id = await hold("Our crew"), copy = heldAnswer(id)!
  const { body } = siteStyles(copy.body, copy.spec.primary.fields, readFileSync("app/globals.css", "utf8"))
  expect(body).toMatch(/className="bg-muted min-h-40 contain-paint"[^]*className="text-foreground"/)
  await createHeldBlockAction(holdVersion(id, copy, body).nonce)
  const { renderer } = written("crew"), file = blockPaths("crew", root).renderer
  expect(renderer).toContain(`\n  const content = (\n${indented(body)}\n  )\n`)
  const { loc } = enumerateTweakLocations(renderer, file).find(({ tag }: { tag: string }) => tag === "section")!
  const next = "bg-brand"
  const saved = applyClassOperationBatch({ source: renderer, file, operations: [{ kind: "class.replace", target: loc, tag: "section", scope: "desktop",
    group: "colour:background-color", expected: "bg-muted", next, sourceHash: hashTweakSource(renderer), postcondition: { kind: "class-token", value: next } }] })
  expect(saved).toMatchObject({ ok: true, source: renderer.replace("bg-muted", next) })
}, 20_000)

test("a photo that the product lets fill its place keeps frame and sizes on Create, and on Save in the Block editor", async () => {
  const fills = "absolute inset-0 -z-10 size-full object-cover"
  const paste = `<section class="relative isolate p-4"><img class="${fills}" src="dough.jpg" alt="Dough"><p class="text-sm">Our bread</p></section>`
  const answer: AiAnswer = { fields: { photo: { kind: "image" }, name: { kind: "text" } }, sample: { photo: { alt: "Dough" }, name: "Our bread" },
    body: `<section className="relative isolate p-4"><KitImage ${bound("primary.photo", fills)} />${words("primary.name", "p", "text-sm")}</section>` }
  const block = await aiBlockFrom(paste, "Bread", answer)
  if (!block.ok) throw new Error(JSON.stringify(block.details))
  await createHeldBlockAction(holdAnswer([paste, "Bread", "as-pasted"], answer, block).nonce)
  const { renderer } = written("bread"), file = blockPaths("bread", root).renderer, kept = `className="${fills}" frame="cover" sizes="100vw"`
  expect(renderer).toContain(kept)
  const { loc } = enumerateTweakLocations(renderer, file).find(({ tag }: { tag: string }) => tag === "section")!
  const next = "lg:[&&&]:p-8"
  const saved = applyClassOperationBatch({ source: renderer, file, operations: [{ kind: "class.replace", target: loc, tag: "section", scope: "desktop",
    group: "spacing:p", expected: null, next, sourceHash: hashTweakSource(renderer), postcondition: { kind: "class-token", value: next } }] })
  expect(saved).toMatchObject({ ok: true, source: expect.stringContaining(kept) })
}, 20_000)

test("refuses an answer that is too large to compare with its paste", async () => {
  const [paste, answer] = crew("Our crew", Array.from({ length: Math.sqrt(cellsLimit) }, (_, i) => `Person ${i}`))
  expect(await aiBlockFrom(paste, "Crew", answer)).toMatchObject({ ok: false, reasonInfo: { key: "code.cannotAdapt" }, details: ["the paste: #cells"] })
})

test("refuses an address in a text, and a text that the cleaning would change", async () => {
  const [paste, answer] = crew("Our crew")
  const copy = answer.sample.copy as string
  const given = async (copy: string) => {
    const block = await aiBlockFrom(paste, "Crew", { ...answer, sample: { ...answer.sample, copy } })
    return block.ok ? [] : block.details
  }
  expect(await given(copy)).toEqual([])
  // The same link over two lines may carry its address on the line break alone.
  const lines = copy.replace('{"type":"text","text":" today."}', '{"type":"hardBreak","marks":[{"type":"link","attrs":{"href":""}}]},$&')
  for (const address of ['"href":"/story"', '"href":"","pageId":"page"']) {
    expect(await given(copy.replace('"href":""', address))).toEqual(["primary.copy: a link in a text has an address"])
    expect(await given(lines.replace('hardBreak","marks":[{"type":"link","attrs":{"href":""', match => match.replace('"href":""', address)))).toEqual(["primary.copy: a link in a text has an address"])
  }
  expect(await given("Read our story\n\ntoday.")).toEqual(["primary.copy: the cleaning of the text changes its words, its paragraphs or its marks"])
})

test("saves exactly the held block, and then its file is gone", async () => {
  const id = await hold("Our crew"), held = heldAnswer(id)!
  // What the frame draws is already the text of Save, and the link of its text has no address.
  expect(held.body).toContain("min-h-40")
  expect(json(held.spec.preview)).toMatchObject({ primary: { copy: doc(
    { type: "text", text: "Read " }, { type: "text", text: "our story", marks: [{ type: "link", attrs: { href: "" } }] }, { type: "text", text: " today." }) } })

  expect(await createHeldBlockAction(id)).toMatchObject({ type: "crew", label: "Crew", canonicalized: [], unrenderedFields: [] })
  const { renderer, css } = written("crew")
  expect(renderer).toContain(`\n  const content = (\n${indented(held.body)}\n  )\n`)
  expect(css).toBe(held.styleSource)
  // Read back from the written file: the fields, the sample values and the mark of the link without a name.
  const entry = (await readManifest(root)).find(({ type }) => type === "crew")!
  const definition = await loadCurrentBlockDefinition(root, entry)
  expect(json(definition.primary)).toEqual(json(specToPrimitive(held.spec.primary)))
  expect(json(definition.preview)).toEqual(json(held.spec.preview))
  expect(json(definition.coverage)).toEqual(json(held.spec.coverage))
  expect(held.spec.coverage).toMatchObject([{ path: "primary.link1", unnamed: ["primary.link1"] }])

  expect(createBlockRecoverably).toHaveBeenCalledExactlyOnceWith(held.spec, expect.objectContaining({ bodyRules: "ai" }))
  expect(mocks.gate).toHaveBeenCalledOnce()
  expect(mocks.revalidate).toHaveBeenCalledWith("/admin/blocks/crew")
  expect(existsSync(heldFile(id))).toBe(false)
}, 20_000)

test("saves the block of a paste with a table, a map and an old opacity, read again without the table and with a picture for the map", async () => {
  const paste = `<section class="bg-black bg-opacity-40 p-4"><div><iframe src="https://maps.google.com/maps?q=Quebec"></iframe></div>
    <p class="text-sm">Our tours</p><table><tr><td>9 euros</td></tr></table></section>`
  const answer: AiAnswer = { fields: { map: { kind: "image" }, copy: { kind: "text" } }, sample: { map: { alt: "" }, copy: "Our tours" },
    body: `<section className="bg-black/40 p-4"><div><KitImage ${bound("primary.map")} /></div>${words("primary.copy", "p", "text-sm")}</section>` }
  const block = await aiBlockFrom(paste, "Tours", answer)
  if (!block.ok) throw new Error(JSON.stringify(block.details))
  expect([block.faults, block.notCopied]).toEqual([[], [{ key: "table" }]])
  const { nonce } = holdAnswer([paste, "Tours", "as-pasted"], answer, block)
  expect(heldAnswer(nonce)?.spec.type).toBe("tours")
  expect(await createHeldBlockAction(nonce)).toMatchObject({ type: "tours" })
  expect(written("tours").renderer).toContain("bg-black/40 p-4")
}, 20_000)

test("the link in the sentence of an announcement stays on its words, without an address, also after Create", async () => {
  const classes = "font-medium underline underline-offset-4 hover:no-underline"
  const note = doc({ type: "text", text: "Spring sale: 20% off annual plans until 31 March. " },
    { type: "text", text: "Shop the sale", marks: [{ type: "link", attrs: { href: "" } }] })
  const paste = `<div data-announcement class="bg-indigo-600 px-4 py-2.5 text-white"><p class="text-center text-sm">
    Spring sale: 20% off annual plans until 31 March. <a href="#" class="${classes}">Shop the sale</a></p></div>`
  const answer: AiAnswer = {
    fields: { note: { kind: "richText", config: { profile: "inline" } } },
    // AI also says how the link opens: only the link stays.
    sample: { note: note.replace('"href":""', '"href":"","target":"_blank"') },
    body: `<section className="bg-indigo-600 px-4 py-2.5 text-white"><RichText ${bound("primary.note", "text-center text-sm")} /></section>`,
  }
  const block = await aiBlockFrom(paste, "Announcement", answer)
  if (!block.ok) throw new Error(JSON.stringify(block.details))
  expect(block.spec.preview?.primary).toEqual({ note })
  await createHeldBlockAction(holdAnswer([paste, "Announcement", "as-pasted"], answer, block).nonce)
  const entry = (await readManifest(root)).find(({ type }) => type === "announcement")!
  expect(json((await loadCurrentBlockDefinition(root, entry)).preview)).toEqual({ primary: { note } })
}, 20_000)

test("steps of which only the last looks different: the link in the sentence of each step is right for the comparison, and only a lost one is named", async () => {
  const steps = ["Pack", "Sail", "Land"]
  const paste = `<section class="py-8"><div class="grid">${steps.map((step, i) => `<div class="flex${i < 2 ? " pb-12" : ""}"><p>${step} with <a href="/crew">our crew</a> today.</p></div>`).join("\n")}</div></section>`
  const copy = (step: string) => doc({ type: "text", text: `${step} with ` }, { type: "text", text: "our crew", marks: [{ type: "link", attrs: { href: "" } }] }, { type: "text", text: " today." })
  const answer: AiAnswer = {
    fields: { steps: listOf({ copy: { kind: "richText", config: { profile: "inline" } } }) },
    sample: { steps: steps.map(step => ({ copy: copy(step) })) },
    body: `<section className="py-8"><ul className="grid">${rows(0, "primary", "steps", "flex pb-12 last-of-type:pb-0", `<RichText ${bound("primary.steps[${index0}].copy")} />`)}</ul></section>`,
  }
  const block = await aiBlockFrom(paste, "Steps", answer)
  if (!block.ok) throw new Error(JSON.stringify(block.details))
  const held = (await heldBlock(holdAnswer([paste, "Steps", "as-pasted"], answer, block).nonce))!
  expect(held.spec.preview?.primary).toEqual(answer.sample)
  const read = readContentList(paste)
  if (!read.ok) throw new Error(read.refused.code)
  const compared = (sample: AiAnswer["sample"]) => compareBlock(read.list, { fields: held.spec.primary.fields, sample, body: held.body })
  expect(compared(held.spec.preview!.primary as AiAnswer["sample"])).toMatchObject({ verdict: "no-fault-found", allowed: [] })
  const lost = steps.map((step, i) => ({ copy: i < 2 ? copy(step) : doc({ type: "text", text: `${step} with our crew today.` }) }))
  expect(compared({ steps: lost }).faults).toMatchObject([{ check: "lost", expected: 'link "our crew"', place: { line: 3 } }])
}, 20_000)

test("two tabs each save their own block", async () => {
  const [one, two] = [await hold("Our crew"), await hold("Our boats", "Boats")]
  await createHeldBlockAction(two)
  expect(existsSync(heldFile(one))).toBe(true)
  await createHeldBlockAction(one)
  expect(readFileSync(join(root, blockPaths("boats", root).descriptor), "utf8")).toContain("Our boats")
  expect(readFileSync(join(root, blockPaths("crew", root).descriptor), "utf8")).toContain("Our crew")
})

/** Changes the header of a held file, as an editor could. */
function editHeader(id: string, change: (held: { styleSource: string; spec: { label: string } }) => void) {
  const [header, ...body] = readFileSync(heldFile(id), "utf8").split("\n")
  const held = JSON.parse(Buffer.from(header!.slice(3), "base64url").toString())
  change(held)
  writeFileSync(heldFile(id), [`// ${Buffer.from(JSON.stringify(held)).toString("base64url")}`, ...body].join("\n"))
}

test.each<[string, (id: string) => unknown]>([
  ["dropped, because the code or the name changed", id => clearCodePreviewAction(id)],
  ["too old", () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3_600_001 })],
  ["changed on disk: code", id => writeFileSync(heldFile(id), readFileSync(heldFile(id), "utf8").replace("</section>", "{process.exit(1)}</section>"))],
  ["changed on disk: another class that is allowed", id => writeFileSync(heldFile(id), readFileSync(heldFile(id), "utf8").replace("bg-slate-50", "bg-slate-100"))],
  ["changed on disk: CSS", id => editHeader(id, held => { held.styleSource += "\nbody { display: none }" })],
  ["changed on disk: another name that is allowed", id => editHeader(id, held => { held.spec.label = "Boats" })],
])("saves nothing of a held answer that is %s", async (_what, change) => {
  const id = await hold("Our crew"), before = files()
  await change(id)
  expect(await createHeldBlockAction(id)).toEqual(gone)
  expect(createBlockRecoverably).not.toHaveBeenCalled()
  expect(files()).toEqual(before)
})

test("takes an id and nothing else", async () => {
  const id = await hold("Our crew"), call = createHeldBlockAction as (...args: unknown[]) => Promise<unknown>
  for (const data of [[], [[id]], [id, { rendererBody: "<section />" }]]) expect(await call(...data)).toEqual(own("Invalid block input."))
  expect(await call(`../from-code/${id}`)).toEqual(gone)
  expect(createBlockRecoverably).not.toHaveBeenCalled()
})

test("pressed twice at once, and once more: one block", async () => {
  const id = await hold("Our crew")
  const results = await Promise.allSettled([createHeldBlockAction(id), createHeldBlockAction(id)])
  expect(results.filter(result => result.status === "fulfilled" && "type" in result.value)).toHaveLength(1)
  const after = files()
  expect(await createHeldBlockAction(id)).toEqual(gone)
  expect(files()).toEqual(after)
  expect((await readManifest(root)).filter(({ type }) => type === "crew")).toHaveLength(1)
})

test("a file that cannot be deleted does not fail a finished Save, and saves no second block", async () => {
  const id = await hold("Our crew")
  chmodSync(heldFolder(), 0o500)
  try {
    expect(await createHeldBlockAction(id)).toMatchObject({ type: "crew" })
    expect(existsSync(heldFile(id))).toBe(true)
    const after = files()
    expect(await createHeldBlockAction(id)).toEqual(own(expect.stringMatching(/already/)))
    expect(files()).toEqual(after)
  } finally {
    chmodSync(heldFolder(), 0o700)
  }
})

const noDisk = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
test.each<[string, () => void, object]>([
  ["the block check fails", () => mocks.gate.mockRejectedValueOnce(new Error("gate refused")), own("gate refused")],
  ["the disk is full", () => mocks.gate.mockRejectedValueOnce(noDisk()), { status: "refused", reason: "failed" }],
  ["the name is taken", () => mocks.usage.mockResolvedValueOnce({ ...free, hasHistory: true }), { reason: "name" }],
])("when %s, no file is left and the same answer can be saved again", async (_what, fail, result) => {
  const id = await hold("Our crew"), before = files()
  fail()
  expect(await createHeldBlockAction(id)).toMatchObject(result)
  expect(files()).toEqual(before)
  expect(await recoverBlockChange(root)).toBeNull()
  expect(mocks.revalidate).not.toHaveBeenCalled()
  expect(await createHeldBlockAction(id)).toMatchObject({ type: "crew" })
})

test("refuses a held body that the tidy step of Save would still change", async () => {
  // The rules for AI code allow this class, so the answer is held and drawn: with the class that Save would replace.
  const id = await hold("Our crew", "Crew", body => body.replace("min-h-40", "min-h-[10rem]")), before = files()
  expect(heldAnswer(id)?.body).toContain("min-h-[10rem]")
  expect(await createHeldBlockAction(id)).toEqual(own(en.blocks.create.code.cannotAdapt))
  expect(mocks.gate).not.toHaveBeenCalled()
  expect(files()).toEqual(before)
})

test("Save refuses a body outside the rules for AI code, and writes nothing", async () => {
  const { spec, body } = heldAnswer(await hold("Our crew"))!, before = files()
  const save = (rendererBody: string) => createBlockRecoverably(spec, { rendererBody, bodyRules: "ai" })
  await expect(save(body.replace("</section>", "<b>{String(process.env.HOME)}</b></section>"))).rejects.toThrow(en.blocks.create.code.cannotAdapt)
  expect(files()).toEqual(before)
  await expect(save(body)).resolves.toMatchObject({ type: "crew" })
})

// Real case: the backend goes away between Preview and Create.
test.each([
  new Error("[CONVEX Q(cms/owner:getOwnerSession)] [Request ID: 1a2b] Server Error"),
  new TypeError("fetch failed"),
])("the text of Convex or of the network stays in the log of the server: %s", async error => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const id = await hold("Our crew"), before = files()
  mocks.owner.mockRejectedValueOnce(error)
  expect(await createHeldBlockAction(id)).toEqual({ status: "refused", reason: "failed" })
  expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ cause: error }))
  log.mockRestore()
  expect(files()).toEqual(before)
  expect(await createHeldBlockAction(id)).toMatchObject({ type: "crew" })
})

test.each([
  ["signed out", "Sign in to create blocks."],
  ["another user", "Only the installation owner can create blocks."],
  ["production", "Block creation is only available in local development."],
])("refuses a direct call: %s", async (condition, message) => {
  const id = await hold("Our crew")
  if (condition === "signed out") mocks.auth.mockRejectedValueOnce(new Error(message))
  if (condition === "another user") mocks.owner.mockRejectedValueOnce(new Error(message))
  if (condition === "production") vi.stubEnv("NODE_ENV", "production")
  expect(await createHeldBlockAction(id)).toEqual(own(message))
  expect(createBlockRecoverably).not.toHaveBeenCalled()
  expect(existsSync(heldFile(id))).toBe(true)
})

// Step 10, first part: the same held file, drawing and Save for an answer to a description or an image. It has no paste.
const card = "rounded-lg bg-card p-6"
/** A banner with a title, a list, and a button that AI put over the page. */
const banner = (change: Partial<AiAnswer> = {}): AiAnswer => ({
  label: "Spring banner", description: "A banner with three offers.", icon: "Megaphone", group: "cta",
  fields: { heading: { kind: "text" }, offers: listOf({ name: { kind: "text" }, ...pair(1) }), icon1: { kind: "icon" }, ...pair(1) },
  sample: { heading: "Spring is here", offers: ["Tulips", "Roses"].map(name => ({ name, link1Label: `Buy ${name}`, link1: none })),
    icon1: "Phone", link1Label: "Call us", link1: none },
  body: `<section className="-mt-8 min-h-[10rem] bg-muted">${words("primary.heading", "p", card)}` +
    `<ul className="mt-4">${rows(0, "primary", "offers", "py-2", words("primary.offers[${index0}].name", "p") + anchor("item0", 1, "primary.offers[${index0}]."))}</ul>` +
    `${anchor("primary", 1, "primary.", "fixed bottom-4 right-4 md:sticky", `${icon("primary.icon1")}<span className="sr-only">${words("primary.link1Label")}</span>`)}</section>`,
  ...change,
})
const holdBanner = async (change?: Partial<AiAnswer>, image?: Parameters<typeof holdWithoutPaste>[2]) => {
  const held = await holdWithoutPaste("", banner(change), image)
  if (!held.ok) throw new Error(held.reason)
  return held.nonce
}
const draw = async (nonce: string) => renderToStaticMarkup(await PreviewPage({ params: Promise.resolve({ nonce }), searchParams: Promise.resolve({}) }))
const photo = async () => ({ mediaType: "image/jpeg", cssWidth: 1280, variant: "mobile" as const,
  source: await sharp({ create: { width: 640, height: 200, channels: 3, background: "#7a3" } }).jpeg().toBuffer() })

test("a block from a description: what is held is drawn and saved, in the look of the site and in its own place", async () => {
  const id = await holdBanner(), held = (await heldBlock(id))!
  expect(held).toMatchObject({ source: "description", styleSource: "",
    spec: { type: "spring-banner", label: "Spring banner", description: "A banner with three offers.", icon: "Megaphone", group: "cta" } })
  // The tidy step is done, the corners are as AI wrote them, and nothing leaves the block.
  expect(held.body).toContain(`<section className="min-h-40 bg-muted contain-paint">`)
  expect(held.body).toContain(card)
  expect(held.body).toContain(`className="bottom-4 right-4"`)

  const html = await draw(id)
  for (const text of ["Spring is here", "Buy Roses", "Call us", ".bg-muted"]) expect(html).toContain(text)
  // The space around the block comes from the rule of the site.
  expect(html).not.toContain("--public-block-padding")

  expect(await createHeldBlockAction(id)).toMatchObject({ type: "spring-banner", canonicalized: [], unrenderedFields: [] })
  const { renderer, css } = written("spring-banner")
  expect(renderer).toContain(`\n  const content = (\n${indented(held.body)}\n  )\n`)
  expect(css).toBe("")
  const definition = await loadCurrentBlockDefinition(root, (await readManifest(root)).find(({ type }) => type === "spring-banner")!)
  expect(json(definition.primary)).toEqual(json(specToPrimitive(held.spec.primary)))
  expect(json(definition.preview)).toEqual(json(held.spec.preview))
  expect(json(definition.coverage)).toEqual(json(held.spec.coverage))
  expect(createBlockRecoverably).toHaveBeenCalledExactlyOnceWith(held.spec, expect.objectContaining({ bodyRules: "ai" }))
  expect(existsSync(join(root, "public/block-references"))).toBe(false)
  expect(existsSync(heldFile(id))).toBe(false)
}, 20_000)

test("a block from an image: Save keeps the image beside it as today, and a changed image saves nothing", async () => {
  const image = await photo(), id = await holdBanner({}, image), before = files()
  expect(await draw(id)).toContain("Spring is here")
  const whole = readFileSync(heldFile(id))
  editHeader(id, held => Object.assign(held, { image: { bytes: Buffer.from("another image").toString("base64"), mediaType: image.mediaType, cssWidth: 1280, variant: "mobile" } }))
  expect(await createHeldBlockAction(id)).toEqual(gone)
  expect(files()).toEqual(before)
  writeFileSync(heldFile(id), whole)

  expect(readdirSync(heldFolder())).toEqual([`${id}.jsx`])
  expect(await createHeldBlockAction(id)).toMatchObject({ type: "spring-banner" })
  expect(existsSync(heldFile(id))).toBe(false)
  const kept = (type: string) => ({
    png: readFileSync(join(root, `public/block-references/${type}.mobile.png`), "base64"),
    original: readFileSync(join(root, `.formulacms/local/block-references/originals/${type}.mobile.jpg`), "base64"),
    contract: JSON.parse(readFileSync(join(root, "config/block-reference-contracts.json"), "utf8")).references[type],
  })
  const saved = kept("spring-banner")
  expect(saved.original).toBe(image.source.toString("base64"))
  // The Snapshot tab of today, with the same file. This process does not know the type of the first block, so its row goes.
  rmSync(join(root, "config/block-reference-contracts.json"))
  const form = new FormData()
  form.set("snapshot", new File([image.source], "photo.jpg", { type: image.mediaType }))
  form.set("cssWidth", String(image.cssWidth))
  form.set("variant", image.variant)
  const today = await aiBlockWithoutPaste("", banner({ label: "Todays banner" }))
  if (!today.ok) throw new Error(today.reason)
  await persistGeneratedBlock(JSON.stringify(today.spec), form, today.body)
  expect(saved).toEqual(kept("todays-banner"))
}, 20_000)

test("a block from a description keeps the link in the sentence of an announcement, without an address, held and after Create", async () => {
  const note = doc({ type: "text", text: "Spring sale: 20% off annual plans until 31 March. " },
    { type: "text", text: "Shop the sale", marks: [{ type: "link", attrs: { href: "" } }] })
  const result = await holdWithoutPaste("", {
    label: "Announcement", fields: { note: { kind: "richText", config: { profile: "inline" } } }, sample: { note },
    body: `<section className="bg-primary px-4 py-2.5 text-primary-foreground"><RichText ${bound("primary.note", "text-center text-sm")} /></section>`,
  })
  if (!result.ok) throw new Error(result.reason)
  expect((await heldBlock(result.nonce))!.spec.preview?.primary).toEqual({ note })
  await createHeldBlockAction(result.nonce)
  const entry = (await readManifest(root)).find(({ type }) => type === "announcement")!
  expect(json((await loadCurrentBlockDefinition(root, entry)).preview)).toEqual({ primary: { note } })
}, 20_000)

test("a block from a description: classes on the words of a link stand on a span around them, so the words stay a text of the editor", async () => {
  const label = words("primary.link1Label"), at = "primary.offers[${index0}].link1Label"
  const body = banner().body.replace(label, words("primary.link1Label", "span", "font-semibold")).replace(words(at), words(at, "span", "underline mt-2"))
  const held = (await heldBlock(await holdBanner({ body })))!
  expect(held.body).toContain(`<span className="sr-only"><span className="font-semibold">${label}</span></span>`)
  expect(held.body).toContain(`<span className="underline mt-2">${words(at)}</span>`)
}, 20_000)

test.each<[string, Partial<AiAnswer>, string[]]>([
  ["an icon link without a name", { sample: { ...banner().sample, link1Label: "" } }, ["preview.primary.link1 needs content"]],
  ["a condition in the code", { body: banner().body.replace(/<Text [^>]*\/>/, "{primary.heading && ($&)}") }, ["form: "]],
  ["a name that is taken", { label: "Taken name" }, ["Block \"taken-name\" is already registered."]],
  ["no name at all", { label: " " }, ["label must be a non-empty string"]],
  ["a CSS variable that nobody defines", { body: banner().body.replace("bg-muted", "text-(--hero-accent)") }, ["text-(--hero-accent) uses --hero-accent"]],
  ["three faults at once", { body: banner().body.replace("bg-muted", "text-(--hero-accent)").replace("</section>", "{alert(1)}</section>"), sample: { ...banner().sample, heading: "", link1Label: "" } },
    ["--hero-accent", "form: ", "preview.primary.heading needs content", "preview.primary.link1 needs content"]],
])("holds nothing of an answer with %s, and says why", async (_what, change, reasons) => {
  // A block of the test's own: its name is taken in every site.
  const manifest = join(root, "lib/blocks/blocks.manifest.json")
  const taken = { type: "taken-name", label: "Taken name", description: "Test block.", icon: "Layers", group: "misc", origin: "user", admission: { exempt: [] } }
  writeFileSync(manifest, JSON.stringify([...await readManifest(root), taken]))
  const result = await holdWithoutPaste("", banner(change))
  if (result.ok) throw new Error("held")
  for (const reason of reasons) expect(result.details).toContainEqual(expect.stringContaining(reason))
  expect(result.reason).not.toContain("static section")
  expect(existsSync(heldFolder())).toBe(false)
})

test("refuses before the preview an image that Save refuses", async () => {
  const [width, height] = [2200, 2000]
  const noise = Buffer.alloc(width * height * 3)
  for (let i = 0, seed = 1; i < noise.length; i++) noise[i] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16
  // A photo under the limit whose PNG is over it.
  const source = await sharp(noise, { raw: { width, height, channels: 3 } }).jpeg({ quality: 70 }).toBuffer()
  expect(source.byteLength).toBeLessThan(10 * 1024 * 1024)
  expect(await holdWithoutPaste("", banner(), { ...await photo(), source })).toMatchObject({ ok: false, details: [expect.stringContaining("too large to store")] })
  expect(existsSync(heldFolder())).toBe(false)
}, 20_000)

test("without a paste too: two answers at once, each saved once, and none that was dropped or is too old", async () => {
  const [one, two, dropped, old] = [await holdBanner(), await holdBanner({ label: "Autumn" }), await holdBanner({ label: "Winter" }), await holdBanner({ label: "Summer" })]
  await clearCodePreviewAction(dropped)
  expect(await createHeldBlockAction(dropped)).toEqual(gone)
  expect(await createHeldBlockAction(two)).toMatchObject({ type: "autumn" })
  expect(await createHeldBlockAction(one)).toMatchObject({ type: "spring-banner" })
  expect(await createHeldBlockAction(one)).toEqual(gone)
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3_600_001 })
  expect(await createHeldBlockAction(old)).toEqual(gone)
  expect((await readManifest(root)).map(({ type }) => type).filter(type => ["spring-banner", "autumn", "winter", "summer"].includes(type))).toEqual(["autumn", "spring-banner"])
}, 20_000)

test.each<[string, (header: { styleSource: string; spec: { preview: { primary: Record<string, unknown> } } }, body: string) => string | void]>([
  ["code", (_header, body) => body.replace("</section>", "{process.exit(1)}</section>")],
  ["a part that leaves the block", (_header, body) => body.replace("bottom-4", "fixed bottom-4")],
  ["a root that no longer holds the block", (_header, body) => body.replace(" contain-paint", "")],
  ["a class that the tidy step changes", (_header, body) => body.replace("min-h-40", "min-h-[10rem]")],
  ["a CSS variable that nobody defines", (_header, body) => body.replace("bg-muted", "bg-(--hero-accent)")],
  ["CSS", header => { header.styleSource = "body { display: none }" }],
  ["a link without a name", header => { header.spec.preview.primary.link1Label = "" }],
])("a file without a paste that was written by hand, with its right id, is not used when it has %s", async (_what, change) => {
  const [header, ...lines] = readFileSync(heldFile(await holdBanner()), "utf8").split("\n")
  const write = (change: (held: never, body: string) => string | void) => {
    const held = JSON.parse(Buffer.from(header!.slice(3), "base64url").toString()), body = lines.join("\n")
    const next = change(held as never, body) ?? body
    const source = `// ${Buffer.from(JSON.stringify(held)).toString("base64url")}\n${next}`
    const id = createHash("sha256").update(source).digest("hex")
    writeFileSync(heldFile(id), source)
    return id
  }
  expect(await heldBlock(write(held => { Object.assign(held, { unique: "another" }) }))).toBeDefined()
  const id = write(change as never)
  await expect(draw(id)).rejects.toThrow(/404/)
  expect(await createHeldBlockAction(id)).toEqual(gone)
})

// Owner, 2026-12-27: a block has one name for all languages. A recorded proposal gave two.
test("a proposal with two names saves the one name in both languages, and each description stays", async () => {
  const labels = { en: { label: "Weekly shop times", description: "Times of a shop" }, fr: { label: "Horaires du magasin", description: "Les horaires" } }
  expect(await persistGeneratedBlock(JSON.stringify({
    type: "shop-times", label: "Opening hours", description: "Times of a shop", icon: "Layers", group: "misc", labels,
    primary: { kind: "group", fields: { title: { kind: "text" } } }, preview: { primary: { title: "Open every day" } },
  }))).toMatchObject({ type: "shop-times", label: "Opening hours" })
  const entry = (await readManifest(root)).find(({ type }) => type === "shop-times")!
  expect(entry.label).toBe("Opening hours")
  expect((await loadCurrentBlockDefinition(root, entry)).labels).toEqual({
    en: { ...labels.en, label: "Opening hours" }, fr: { ...labels.fr, label: "Opening hours" },
  })
}, 20_000)

test("the drawing of a Snapshot is saved without a frame of AI, which would cut a logo; the size of the file to load stays", async () => {
  await persistGeneratedBlock(JSON.stringify({
    type: "our-logo", label: "Our logo", description: "A logo", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { logo: { kind: "image" }, name: { kind: "text" } } }, preview: { primary: { logo: { url: "https://example.com/logo.png", alt: "Logo" }, name: "Our bread" } },
  }), undefined, `<section className="p-4"><KitImage frame="cover" ${bound("primary.logo", "h-20 object-contain")} sizes="100vw" />${words("primary.name", "p", "text-sm")}</section>`)
  const { renderer } = written("our-logo")
  expect(renderer).toMatch(/<KitImage [^>]*object-contain[^>]* sizes="100vw"/)
  expect(renderer).not.toContain("frame=")
}, 20_000)

test("the drawing of a Snapshot is saved with the heading font of the site on each title; a design with its own styles keeps its font", async () => {
  const role = (role: "blockTitle" | "itemTitle"): FieldSpec => ({ kind: "richText", config: { contract: "title", heading: { role } } })
  const spec = (label: string) => JSON.stringify({
    type: label.toLowerCase().replace(" ", "-"), label, description: label, icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { heading: role("blockTitle"), note: { kind: "text" }, trips: listOf({ name: role("itemTitle") }) } },
    preview: { primary: { heading: "Our trips", note: "All summer", trips: [{ name: "Seal bay" }] } },
  })
  const drawing = (main: string, row: string) => `<section className="bg-surface"><RichText ${bound("primary.heading")}${main} />${words("primary.note", "p", "text-body")}
<ul>{primary.trips?.map((item, index) => (<li key={index}><RichText ${bound("primary.trips[${index}].name")}${row} /></li>))}</ul></section>`
  const titles = (type: string) => written(type).renderer.match(/<RichText [^>]*?\/>/g)!.map(tag => /className=(?:"[^"]*"|\{`.*`\})/.exec(tag)?.[0])

  await persistGeneratedBlock(spec("Boat trips"), undefined, drawing(' className="font-serif text-display"', ""))
  expect(titles("boat-trips")).toEqual(['className="text-display font-public-heading"', 'className="font-public-heading"'])
  expect(written("boat-trips").renderer.match(/font-public-heading/g)).toHaveLength(2)

  // AI may write the classes as an expression.
  await persistGeneratedBlock(spec("Bay trips"), undefined, drawing(' className={"text-display"}', ' className={index ? "text-heading" : "text-title"}'))
  expect(titles("bay-trips")).toEqual(['className={`font-public-heading ${"text-display"}`}', 'className={`font-public-heading ${index ? "text-heading" : "text-title"}`}'])

  const own = drawing(' className="text-xl"', ' className="font-public-heading text-lg"')
  await persistGeneratedBlock(spec("Pasted trips"), undefined, own, { declarations: "", paste: "<h2>Our trips</h2>" })
  expect(titles("pasted-trips")).toEqual(['className="text-xl"', 'className="font-public-heading text-lg"'])
}, 20_000)
