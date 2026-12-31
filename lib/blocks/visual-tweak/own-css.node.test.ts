import { readFileSync } from "node:fs"
import { expect, test, vi } from "vitest"
import { bound, renderer, words } from "@/test-utils/link-blocks"
import { aiBlockFrom } from "../authoring/code/answer-block"
import { siteStyles } from "../authoring/code/site-styles"
import { backgroundPlaces } from "./background-picture"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"

vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn() }))

const file = "site/blocks/boat-trips/renderer.tsx"
/** The classes of the parts that the menu offers the picture on. */
const open = (source: string, css: string) => backgroundPlaces(source, file, { css }).flatMap((place, i) => {
  const shape = enumerateTweakLocations(source, file)[i]!.className
  return place === "can" && shape.kind === "literal" ? [shape.literal.value.split(" ")[0]] : []
})

/** A section with two cards, made by From code. */
const made = async () => {
  const card = (at: number, name: string, title: string, copy: string, of: (name: string, value: string) => string) =>
    `<div class="card-${at} rounded-xl p-6"><h3 class="font-bold">${of(`title${at}`, title)}</h3><p class="${name}">${of(`copy${at}`, copy)}</p></div>`
  const paste = `<section class="bg-white p-8"><div class="grid gap-4">${card(1, "text-sm", "Harbour", "Every day at ten", (_, value) => value)}${card(2, "text-xs", "Island", "On Sundays", (_, value) => value)}</div></section>`
  const part = (at: number, size: string) => `<div className="card-${at} rounded-xl p-6"><RichText ${bound(`primary.title${at}`, "font-bold")} />${words(`primary.copy${at}`, "p", size)}</div>`
  const title = { kind: "richText", config: { contract: "title", heading: { role: "itemTitle", level: 3 } } } as const
  const block = await aiBlockFrom(paste, "Boat trips", {
    fields: { title1: title, copy1: { kind: "text" }, title2: title, copy2: { kind: "text" } },
    sample: { title1: "Harbour", copy1: "Every day at ten", title2: "Island", copy2: "On Sundays" },
    body: `<section className="bg-white p-8"><div className="grid gap-4">${part(1, "text-sm")}${part(2, "text-xs")}</div></section>`,
  })
  if (!block.ok) throw new Error(block.reason)
  return block
}
const all = ["bg-white", "grid", "card-1", "card-2"]

test("a block of From code takes a picture on each of its parts, with the pasted look and with the look of the site", async () => {
  const block = await made()
  expect(block.styleSource).toContain(".prose")
  expect(open(renderer(block.spec, block.body).source, block.styleSource)).toEqual(all)
  const inSiteLook = siteStyles(block.body, block.spec.primary.fields, readFileSync("app/globals.css", "utf8")).body
  expect(open(renderer(block.spec, inSiteLook).source, block.styleSource)).toHaveLength(4)
}, 20_000)

test("CSS that the site owner adds closes the parts that it reaches, and no other", async () => {
  const block = await made(), { source } = renderer(block.spec, block.body), its = `[data-block="boat-trips"]`
  const rest = (css: string) => open(source, `${block.styleSource}${css}`)
  for (const [css, parts] of [
    [`${its} .card-1 { overflow: visible }`, ["bg-white", "grid", "card-2"]],
    [`@media (min-width: 48rem) { ${its} .card-1:hover { z-index: 2 } }`, ["bg-white", "grid", "card-2"]],
    [`.dark ${its} { --boat: #fff }`, all],
    // The picture of a card would get this size too.
    [`${its} .card-2 img { width: 4rem }`, ["bg-white", "grid", "card-1"]],
    [`${its} img { width: 4rem }`, []],
    // Save gives the part `relative` and `isolate`, and then these rules mean it, its picture or its words.
    [`${its} .relative > img { display: none }`, []],
    [`${its} .relative { overflow: visible }`, []],
    [`${its} .relative > .text-xs { color: red }`, ["bg-white", "grid", "card-1"]],
    [`${its} .card-1:not(.isolate) .text-sm { color: red }`, ["bg-white", "grid", "card-2"]],
    // A cropped photo stands in one or two tags of its own.
    [`${its} span > img { display: none }`, []],
    [`${its} .card-1 > span > span { overflow: visible }`, ["bg-white", "grid", "card-2"]],
    [`${its} .overflow-hidden > img { opacity: 0 }`, []],
    [`${its} h3 span { color: red }`, all],
    // Behind the grid the picture would be its first child. A card can be that child itself.
    [`${its} .grid > :first-child { margin: 0 }`, ["bg-white"]],
    [`${its} .grid > * + * { margin: 0 }`, ["bg-white"]],
    // Its place is counted from the block. With the picture it would be counted from the part.
    [`${its} .text-xs { position: absolute; right: 0 }`, ["card-1"]],
    // Forms that are not read.
    [`${its} { .card-1 { color: red } }`, []],
    [`${its} .card-1:has(img) { color: red }`, []],
    ["@import \"./more.css\";", []],
    [`${its} .card-1 { @apply absolute }`, []],
    [`${its} .card-1 {`, []],
  ] as const) expect([css, rest(css)]).toEqual([css, parts])
}, 20_000)
