// A space that the visitor sees gets no message, one that nobody sees gets it: judged in a real browser.
import { build } from "vite"
import { chromium, type Browser, type Page } from "playwright"
import { afterAll, beforeAll, expect, test } from "vitest"
import type * as VisibleChange from "./visible-change"

let browser: Browser
let page: Page
beforeAll(async () => {
  const root = process.cwd()
  const built = await build({ root, configFile: false, logLevel: "error", publicDir: false, resolve: { alias: { "@": root } },
    build: { write: false, minify: false, lib: { entry: `${root}/app/(sim)/block-sim/[type]/visible-change.ts`, name: "change", formats: ["iife"] } } })
  const [{ output }] = [built].flat() as { output: { code?: string }[] }[]
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.setContent(`<!doctype html><style>
    * { box-sizing: border-box; margin: 0; font: 16px/24px sans-serif } main { width: 600px; padding: 20px }
    [class~="lg:[&&&]:pl-1"] { padding-left: 4px } [class~="lg:[&&&]:pr-1"] { padding-right: 4px }
    .full { width: 100% } .line { height: 40px; border: 1px solid #999; padding: 4px 12px }
    button { width: 200px; height: 40px; border: 1px solid #999; padding: 0 12px; text-align: center } button span { display: none }
    [class~="lg:[&&&]:pl-8"] { padding-left: 32px } [class~="lg:[&&&]:pr-8"] { padding-right: 32px } [class~="lg:[&&&]:pb-8"] { padding-bottom: 32px } [class~="lg:[&&&]:pt-8"] { padding-top: 32px }
  </style><main></main>`)
  await page.addScriptTag({ content: output[0].code! })
}, 60_000)
afterAll(() => browser?.close())

const long = "word ".repeat(60)
test.each([
  ["an input with a placeholder, left", `<input class="full line @" placeholder="Your name">`, ["pl"], "seen"],
  ["an input with a value, left", `<input class="full line @" value="Ada">`, ["pl"], "seen"],
  ["an input with a short value, right", `<input class="full line @" value="Ada">`, ["pr"], "unseen"],
  ["an input with a long value, right", `<input class="full line @" value="${long}">`, ["pr"], "seen"],
  ["an input without words", `<input class="full line @">`, ["pl"], "unseen"],
  ["a textarea, left", `<textarea class="full @" style="height:90px" placeholder="Your message"></textarea>`, ["pl"], "seen"],
  ["a select, left", `<select class="full line @"><option>Paris</option></select>`, ["pl"], "seen"],
  ["a date, right", `<input type="date" class="full line @">`, ["pr"], "seen"],
  ["a full-width heading, left", `<h2 class="full @">Our prices</h2>`, ["pl"], "seen"],
  ["a full-width heading, right", `<h2 class="full @">Our prices</h2>`, ["pr"], "unseen"],
  ["a full-width paragraph of two lines, right", `<p class="full @">${long}</p>`, ["pr"], "seen"],
  ["a block with words and an element, left", `<div class="full @">Hello <b>you</b></div>`, ["pl"], "seen"],
  ["a picture of a fixed size, left", `<img class="@" style="width:200px;height:100px" alt="">`, ["pl"], "seen"],
  ["a button with centred words, left", `<button class="@">Send</button>`, ["pl"], "seen"],
  ["a button with centred words, left and right at once", `<button class="@">Send</button>`, ["pl", "pr"], "unseen"],
  ["a fixed height with words at its top, below", `<p style="height:80px" class="@">Hello</p>`, ["pb"], "unseen"],
  ["an empty part of a fixed size", `<div style="width:80px;height:80px" class="@"></div>`, ["pt"], "unseen"],
  ["a button whose words stood uneven before, linked sides", `<button class="@">Send</button>`, ["pl", "pr"], "seen", ["lg:[&&&]:pl-8", null]],
  ["a button whose class of before has no CSS any more, linked sides", `<button class="@">Send</button>`, ["pl", "pr"], "seen", ["lg:[&&&]:pl-10", null]],
  ["a button with the same space on both sides before, linked sides", `<button class="@">Send</button>`, ["pl", "pr"], "unseen", ["lg:[&&&]:pl-8", "lg:[&&&]:pr-8"]],
])("%s: %s", async (_name, html, sides, expected, before?: unknown) => {
  // A row without a fifth value gets the test itself there.
  const was = Array.isArray(before) ? before as (string | null)[] : undefined
  const size = was ? "1" : "8"
  const tokens = sides.map((side) => `lg:[&&&]:${side}-${size}`)
  const verdicts = await page.evaluate(({ html, tokens, sides, size, was }) => {
    document.querySelector("main")!.innerHTML = html.replace("@", tokens.join(" "))
    const part = document.querySelector("main")!.firstElementChild!
    part.setAttribute("data-tweak-loc", "here")
    const { judge } = (window as unknown as { change: typeof VisibleChange }).change
    const target = { loc: "here", sourcePath: "0", tag: part.localName, sourceHash: "", sourceClassTokens: tokens, editable: true, templateWide: false, label: "", path: "0" }
    const changes = sides.map((side, index) => ({ id: side, was: was?.[index], step: 1, stablePath: "0", tag: part.localName, axis: side as "pl", scope: "desktop" as const, suffix: size }))
    return changes.map((change) => judge(document, change, [target], [], changes))
  }, { html, tokens, sides, size, was })
  expect(verdicts).toEqual(sides.map(() => expected))
})
