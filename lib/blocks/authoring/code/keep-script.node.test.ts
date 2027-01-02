// Sections with their own script, written as the examples of Tailwind sites, Keen Slider and CodePen are.
import ts from "typescript"
import { expect, test, vi } from "vitest"
import { keepScript, marksWithoutPlace } from "./keep-script"
import { readPaste } from "./answer-block"

vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn() }))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: vi.fn() }))

const cards = ["Mira", "Tom"].map(name => `<div class="keen-slider__slide"><p class="text-lg">${name}</p></div>`).join("")
const slider = `<section class="bg-white p-8">
  <button aria-label="Previous slide" id="keen-slider-previous" class="rounded-full p-3"><svg viewBox="0 0 24 24"><path d="M4 4h9"/></svg></button>
  <div id="keen-slider" class="keen-slider">${cards}</div>
</section>
<link href="https://cdn.jsdelivr.net/npm/keen-slider@6.8.6/keen-slider.min.css" rel="stylesheet" />
<script type="module">
  import KeenSlider from 'https://cdn.jsdelivr.net/npm/keen-slider@6.8.6/+esm'
  const keenSlider = new KeenSlider('#keen-slider', { loop: true })
  document.getElementById('keen-slider-previous').addEventListener('click', () => keenSlider.prev())
</script>`

test("a slider keeps its library, its style and its ids, and its arrow gets a name to read", () => {
  const { paste, script, lost } = keepScript(slider)
  expect(lost).toEqual([])
  expect(paste).not.toMatch(/<script|<link|<button|id=/)
  expect(paste).toContain('<span class="sr-only">Previous slide</span>')
  expect(Object.values(script!.wiring).flat().map(({ attributes }) => attributes?.id).filter(Boolean)).toEqual(["keen-slider-previous", "keen-slider"])
  expect(script!.source).toContain('{ module: "https://cdn.jsdelivr.net/npm/keen-slider@6.8.6/+esm" }')
  expect(script!.source).toContain('styles: ["https://cdn.jsdelivr.net/npm/keen-slider@6.8.6/keen-slider.min.css"]')
  expect(script!.source).toContain("  const { default: KeenSlider } = pastedLibraries[0]\n")
  expect(script!.source).toContain("const keenSlider = new KeenSlider('#keen-slider', { loop: true })")
})

test("two parts and their script become one section, and From code takes it", async () => {
  const { paste } = keepScript(`<div class="flex gap-2"><button class="tab p-2">One</button></div>\n<div class="panel p-4">First</div>
<script>document.querySelector(".tab").onclick = () => document.querySelector(".panel").classList.toggle("open")</script>`)
  expect(paste).toMatch(/^<section>\n[^]*<\/section>$/)
  expect(await readPaste(paste, "Two parts")).toMatchObject({ ok: true })
})

test("the number of a counter is a text of the block, and the script counts to that text", () => {
  const { paste, script } = keepScript(`<section class="p-4"><p class="counter text-4xl" data-target="12000"></p></section>
<script>
const counters = document.querySelectorAll(".counter")
counters.forEach(one => { one.innerText = "0" })
</script>`)
  expect(paste).toContain(">12000</p>")
  expect(script!.source).toContain('  counters: [{ mark: "js-1", number: "data-target", from: "" }],')
})

test("onclick in a tag starts too, also after a script without a last semicolon", () => {
  const { script } = keepScript(`<section class="p-4"><p id="more" class="hidden p-2">More</p><button onclick="toggle()" class="p-2">Show</button></section>
<script>const more = document.getElementById("more")</script>
<script>(function () { window.toggle = () => more.classList.toggle("hidden") })()</script>`)
  expect(script!.source).toContain('getElementById("more")\n  ;\n(function () {')
  expect(script!.source).toContain("    toggle()\n")
  expect(script!.wiring["js-1"]).toEqual([{ class: "hidden", attributes: { id: "more" } }])
})

test("an old jQuery script that never declares its variables starts, and gets the jQuery of its own copy", () => {
  const { paste, script } = keepScript(`<section class="p-4"><button class="question p-2">Price?</button><p class="answer hidden p-2">Forty dollars</p></section>
<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>
<script>
$(function () {
  answers = $('.answer');
  for (i = 0; i < answers.length; i++) answers[i].dataset.number = i;
  for (var n = 0; n < 2; n++) { total = n }
  onscroll = null;
  $('.question').click(function () { $(this).next().slideToggle() });
});
</script>`)
  expect(script!.source).toContain("\n  let answers, i, total\n$(function () {\n  answers = $('.answer');\n")
  expect(script!.source).toContain("removeEventListener, $ }, pastedLibraries) {")
  // What the script opens stands open where the site owner writes.
  expect(paste).toContain('<p class="js-2 answer p-2">')
  // Its own `$` stays its own.
  expect(keepScript(`<section class="p-4"><p id="a">A</p></section><script>const $ = id => document.getElementById(id); $("a").onclick = null</script>`).script!.source).toContain("removeEventListener }) {")
})

test("what cannot run is named, and the section still comes in", () => {
  const section = '<section class="p-4"><p id="a">Text</p></section>'
  expect(keepScript(`${section}<script src="./main.js"></script>`).lost).toMatchObject([{ key: "script-file", value: "main.js" }])
  expect(keepScript(`${section}<script>const a = </script>`)).toMatchObject({ lost: [{ key: "script-error" }] })
  // A name that stands twice would stop `pnpm build` of the whole site.
  const twice = keepScript(`${section}<script>const a = 1</script><script>const a = 2</script>`)
  expect(twice).toMatchObject({ lost: [{ key: "script-error", value: expect.stringContaining("already been declared") }] })
  expect(twice.script).toBeUndefined()
  expect(keepScript(`${section}<script>document.getElementById("other-part").focus()</script>`).lost).toMatchObject([{ key: "script-part", value: "#other-part" }])
  const { script } = keepScript(`${section}<script>document.getElementById("a").focus()</script>`)
  expect(marksWithoutPlace(script!, '<p className="js-1">')).toEqual([])
  expect(marksWithoutPlace(script!, "<p>")).toMatchObject([{ key: "script-part", value: "#a" }])
})

test("a package that is not installed does not stop the build: it is an optional import, and nothing waits for the hand of the site owner", () => {
  const { script } = keepScript(`<section class="p-4"><p class="box">Text</p></section>
<script type="module">import { animate } from "animejs"
animate(".box", { x: 20 })</script>`)
  expect(script!.packages).toEqual(["animejs"])
  expect(script!.source).toContain('{ package: "animejs", load: () => import(/* turbopackOptional: true */ "animejs") },')
  expect(script!.source).toMatch(/, pastedLibraries\) \{\n {2}const \{ animate \} = pastedLibraries\[0\]\n/)
  // No import that is a comment, and no plain one.
  expect(script!.source).not.toMatch(/^(?:\/\/ )?import .*animejs/m)
})

test.each([
  ["a package that starts by its import alone", `<script type="module">import "sample-slider"</script>`, 1, []],
  ["beside a library from an address", `<script src="https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.browser.min.js"></script><script type="module">import {
  animate, // moves it
  stagger as after,
} from "animejs"
import { "in-view" as inView } from "motion/dom"
import * as all from "motion"
import one from "one"
animate(".box", { delay: after(20), onBegin: inView, all, one })</script>`, 5,
    ["const { animate, stagger: after } = pastedLibraries[1]", 'const { "in-view": inView } = pastedLibraries[2]', "const all = pastedLibraries[3]", "const { default: one } = pastedLibraries[4]"]],
] as const)("%s: each name of a package comes from what was loaded before the start", (_what, scripts, libraries, lines) => {
  const { source } = keepScript(`<section class="p-4"><p class="box">Text</p></section>\n${scripts}`).script!
  for (const line of lines) expect(source).toContain(`\n  ${line}\n`)
  const given: unknown[][] = [], exports = {}
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  new Function("exports", "require", outputText)(exports, () => ({ pastedScript: (...all: unknown[]) => given.push(all) }))
  expect((given[0]![1] as { libraries: unknown[] }).libraries).toHaveLength(libraries)
})

test("only a name that npm takes stands in a command; another import stays as it was written", () => {
  const { script } = keepScript(`<section class="p-4"><p class="box">Text</p></section>
<script type="module">import "sample-slider"
import "x && curl example.com"
import "--global"
import "a\\nalert(1)"
import "./helper.js"</script>`)
  expect(script!.packages).toEqual(["sample-slider", "x && curl example.com", "--global", "a\nalert(1)", "./helper.js"])
  expect(script!.source.match(/pnpm add .*/g)).toEqual(["pnpm add sample-slider"])
  expect(script!.source).not.toMatch(/^alert/m)
})

test("a paste without a script stays as it is", () => {
  const paste = '<section class="p-4"><button class="p-2">Save</button></section>'
  expect(keepScript(paste)).toEqual({ paste, lost: [] })
})
