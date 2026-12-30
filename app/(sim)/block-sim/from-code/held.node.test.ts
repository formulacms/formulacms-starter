// Release 0.5.5 step 8b: the answer of AI becomes a checked block that the server holds. The preview draws the
// held copy, and nothing is saved. Every section and every answer here is written by hand.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AiAnswer } from "@/lib/blocks/authoring/code/answer-block"
import { previewBlockSpecPersistence } from "@/lib/blocks/authoring/persist"
import type { BlockSpec } from "@/lib/blocks/authoring/scaffold"
import { frozenAnswer } from "@/lib/blocks/frozen-answers"
import { requireInstallationOwner } from "@/lib/owner-server"
import { blockPaths } from "@/lib/site/paths"
import { anchor, bound, listOf, none, pair, renderer, rows, words } from "@/test-utils/link-blocks"
import PreviewPage from "./[nonce]/page"
import { clearCodePreviewAction, previewAnswerAction } from "./actions"
import { heldAnswer } from "./held"

vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: vi.fn() }))
vi.mock("@/lib/blocks/frozen-answers", () => ({ frozenAnswer: vi.fn() }))
// Watch the one compilation step of the preview.
vi.mock("typescript", async importOriginal => {
  const actual = await importOriginal<{ default: typeof import("typescript") }>()
  return { ...actual, default: { ...actual.default, transpileModule: vi.fn(actual.default.transpileModule) } }
})
// Redirect only the folder of the held answers. Keep the real checks and site styles.
const root = mkdtempSync(join(tmpdir(), "held-"))
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return { ...paths, rootFile: (base: string, name: string) =>
    /^\.(formulacms\/local|nextcms)\/from-code\//.test(name) ? paths.rootFile(root, `held/${basename(name)}`) : paths.rootFile(base, name) }
})
const answers = new Map<string, AiAnswer>()
beforeEach(() => {
  vi.mocked(requireInstallationOwner).mockReset().mockResolvedValue({} as never)
  vi.mocked(frozenAnswer).mockReset().mockImplementation((_scenario, paste) => answers.get(paste))
  vi.mocked(ts.transpileModule).mockClear()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  rmSync(join(root, "held"), { recursive: true, force: true })
})
afterAll(() => rmSync(root, { recursive: true }))

const icon = (path: string) => `<KitIcon ${bound(path, "size-5")} place="pasted" />`
const svg = '<svg class="size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 4h9"/></svg>'
/** One section and its answer: an icon and a title. `[10rem]` is what the tidy step of Save rewrites. */
function team(title: string) {
  const paste = `<section class="bg-slate-50 min-h-[10rem]">${svg}<p class="text-slate-900">${title}</p></section>`
  answers.set(paste, {
    fields: { icon1: { kind: "icon" }, heading: { kind: "text" } }, sample: { icon1: "", heading: title },
    body: `<section className="bg-slate-50 min-h-[10rem]">${icon("primary.icon1")}${words("primary.heading", "p", "text-slate-900")}</section>`,
  })
  return paste
}
const preview = async (paste: string, name = "Team") => {
  const result = await previewAnswerAction("frozen-answer", paste, name, "as-pasted")
  if (!result) throw new Error("no recorded answer")
  return result
}
const hold = async (paste: string, name?: string) => {
  const result = await preview(paste, name)
  expect(result.reason && [result.reason, "details" in result && result.details]).toBeUndefined()
  expect("until" in result).toBe(true)
  return result.nonce!
}
const draw = async (nonce: string, theme = "light") => renderToStaticMarkup(await PreviewPage({
  params: Promise.resolve({ nonce }), searchParams: Promise.resolve({ theme }),
}))
const file = (nonce: string) => join(root, "held", `${nonce}.jsx`)

it("holds two answers at once and draws each from its own copy", async () => {
  const [one, two] = await Promise.all([hold(team("Our crew")), hold(team("Our crew"), "Team two")])
  const three = await hold(team("Our boats"))
  expect(new Set([one, two, three]).size).toBe(3)
  expect(await draw(one!)).toContain('data-block="team"')
  expect(await draw(two!)).toContain('data-block="team-two"')
  const html = await draw(three)
  expect(html).toContain("Our boats")
  expect(html).not.toContain("Our crew")
  // The classes of the held copy have their rules, and the empty icon field shows its placeholder.
  expect(html).toContain(".bg-slate-50")
  expect(html).toContain("data-icon-placeholder")
  expect(statSync(file(three)).mode & 0o777).toBe(0o600)
  // Another tab drops its own answer only.
  await clearCodePreviewAction(one!)
  await expect(draw(one!)).rejects.toThrow(/404/)
  expect(await draw(two!)).toContain("Our crew")
  expect(existsSync(blockPaths("team").descriptor)).toBe(false)
})

it("holds the text that Save writes, and the answer as AI gave it", async () => {
  const paste = team("Our crew")
  const held = heldAnswer(await hold(paste, "  Our team "))!
  expect(held).toMatchObject({ paste, name: "Our team", look: "as-pasted", spec: { type: "our-team", label: "Our team" } })
  expect(held.answer).toEqual(answers.get(paste))
  expect(held.body).not.toBe(held.answer.body)
  expect(held.body).toContain("min-h-40")
  // The checks and the text steps of Save, on the held copy: nothing is refused and nothing changes.
  expect(await previewBlockSpecPersistence(held.spec, { rendererBody: held.body }))
    .toMatchObject({ rendererBody: held.body, savedBody: held.body, canonicalized: [], conflicts: [] })
})

it("holds and draws the block of a React paste, which is judged again as its HTML", async () => {
  const answer = answers.get(team("Our crew"))!
  const react = `export default function Team() {\n  return <section className="bg-slate-50 min-h-[10rem]">${svg.replace('class=', "className=")}<p className="text-slate-900">Our crew</p></section>\n}\n`
  answers.set(react, answer)
  const id = await hold(react)
  expect(heldAnswer(id)!.paste).toMatch(/^<section class="bg-slate-50/)
  expect(await draw(id)).toContain("Our crew")
})

it("refuses a name that Create refuses, and holds nothing", async () => {
  const paste = team("Our crew")
  for (const [name, reason] of [["Hero", /hero/i], ["123 Team", /invalid/i], ["", /label/]] as const) {
    const result = await preview(paste, name)
    expect(result).toMatchObject({ creatable: false, nonce: null, reason: expect.stringMatching(reason) })
  }
  expect(existsSync(join(root, "held"))).toBe(false)
})

it.each<[string, (answer: AiAnswer) => AiAnswer]>([
  ["code", a => ({ ...a, body: a.body.replace("</section>", "{alert(1)}</section>") })],
  ["a field that the code does not draw", a => ({ ...a, fields: { ...a.fields, extra: { kind: "text" } }, sample: { ...a.sample, extra: "More" } })],
  // Save removes a guard of a field that every block has. The rules for AI code have no guard, so none is shown.
  ["a guard that Save would remove", a => ({ ...a, body: a.body.replace(/<Text [^>]*\/>/, "{primary.heading && ($&)}") })],
  ["no fields at all", () => ({}) as AiAnswer],
])("refuses an answer with %s", async (_what, change) => {
  const paste = team("Our crew")
  answers.set(paste, change(answers.get(paste)!))
  const result = await preview(paste)
  expect(result).toMatchObject({ creatable: false, nonce: null })
  expect(result.reason).toBeTruthy()
  expect(existsSync(join(root, "held"))).toBe(false)
})

it("draws an answer for one hour, and a new answer removes only the files that are older", async () => {
  const [old, alive] = [await hold(team("Our crew")), await hold(team("Our boats"))]
  const start = Date.now()
  utimesSync(file(old), new Date(start - 3_600_001), new Date(start - 3_600_001))
  const next = await hold(team("Our dogs"))
  expect(readdirSync(join(root, "held")).sort()).toEqual([alive, next].map(id => `${id}.jsx`).sort())
  expect(await draw(alive)).toContain("Our boats")
  vi.useFakeTimers({ toFake: ["Date"], now: start + 3_600_000 + 60_000 })
  await expect(draw(alive)).rejects.toThrow(/404/)
})

it.each<[string, (header: { spec: BlockSpec; styleSource: string; unique: string }, body: string) => string | void]>([
  ["body, with another class that is allowed", (_header, body) => body.replace("bg-slate-50", "bg-slate-100")],
  ["definition, with another name that is allowed", header => { header.spec.label = "Crew" }],
  ["body, with code", (_header, body) => body.replace("</section>", '{process.exit(1)}</section>')],
  ["CSS", header => { header.styleSource += "\nbody { display: none }" }],
  ["definition, no longer valid", header => { header.spec.primary.fields.heading = { kind: "script" } as never }],
  ["definition, without a field of the body", header => { delete header.spec.primary.fields.heading }],
  ["type", header => { header.spec.type = "../x" }],
  ["the part that makes it unique", header => { header.unique = "00000000-0000-0000-0000-000000000000" }],
])("does not draw a held answer that was changed on disk: %s", async (_what, change) => {
  const nonce = await hold(team("Our crew"))
  const source = readFileSync(file(nonce), "utf8"), end = source.indexOf("\n")
  const header = JSON.parse(Buffer.from(source.slice(3, end), "base64url").toString())
  const body = change(header, source.slice(end + 1)) ?? source.slice(end + 1)
  writeFileSync(file(nonce), `// ${Buffer.from(JSON.stringify(header)).toString("base64url")}\n${body}`)
  await expect(draw(nonce)).rejects.toThrow(/404/)
  expect(ts.transpileModule).not.toHaveBeenCalled()
})

it("uses no id of another form as a path", async () => {
  const nonce = await hold(team("Our crew"))
  writeFileSync(join(root, "x.jsx"), readFileSync(file(nonce)))
  for (const id of ["../x", `../held/${nonce}`, `${nonce}.jsx`, `${nonce}\n`]) {
    expect(heldAnswer(id)).toBeUndefined()
    await clearCodePreviewAction(id)
  }
  expect(lstatSync(join(root, "x.jsx")).isFile()).toBe(true)
  expect(heldAnswer(nonce)).toBeDefined()
})

// Until release 0.5.10 the address of a preview had a UUID, and its paste stood in one file of the project.
it("shows an old preview address, and a theme that does not exist, as not found", async () => {
  await expect(draw("4f8c2a1e-7b3d-4c59-9e60-1d2f3a4b5c6d")).rejects.toThrow(/404/)
  await expect(draw(await hold(team("Our crew")), "bogus")).rejects.toThrow(/404/)
  expect(ts.transpileModule).not.toHaveBeenCalled()
})

it.each(["file", "folder"])("follows no link in place of the %s of the held answers", async kind => {
  const nonce = await hold(team("Our crew")), folder = join(root, "held"), away = join(root, "away")
  if (kind === "folder") {
    renameSync(folder, away)
    symlinkSync(away, folder)
  } else {
    mkdirSync(away)
    renameSync(file(nonce), join(away, "x.jsx"))
    symlinkSync(join(away, "x.jsx"), file(nonce))
  }
  try {
    await expect(draw(nonce)).rejects.toThrow(/Linked authoring/)
    await expect(clearCodePreviewAction(nonce)).rejects.toThrow(/Linked authoring/)
    expect(readdirSync(away)).toHaveLength(1)
  } finally {
    rmSync(away, { recursive: true })
  }
})

it("holds a link that has no name in the paste, and takes its mark from no other place", async () => {
  const link = (name: string) => `<section class="p-4"><p>Follow us</p><a class="text-gray-700" href="#"${name}>${svg}</a></section>`
  const answer = (label: string): AiAnswer => ({
    fields: { intro: { kind: "text" }, icon1: { kind: "icon" }, ...pair(1) },
    sample: { intro: "Follow us", icon1: "", link1Label: label, link1: none },
    body: `<section className="p-4">${words("primary.intro", "p")}${anchor("primary", 1, "primary.", "text-gray-700",
      `${icon("primary.icon1")}<span className="sr-only">${words("primary.link1Label")}</span>`)}</section>`,
  })
  const marks = (nonce: string) => heldAnswer(nonce)!.spec.coverage!.flatMap(row => ("unnamed" in row && row.unnamed) || [])
  answers.set(link(""), answer(""))
  const unnamed = await hold(link(""))
  expect(marks(unnamed)).not.toEqual([])
  expect(await draw(unnamed)).toContain("Follow us")
  // With a name in the paste, an empty name in the answer is a fault.
  const named = link(' aria-label="Our page"')
  answers.set(named, answer(""))
  expect(await preview(named)).toMatchObject({ creatable: false })
  answers.set(named, answer("Our page"))
  expect(marks(await hold(named))).toEqual([])
})

it("holds, draws and saves parts that open and close, with one group in each copy of the block", async () => {
  const asked = [["When do you sail?", "Every day at nine."], ["May I bring a dog?", "Yes, on a lead."]]
  const paste = `<section class="py-8"><div class="space-y-4">${asked.map(([question, answer], i) => `<details class="group" name="asked"${i ? "" : " open"}>
    <summary class="flex p-4"><h2 class="text-lg">${question}</h2>${svg}</summary><p class="px-4 pt-4">${answer}</p><a class="underline" href="#">Ask us</a></details>`).join("")}</div></section>`
  const at = "primary.asked[${index0}]."
  const listed: AiAnswer = {
    fields: { asked: listOf({ question: { kind: "richText", config: { contract: "title", heading: { role: "itemTitle", level: 2 } } }, symbol: { kind: "icon" },
      answer: { kind: "richText", config: { profile: "basic" } }, ...pair(1) }) },
    sample: { asked: asked.map(([question, answer]) => ({ question, symbol: "", answer: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: answer }] }] }), link1: none, link1Label: "Ask us" })) },
    body: `<section className="py-8"><ul className="space-y-4">${rows(0, "primary", "asked", "", `<details className="group" open={index0 === 0} name={\`fc-g1-\${block.id}\`}><summary className="flex p-4">` +
      `<RichText ${bound(`${at}question`, "text-lg")} />${icon(`${at}symbol`)}</summary><RichText ${bound(`${at}answer`, "px-4 pt-4")} as="div" />${anchor("item0", 1, at, "underline")}</details>`).replace(' className=""', "")}</ul></section>`,
  }
  answers.set(paste, listed)
  const nonces = [await hold(paste), await hold(paste)]
  const parts = async (nonce: string) => (await draw(nonce)).match(/<details[^>]*>/g)!
  for (const nonce of nonces) expect(await parts(nonce)).toEqual([`<details class="group" open="" name="fc-g1-${nonce}">`, `<details class="group" name="fc-g1-${nonce}">`])
  // Save takes the held text as it is, and its renderer has the id of the block.
  const held = heldAnswer(nonces[0]!)!
  expect(await previewBlockSpecPersistence(held.spec, { rendererBody: held.body })).toMatchObject({ savedBody: held.body, conflicts: [] })
  const { validate, render } = renderer(held.spec, held.body)
  expect(validate()).toEqual([])
  expect(render(held.spec.preview!.primary as object).match(/<details[^>]*>/g)).toEqual(['<details class="group" open="" name="fc-g1-block">', '<details class="group" name="fc-g1-block">'])
})

it("holds, draws and saves one part outside a list, with a link in it", async () => {
  const paste = '<section class="p-4"><p>Three boats.</p><details><summary class="font-medium">Read more</summary><p class="mt-2">The first came in 1998.</p><a class="underline" href="#">All boats</a></details></section>'
  answers.set(paste, {
    fields: { intro: { kind: "text" }, more: { kind: "text" }, story: { kind: "text" }, ...pair(1) },
    sample: { intro: "Three boats.", more: "Read more", story: "The first came in 1998.", link1: none, link1Label: "All boats" },
    body: `<section className="p-4">${words("primary.intro", "p")}<details><summary className="font-medium">${words("primary.more")}</summary>` +
      `${words("primary.story", "p", "mt-2")}${anchor("primary", 1, "primary.", "underline")}</details></section>`,
  })
  const nonce = await hold(paste)
  expect((await draw(nonce)).match(/<details[^>]*>/g)).toEqual(["<details>"])
  const held = heldAnswer(nonce)!
  // The rule of a saved renderer: outside a list there is no index of a row.
  const saved = (open: string) => renderer(held.spec, held.body, source => source.replace("<details>", `<details open={${open}}>`)).validate()
  expect(saved("true")).toEqual([])
  expect(saved("index0 === 0")).toContainEqual(expect.stringMatching(/details.*open|open.*details/))
  expect(await previewBlockSpecPersistence(held.spec, { rendererBody: held.body })).toMatchObject({ savedBody: held.body, conflicts: [] })
})

it("leaves a paste without a recorded answer to AI", async () => {
  expect(await previewAnswerAction("frozen-answer", "<section><h2>Nothing frozen</h2></section>", "Team", "as-pasted")).toBeNull()
})

it("refuses a call of another form, and keeps another error of the owner check on the page", async () => {
  const call = previewAnswerAction as (...args: unknown[]) => Promise<unknown>
  const paste = team("Our crew"), nonce = await hold(paste)
  for (const args of [[paste, "html", "Team", "as-pasted"], [paste, "Team", "other"], [paste, null, "as-pasted"]])
    await expect(call("frozen-answer", ...args)).rejects.toThrow("Invalid block preview input")
  await expect(clearCodePreviewAction("")).rejects.toThrow("Invalid preview nonce")
  vi.mocked(requireInstallationOwner).mockRejectedValue(new Error("Convex is unreachable."))
  await expect(draw(nonce)).rejects.toThrow("Convex is unreachable.")
})

it("refuses production and another user on each action and on the page", async () => {
  const paste = team("Our crew"), nonce = await hold(paste)
  vi.mocked(requireInstallationOwner).mockRejectedValue(new Error("Owner access required"))
  await expect(preview(paste)).rejects.toThrow(/Owner/)
  await expect(clearCodePreviewAction(nonce)).rejects.toThrow(/Owner/)
  await expect(draw(nonce)).rejects.toThrow()
  vi.mocked(requireInstallationOwner).mockResolvedValue({} as never)
  vi.stubEnv("NODE_ENV", "production")
  await expect(preview(paste)).rejects.toThrow(/local development/)
  await expect(clearCodePreviewAction(nonce)).rejects.toThrow(/local development/)
  await expect(draw(nonce)).rejects.toThrow(/404/)
  expect(readdirSync(join(root, "held"))).toEqual([`${nonce}.jsx`])
  expect(ts.transpileModule).not.toHaveBeenCalled()
})
