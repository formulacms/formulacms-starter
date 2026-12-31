// A section with tabs and its own script, as a site owner pastes it. The answer of AI is written by hand here: no AI is called.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import React, { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { afterEach, expect, test, vi } from "vitest"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import { blockPaths, blockScriptPaths, pastedCssPath } from "@/lib/site/paths"
import * as kit from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import * as primitives from "@/convex/lib/blocks/primitives"
import * as scripts from "@/lib/site/pasted-script"
import * as wiring from "@/lib/site/with-script"
import { anchor, external, listOf, none, pair, rows, savedEntry } from "@/test-utils/link-blocks"
import { aiBlockFrom } from "./code/answer-block"
import { keepCss } from "./code/keep-css"
import { buildableScript, fontFiles, keepScript } from "./code/keep-script"
import { duplicateBlock, duplicateRevision } from "./duplicate"
import { deleteBlockType, persistBlockSpec } from "./persist"

vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn() }))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: vi.fn() }))
const nodeRequire = createRequire(import.meta.url)
const { JSDOM } = nodeRequire("jsdom") as { JSDOM: new (html: string) => { window: { document: Document } } }
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
/** Draws the saved files of a block of a child place, as its page does: the renderer with its script and its wiring. */
function drawSaved(root: string, type: string, name: string, primary: object) {
  const folder = dirname(blockPaths(type, root).renderer)
  const modules: Record<string, unknown> = {
    react: React, "@/components/block-kit": kit, "@/components/blocks/render-helpers": { blockLinkAttrs },
    "@/convex/lib/blocks/primitives": primitives, "@/lib/site/pasted-script": scripts, "@/lib/site/with-script": wiring,
  }
  const load = (path: string): Record<string, unknown> => {
    const file = [path, `${path}.ts`, `${path}.tsx`, `${path}.js`].find(path => existsSync(join(root, path)))!
    if (file.endsWith(".json")) return { __esModule: true, default: JSON.parse(read(root, file)) }
    const { outputText } = ts.transpileModule(read(root, file), { fileName: file,
      compilerOptions: { allowJs: true, jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
    const exports = {}
    new Function("React", "exports", "require", outputText)(React, exports, (from: string) =>
      from.startsWith("./") ? load(join(folder, from)) : from === "@/convex/lib/blocks" ? load(join(folder, "descriptor")) : modules[from] ?? nodeRequire(from))
    return exports
  }
  const Block = load(blockPaths(type, root).renderer)[name] as ComponentType<{ block: object; ctx: object }>
  return renderToStaticMarkup(createElement(Block, { block: { type, id: "block", enabled: true, primary }, ctx: { locale: "en", defaultLocale: "en", pagePaths: {} } }))
}
/** `site`: with its own folder for its blocks, as a new site has. */
function place(kind: "mother" | "child") {
  const root = mkdtempSync(join(tmpdir(), "pasted-script-"))
  roots.push(root)
  for (const path of ["package.json", "tsconfig.json", "app/globals.css", "app/site.css", "app/site-styles.generated.css", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts",
    "convex/lib/richtext", "convex/cms/settings.ts", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx", "components/blocks/block-styles.css"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(path, join(root, path), { recursive: true })
  }
  mkdirSync(join(root, ".formulacms"))
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: kind }))
  if (kind === "child") {
    mkdirSync(join(root, "site"))
    writeFileSync(join(root, "site/blocks.manifest.json"), JSON.stringify({ $format: 1, blocks: [] }))
    writeFileSync(join(root, "site/content-types.manifest.json"), JSON.stringify({ $format: 1, contentTypes: [] }))
  }
  symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir")
  return root
}

const tab = "rounded-full px-4 py-1.5 text-sm font-medium text-gray-600 ring-1 ring-gray-300 aria-selected:bg-indigo-600 aria-selected:text-white"
const texts = [["Last 7 days", "1,284 visitors"], ["Last 30 days", "5,902 visitors"], ["This year", "61,430 visitors"]] as const
const pasted = `<section class="p-4">
  <div role="tablist" aria-label="Time range" class="flex gap-2">${texts.map(([label], i) =>
    `<button type="button" role="tab" id="tab-${i}" aria-controls="panel-${i}" aria-selected="${i === 0}" class="${tab}">${label}</button>`).join("")}</div>
  ${texts.map(([, copy], i) => `<div role="tabpanel" id="panel-${i}" aria-labelledby="tab-${i}"${i ? " hidden" : ""} class="mt-6 text-gray-700"><p>${copy}</p></div>`).join("")}
</section>
<script>
  const tabs = document.querySelectorAll('[role="tab"]')
  tabs.forEach(tab => tab.addEventListener("click", () => tabs.forEach(other => {
    other.setAttribute("aria-selected", String(other === tab))
    document.getElementById(other.getAttribute("aria-controls")).hidden = other !== tab
  })))
</script>`

const key = 'key={typeof item0 === "object" && item0 !== null && "itemId" in item0 ? String((item0 as { itemId: string }).itemId) : index0}'
const list = (name: string, open: string, row: string, inner: string) => `<ul${open}>{Array.isArray(primary.${name}) && primary.${name}.map((item0, index0) => (<li ${key} className="${row}">${inner}</li>))}</ul>`
const text = (name: string, field: string, as: string) => `<Text fields={fields} fieldPath={\`primary.${name}[\${index0}].${field}\`} ctx={ctx} as="${as}" />`
const answer = {
  fields: { tabs: { kind: "list", item: { kind: "group", fields: { label: { kind: "text" } } } }, panels: { kind: "list", item: { kind: "group", fields: { copy: { kind: "text" } } } } },
  sample: { tabs: texts.map(([label]) => ({ label })), panels: texts.map(([, copy]) => ({ copy })) },
  body: `<section className="p-4">${list("tabs", ' className="js-1 flex gap-2"', `js-2 ${tab} text-center`, text("tabs", "label", "span"))}${list("panels", "", "js-3 mt-6 text-gray-700", text("panels", "copy", "p"))}</section>`,
} as unknown as Parameters<typeof aiBlockFrom>[2]

async function create(root: string, change: { afterStage?: (stage: string) => void } = {}) {
  const kept = keepScript(pasted)
  expect(kept.lost).toEqual([])
  const block = await aiBlockFrom(kept.paste, "Visitor numbers", answer)
  if (!block.ok) throw new Error(JSON.stringify(block))
  const script = { source: kept.script!.source, wiring: kept.script!.wiring }
  const saved = persistBlockSpec(block.spec, { root, rendererBody: block.body, styleSource: block.styleSource, bodyRules: "ai", script, ...change })
  return { type: block.spec.type, script, saved }
}
async function catalogWith(type: string, root: string) {
  const real = await readBlockPresentationCatalog()
  return async () => ({ ...real, installedTypes: [...real.installedTypes, type as never], contractDigests: { ...real.contractDigests, [type]: "0".repeat(64) },
    entries: [...real.entries.map(entry => ({ ...entry, rendererSource: blockPaths(entry.type, root).renderer })), savedEntry(type, root)] })
}
const read = (root: string, path: string) => readFileSync(join(root, path), "utf8")

test.each(["mother", "child"] as const)("the script lives and goes with its block (%s)", { timeout: 120_000 }, async kind => {
  const root = place(kind)
  const { type, script, saved } = await create(root)
  await saved
  const files = blockScriptPaths(type, root), renderer = read(root, blockPaths(type, root).renderer)
  // The script is the one of the paste, line for line.
  expect(read(root, files.script)).toContain(pasted.slice(pasted.indexOf("<script>\n") + 9, pasted.indexOf("\n</script>")))
  expect(JSON.parse(read(root, files.wiring))).toEqual(script.wiring)
  expect(renderer).toContain("return withScript(ctx.previewKitBlock ? ctx.previewKitBlock(content) : content, ctx, BlockScript, wiring)")

  const catalog = await catalogWith(type, root)
  const revision = (await duplicateRevision(type, root))!
  // A line that the site owner changed in the script goes into the copy too.
  writeFileSync(join(root, files.script), `${script.source}// mine\n`)
  expect(await duplicateBlock(type, revision, "Second numbers", { root, catalog, unused: async () => true })).toMatchObject({ reason: expect.anything() })
  expect(await duplicateBlock(type, (await duplicateRevision(type, root))!, "Second numbers", { root, catalog, unused: async () => true })).toEqual({ type: "second-numbers" })
  const copy = blockScriptPaths("second-numbers", root)
  expect(read(root, copy.script)).toBe(`${script.source}// mine\n`)
  expect(read(root, copy.wiring)).toBe(read(root, files.wiring))
  expect(read(root, blockPaths("second-numbers", root).renderer)).toContain(kind === "child" ? 'from "./script"' : 'from "./second-numbers-script"')

  await deleteBlockType(type, root)
  expect([files.script, files.wiring, blockPaths(type, root).renderer].filter(path => existsSync(join(root, path)))).toEqual([])
  if (kind === "child") expect(existsSync(join(root, "site/blocks", type))).toBe(false)
  expect(existsSync(join(root, copy.script))).toBe(true)
})

test("cards with an id and a number for the script, each with a link: the block is made, and the ids stand above the links", { timeout: 120_000 }, async () => {
  const root = place("child"), walks = ["The lake", "The ridge"], look = "font-semibold text-indigo-600"
  const kept = keepScript(`<section class="p-4"><div class="flex gap-4 overflow-x-auto">${walks.map((name, i) =>
    `<div id="card-${i + 1}" data-index="${i}" class="rounded-lg p-6"><a href="/walks/${i}" class="${look}">${name}</a></div>`).join("")}</div></section>
<script>document.getElementById("card-2").scrollIntoView({ inline: "center" }); document.querySelectorAll("[data-index]")</script>`)
  const block = await aiBlockFrom(kept.paste, "Walk cards", { fields: { walks: listOf(pair(1)) }, sample: { walks: walks.map(name => ({ link1: none, link1Label: name })) },
    body: `<section className="p-4"><ul className="flex gap-4 overflow-x-auto">${rows(0, "primary", "walks", "js-1 rounded-lg p-6", anchor("item0", 1, "primary.walks[${index0}].", look))}</ul></section>` } as unknown as Parameters<typeof aiBlockFrom>[2])
  if (!block.ok) throw new Error(JSON.stringify(block))
  expect([kept.lost, block.faults]).toEqual([[], []])
  await persistBlockSpec(block.spec, { root, rendererBody: block.body, styleSource: block.styleSource, bodyRules: "ai", script: { source: kept.script!.source, wiring: kept.script!.wiring } })
  expect(read(root, blockPaths("walk-cards", root).renderer)).toMatch(/<li key=[^]*? className="js-1 [^"]*"><a /)
  const html = drawSaved(root, "walk-cards", "WalkCards", { walks: walks.map((name, i) => ({ itemId: `walk-${i}`, link1Label: name, link1: external(`https://example.com/${i}`) })) })
  // The id and the number stand on the row, and the link inside it keeps its address and its words.
  for (const [i, name] of walks.entries())
    expect(html).toMatch(new RegExp(`<li class="js-1 [^"]*" id="card-${i + 1}" data-index="${i}"><a [^>]*href="https://example.com/${i}"[^>]*><span[^>]*>${name}</span></a></li>`))
  expect(html.match(/ id="card-/g)).toHaveLength(2)
})

test("questions with a script: each heading holds its button, and nothing on the page is refused", { timeout: 120_000 }, async () => {
  const items = [["When do you open?", "We open at nine."], ["Can I bring a dog?", "Yes, on a lead."]] as const
  const look = "flex items-center justify-between w-full p-5 font-medium gap-3", arrow = "w-5 h-5 rotate-180 shrink-0"
  const kept = keepScript(`<div id="questions" data-questions="one" class="rounded-lg border overflow-hidden">${items.map(([question, answer], i) => `
  <h2 id="question-${i + 1}">
    <button type="button" class="${look}" data-opens="#answer-${i + 1}" aria-expanded="${!i}" aria-controls="answer-${i + 1}">
      <span>${question}</span>
      <svg data-arrow class="${arrow}" aria-hidden="true" width="24" height="24" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" d="m5 15 7-7 7 7"/></svg>
    </button>
  </h2>
  <div id="answer-${i + 1}" class="hidden border-t" aria-labelledby="question-${i + 1}"><div class="p-4"><p class="mb-2">${answer}</p></div></div>`).join("")}
</div>
<script type="module">
  import 'question-kit'
</script>`)
  // AI wrote the name of the plain box again when it still stood in the paste.
  expect(kept.paste).not.toContain("aria-labelledby")
  // The form that AI gave each time on the screen (2026-12-31).
  const sample = Object.fromEntries(items.flatMap(([question, answer], i) => [[`question${i + 1}`, question], [`icon${i + 1}`, ""], [`answer${i + 1}`, answer]]))
  const block = await aiBlockFrom(kept.paste, "Questions", {
    fields: Object.fromEntries(items.flatMap((_, i) => [[`question${i + 1}`, { kind: "richText", config: { contract: "title", heading: { role: "itemTitle", level: 2 } } }],
      [`icon${i + 1}`, { kind: "icon" }], [`answer${i + 1}`, { kind: "richText", config: { profile: "basic" } }]])),
    sample,
    body: `<section className="js-1 rounded-lg border overflow-hidden">${items.map((_, i) => `<div className="js-${3 * i + 2}"><span className="js-${3 * i + 3} ${look}"><RichText fields={fields} fieldPath="primary.question${i + 1}" ctx={ctx} /><KitIcon fields={fields} fieldPath="primary.icon${i + 1}" ctx={ctx} place="pasted" className="${arrow}" /></span></div>
      <div className="js-${3 * i + 4} hidden border-t"><div className="p-4"><RichText fields={fields} fieldPath="primary.answer${i + 1}" ctx={ctx} as="div" className="mb-2" /></div></div>`).join("")}</section>`,
  } as unknown as Parameters<typeof aiBlockFrom>[2])
  if (!block.ok) throw new Error(JSON.stringify(block))
  expect([kept.lost, block.faults]).toEqual([[], []])
  const root = place("child")
  await persistBlockSpec(block.spec, { root, rendererBody: block.body, styleSource: block.styleSource, bodyRules: "ai", script: { source: buildableScript(kept.script!, () => false).source, wiring: kept.script!.wiring } })
  const { document } = new JSDOM(drawSaved(root, "questions", "Questions", sample)).window
  for (const [i, [question]] of items.entries()) {
    expect(document.querySelector(`#question-${i + 1} > h2 > button[data-opens="#answer-${i + 1}"]`)!.textContent).toBe(question)
    expect(document.querySelectorAll(`#answer-${i + 1}`)).toHaveLength(1)
  }
  // Create refuses a heading in a button, and the name of a plain box.
  expect(document.querySelectorAll("button h2, div[aria-labelledby]")).toHaveLength(0)
})

test("a creation that fails leaves no script file", { timeout: 120_000 }, async () => {
  const root = place("child")
  const { type, saved } = await create(root, { afterStage: () => { throw new Error("no space left") } })
  await expect(saved).rejects.toThrow("no space left")
  expect(Object.values(blockScriptPaths(type, root)).filter(path => existsSync(join(root, path)))).toEqual([])
})

const styled = `<style>
@import url("https://fonts.googleapis.com/css2?family=Lora");
.card { font-family: Lora, serif; padding: 24px; animation: rise 1s; }
@keyframes rise { from { opacity: 0; } }
</style>
<section class="card"><p>Fresh bread</p></section>`
async function createStyled(root: string, change: { afterStage?: (stage: string) => void } = {}) {
  const { paste, css } = await keepCss(styled, "bread-card")
  const block = await aiBlockFrom(paste, "Bread card", { fields: { copy: { kind: "text" } }, sample: { copy: "Fresh bread" },
    body: `<section className="${/class="([^"]*)"/.exec(paste)![1]}"><Text fields={fields} fieldPath="primary.copy" ctx={ctx} as="p" /></section>` } as unknown as Parameters<typeof aiBlockFrom>[2], undefined, undefined, css)
  if (!block.ok) throw new Error(JSON.stringify(block))
  return { css: css!, saved: persistBlockSpec(block.spec, { root, rendererBody: block.body, styleSource: block.styleSource, bodyRules: "ai", pastedCss: css!.source, script: fontFiles(css!.fonts), ...change }) }
}

test.each(["mother", "child"] as const)("the CSS and the font of a pasted section live and go with their block (%s)", { timeout: 120_000 }, async kind => {
  const root = place(kind), type = "bread-card", path = pastedCssPath(type, root), copy = pastedCssPath("second-card", root)
  const index = () => read(root, "components/blocks/block-styles.css").split("\n").filter(line => line.includes("-card")).map(line => /[^/"]*(?:\/[^/"]*)?\.css.*/.exec(line)![0])
  const { css, saved } = await createStyled(root)
  expect((await saved).files).toContain(path)
  expect(read(root, path)).toBe(css.source)
  expect(read(root, blockScriptPaths(type, root).script)).toContain('fonts: ["https://fonts.googleapis.com/css2?family=Lora"]')
  const lines = (name: string) => kind === "child" ? [`${name}/pasted.css";`, `${name}/custom.css" layer(site-blocks);`] : [`./${name}.pasted.css";`, `./${name}.custom.css" layer(site-blocks);`]
  expect(index()).toEqual(lines(type))

  const before = (await duplicateRevision(type, root))!, checks = { root, catalog: await catalogWith(type, root), unused: async () => true }
  // The site owner changed a value in it by hand.
  writeFileSync(join(root, path), css.source.replace("24px", "32px"))
  expect(await duplicateBlock(type, before, "Second card", checks)).toMatchObject({ reason: expect.anything() })
  expect(await duplicateBlock(type, (await duplicateRevision(type, root))!, "Second card", checks)).toEqual({ type: "second-card" })
  expect(read(root, copy)).toContain("32px")
  // The two blocks share no rule and no movement.
  expect(read(root, copy)).not.toContain(type)
  expect(read(root, copy)).toContain("@keyframes second-card-rise")
  expect(index()).toEqual([...lines(type), ...lines("second-card")])

  await deleteBlockType(type, root)
  expect(existsSync(join(root, path))).toBe(false)
  if (kind === "child") expect(existsSync(join(root, "site/blocks", type))).toBe(false)
  expect(index()).toEqual(lines("second-card"))
})

test("a creation that fails leaves no pasted CSS", { timeout: 120_000 }, async () => {
  const root = place("child")
  let wasWritten = false
  const fail = (stage: string) => {
    if (stage !== "style") return
    wasWritten = existsSync(join(root, pastedCssPath("bread-card", root)))
    throw new Error("no space left")
  }
  await expect((await createStyled(root, { afterStage: fail })).saved).rejects.toThrow("no space left")
  expect(wasWritten).toBe(true)
  expect(existsSync(join(root, pastedCssPath("bread-card", root)))).toBe(false)
})

// The walk of 0.6.4: the copy named a photo that it did not have, and the whole site answered 500.
test("Duplicate takes the files that the CSS loads from the folder of the block, and leaves nothing when it fails", { timeout: 120_000 }, async () => {
  const root = place("child"), type = "bread-card", folder = join(root, "site/blocks"), photo = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x80])
  await (await createStyled(root)).saved
  mkdirSync(join(folder, type, "images"))
  for (const name of ["photo.jpg", "été.jpg", "(1).jpg", "chef's.jpg", "photo (1).jpg", "bread-card-rise.jpg", "images/paper.png", "notes.txt"]) writeFileSync(join(folder, type, name), photo)
  mkdirSync(join(folder, "other"))
  writeFileSync(join(folder, "other/wall.jpg"), photo)
  writeFileSync(join(folder, "other/shared.css"), "")
  const css = pastedCssPath(type, root), custom = blockPaths(type, root).style, scope = `[data-block="${type}"]`
  writeFileSync(join(root, css), String.raw`@import "../other/shared.css";
${read(root, css)}
${scope} a { background: url('chef\'s.jpg'), url(photo\ \(1\).jpg); }
${scope} .card { animation: "bread-card-rise" 1s; background: linear-gradient(red, blue), url("./photo.jpg"), url("./bread-card-rise.jpg"); }
${scope} h2 { background: url("été.jpg"), url("(1).jpg"), url(#shape); }
${scope} p { background: url("../other/wall.jpg"), url(https://example.com/a.jpg), url(/logo.svg), url("data:image/svg+xml,%3Csvg/%3E"); }
/* url(old.jpg) */`)
  writeFileSync(join(root, custom), `${scope} { background-image: url(images/paper.png?v=2); }`)
  const checks = { root, catalog: await catalogWith(type, root), unused: async () => true }
  const copy = async (name: string, change = {}) => duplicateBlock(type, (await duplicateRevision(type, root))!, name, { ...checks, ...change })

  let wasWritten = false
  expect(await copy("Second card", { afterStage: (stage: string) => {
    wasWritten ||= existsSync(join(folder, "second-card/images/paper.png"))
    if (stage === "cleanup") throw new Error("no space left")
  } })).toHaveProperty("reason")
  expect([wasWritten, existsSync(join(folder, "second-card"))]).toEqual([true, false])

  expect(await copy("Second card")).toEqual({ type: "second-card" })
  for (const name of ["photo.jpg", "été.jpg", "(1).jpg", "chef's.jpg", "photo (1).jpg", "bread-card-rise.jpg", "images/paper.png"]) expect(readFileSync(join(folder, "second-card", name))).toEqual(photo)
  expect(["notes.txt", "wall.jpg", "old.jpg"].filter(name => existsSync(join(folder, "second-card", name)))).toEqual([])
  expect(read(root, pastedCssPath("second-card", root))).toContain('url("./photo.jpg")')
  expect(read(root, pastedCssPath("second-card", root))).toContain('@import "../other/shared.css"')
  // The animation gets a name of its own, also in quotes. A file with the same name keeps its name.
  expect(read(root, pastedCssPath("second-card", root))).toContain('animation: "second-card-rise" 1s')
  expect(read(root, pastedCssPath("second-card", root))).toContain('url("./bread-card-rise.jpg")')
  expect(read(root, pastedCssPath("second-card", root))).toMatch(/animation: second-card-rise 1s[^]*@keyframes second-card-rise/)

  // Delete leaves a file that the site owner added, so its name is not free for a copy.
  await deleteBlockType("second-card", root)
  writeFileSync(join(folder, "second-card/photo.jpg"), "mine")
  expect(await copy("Second card")).toEqual({ reason: "taken" })
  expect(readFileSync(join(folder, "second-card/photo.jpg"), "utf8")).toBe("mine")
  // A style file of the folder has rules for the first block.
  const written = read(root, css)
  writeFileSync(join(folder, type, "own.css"), "")
  writeFileSync(join(root, css), `@import "./own.css";\n${written}`)
  expect(await copy("Third card")).toEqual({ reason: "source" })
  writeFileSync(join(root, css), written)
  rmSync(join(folder, type, "photo.jpg"))
  expect(await copy("Third card")).toEqual({ reason: "source" })
  expect(existsSync(join(folder, "third-card"))).toBe(false)
})
