// @vitest-environment jsdom
// A pasted section whose CSS hides its parts until its script shows them, where no script runs.
import { act, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { pastedScript } from "./pasted-script"
import { withScript } from "./with-script"

// jsdom has no layout: every box is the section, one that the CSS moves lies beside it, and `data-at` gives another place.
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const { transform, translate } = getComputedStyle(this)
    const at = Number(this.getAttribute("data-at") ?? 0) + ([transform, translate].some((shift) => shift && shift !== "none") ? 5000 : 0)
    return new DOMRect(at, 0, this.hasAttribute("data-at") ? 100 : 1000, 100)
  })
  Element.prototype.checkVisibility = function (): boolean {
    const { opacity, visibility } = getComputedStyle(this)
    return opacity !== "0" && visibility !== "hidden" && (this.parentElement?.checkVisibility() ?? true)
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.head.querySelectorAll("style[title]").forEach((style) => style.remove())
})

const css = `
  .word { opacity: 0; font-size: 48px } .note { visibility: hidden } .card { transform: translateX(400%) }
  .shade { opacity: 0 } .slide { position: absolute; opacity: 0 } .slide.active { opacity: 1 }
  .opacity-0 { opacity: 0 } .opacity-50 { opacity: .5 } .text-xl { font-size: 20px }`
const addStyle = (text: string) => document.head.append(Object.assign(document.createElement("style"), { title: "", textContent: text }))
const Reveal = pastedScript((page) => { void page })
const OnlyFonts = pastedScript(() => {}, { fonts: ["https://fonts.googleapis.com/css2?family=Lora"] })
function open(drawn: ReactNode, { withoutScripts = true, Script = Reveal } = {}) {
  addStyle(css)
  const view = render(<div data-block="reveal">{withScript(drawn, { withoutScripts }, Script, {})}</div>)
  // jsdom reads no rule in a layer.
  for (const style of document.head.querySelectorAll('style[data-href="stand-open"]')) addStyle(style.textContent.replace(/^@layer theme \{|\}$/g, ""))
  const look = (id: string) => {
    const { opacity, visibility, transform } = getComputedStyle(view.container.querySelector(`#${id}`)!)
    return [opacity || "1", visibility, transform || "none"].join(" ")
  }
  return { ...view, look }
}
const section = (
  <section>
    <p id="word" className="word">Scroll</p>
    <p id="tailwind" className="opacity-0">to</p>
    <p id="note" className="note">see <b id="inner">this</b></p>
    <p id="card" className="card">Content</p>
    <div id="shade" className="shade" />
  </section>
)

test("where the site owner writes, what the CSS hides until the script shows it stands open", () => {
  const { look } = open(section)
  expect(["word", "tailwind", "note", "inner", "card"].map(look)).toEqual(Array(5).fill("1 visible none"))
  // Nothing to correct in it, and it would darken the section.
  expect(look("shade")).toBe("0 visible none")
})

test("in Preview, on the public page and in a block that has only fonts, it stays as the CSS says", () => {
  const { look, unmount } = open(section, { withoutScripts: false })
  const asPasted = ["0 visible none", "0 visible none", "1 hidden none", "1 visible translateX(400%)"]
  expect(["word", "tailwind", "note", "card"].map(look)).toEqual(asPasted)
  unmount()
  expect(["word", "tailwind", "note", "card"].map(open(section, { Script: OnlyFonts }).look)).toEqual(asPasted)
})

test("an answer that a class closes until the script opens it stands open, a part that a width closes does not", () => {
  const classes = `.flex { display: flex } .hidden { display: none }
    .md\\:block { @media (min-width: 48rem) { display: block } }`
  addStyle(classes)
  const faq = (
    <section>
      <nav id="menu" className="hidden md:block">Prices</nav>
      <button>Do you ship?</button>
      <div id="answer" className="px-6 hidden"><p>Yes, every day.</p></div>
      <div id="row" className="flex hidden"><p>To Spain too.</p></div>
      <span id="sign" className="hidden"><svg /></span>
    </section>
  )
  const { container, unmount } = open(faq)
  const displays = (box: Element) => ["menu", "answer", "row", "sign"].map((id) => getComputedStyle(box.querySelector(`#${id}`)!).display)
  expect(displays(container)).toEqual(["none", expect.not.stringMatching("none"), "flex", "none"])
  unmount()
  addStyle(classes)
  expect(displays(open(faq, { withoutScripts: false }).container)).toEqual(["none", "none", "none", "none"])
})

test("an answer that a height of 0 closes stands open too", () => {
  addStyle(".shut { max-height: 0; overflow: hidden }")
  // jsdom has no height: the text is higher than its closed box.
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(80)
  const answer = <section><button>Section 1</button><div id="panel" className="shut"><p>Yes.</p></div></section>
  const { container, unmount } = open(answer)
  expect(getComputedStyle(container.querySelector("#panel")!)).toMatchObject({ maxHeight: "none", overflow: "visible" })
  unmount()
  expect(getComputedStyle(open(answer, { withoutScripts: false }).container.querySelector("#panel")!).maxHeight).toBe("0px")
})

test("a value that the site owner sets for such a part shows, also a new opacity", async () => {
  const { container, look } = open(section)
  const word = container.querySelector("#word")!
  await act(async () => { word.className = "word text-xl opacity-50" })
  expect(getComputedStyle(word).fontSize).toBe("20px")
  expect(look("word")).toBe("0.5 visible none")
})

test("the next slide does not cover the words of the one that shows, a caption beside them stands open", () => {
  const { look } = open(
    <section>
      <div className="slide active"><p data-at="100">First answer</p></div>
      <div id="next" className="slide"><p data-at="100">Second answer</p></div>
      <p id="caption" className="slide" data-at="600">Caption</p>
    </section>
  )
  expect([look("next"), look("caption")]).toEqual(["0 visible none", "1 visible none"])
})
