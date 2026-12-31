import { afterEach, expect, test } from "vitest"
import { hasPastedStates } from "./pasted-states"

/** jsdom does not read `@layer`: the canvas has the rules as a browser gives them. */
function canvas(html: string, css: string) {
  document.body.innerHTML = `<div data-block="bread"><section class="tag-body">${html}</section></div>`
  const style = document.body.appendChild(document.createElement("style"))
  style.textContent = css
  const { cssRules } = style.sheet!
  Object.defineProperty(document, "styleSheets", { configurable: true, value: [
    { get cssRules() { throw new DOMException("Another host") } }, { cssRules: [{ name: "site-pasted", cssRules: [{ name: "own", cssRules }] }] }] })
  return (selector: string, use: "color" | "background-color" | "border-color") => hasPastedStates(document.querySelector(selector)!, use)
}
afterEach(() => { Reflect.deleteProperty(document, "styleSheets") })

test("says so for a hover, a class of the script, a chosen tab and one row, and only at the colour that changes", () => {
  const has = canvas(`<a class="btn">Shop</a><p class="plain">Text</p><i class="tab" aria-selected="true">Days</i><ul><li class="card">1</li><li class="card">2</li></ul>`, `
    .btn { color: white; background: brown; } .btn:hover { background: black; } .btn:hover, .plain { color: gold; }
    .tab[aria-selected="true"] { border-color: red; } .card.active { background-color: green; } .card:nth-child(2) { color: blue; }`)
  expect([has(".btn", "background-color"), has(".btn", "color"), has(".btn", "border-color")]).toEqual([true, true, false])
  expect([has(".plain", "color"), has(".plain", "background-color")]).toEqual([false, false])
  expect([has(".tab", "border-color"), has(".tab", "color")]).toEqual([true, false])
  expect([has(".card", "background-color"), has(".card", "color"), has(".card", "border-color")]).toEqual([true, true, false])
})

test("a dark rule, a rule for another tag and a block with Tailwind classes give no sentence", () => {
  const has = canvas(`<h2 class="tag-h2">Bread</h2><p class="tag-p">Text</p>`, `.tag-h2:is(.dark *) { color: white; } .tag-p:hover { color: red; }`)
  expect(has(".tag-h2", "color")).toBe(false)
  document.querySelector("section")!.className = "p-4"
  expect(has(".tag-p", "color")).toBe(false)
})
