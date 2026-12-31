// Sections with their own script, written as the examples of Tailwind sites, Keen Slider and CodePen are.
import ts from "typescript"
import { expect, test, vi } from "vitest"
import { buildableScript, keepScript, marksWithoutPlace } from "./keep-script"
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

test("a package that is not installed does not stop the build: its import waits, with the command", () => {
  const { script } = keepScript(`<section class="p-4"><p class="box">Text</p></section>
<script type="module">import { animate } from "animejs"
animate(".box", { x: 20 })</script>`)
  expect(script!.packages).toEqual(["animejs"])
  expect(buildableScript(script!, () => true)).toEqual({ source: script!.source, missing: [] })
  const { source, missing } = buildableScript(script!, () => false)
  expect(missing).toEqual(["animejs"])
  expect(source).toContain('Run "pnpm add animejs"')
  expect(source).toContain('\n// import { animate } from "animejs"\n')
})

test("an import over several lines waits too, on one line, and comes back without its slashes", () => {
  const { script } = keepScript(`<section class="p-4"><p class="box">Text</p></section>
<script type="module">import {
  animate, // moves it
  stagger as after,
} from "animejs"
import { "in-view" as inView } from "motion/dom"
animate(".box", { delay: after(20), onBegin: inView })</script>`)
  const { source, missing } = buildableScript(script!, () => false)
  expect(missing).toEqual(["animejs", "motion"])
  const waiting = source.split("\n").filter(line => line.startsWith("// import"))
  expect(waiting).toEqual(['// import { animate, stagger as after, } from "animejs"', '// import { "in-view" as inView } from "motion/dom"'])
  const { statements } = ts.createSourceFile("script.js", source, ts.ScriptTarget.Latest)
  expect(statements.filter(ts.isImportDeclaration)).toHaveLength(1)
  // What the comment above each line says.
  expect(source.replace(/^\/\/ Not installed.*\n\/\/ /gm, "")).toBe(script!.source)
})

test("a paste without a script stays as it is", () => {
  const paste = '<section class="p-4"><button class="p-2">Save</button></section>'
  expect(keepScript(paste)).toEqual({ paste, lost: [] })
})
