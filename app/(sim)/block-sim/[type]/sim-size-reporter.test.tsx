import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { SimSizeReporter } from "./sim-size-reporter"

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.head.replaceChildren()
})

const addStyle = (css: string) => document.head.append(Object.assign(document.createElement("style"), { textContent: css }))
const heights = (container: HTMLElement) => [...container.querySelectorAll("section")].map((part) => Number.parseFloat(getComputedStyle(part).height))

test("a section with four parts of 100vh is four screens of the page editor high, however high the frame is", () => {
  addStyle(".part { box-sizing: border-box; height: 100vh; padding: 40px }")
  const { container } = render(<>{[1, 2, 3, 4].map((part) => <section key={part} className="part" />)}<SimSizeReporter /></>)
  expect(heights(container).reduce((all, one) => all + one)).toBe(3600)
})

test("the screen units of a paste and of the classes of Tailwind count from that height, and no other value changes", () => {
  addStyle(`@media all { .a { min-height: calc(100svh - 76px); margin-top: -12.5dvh; width: 100vw } }
    .b { height: 50lvh; background-image: url("hero-100vh.jpg") }`)
  const { container } = render(<><p className="a" /><p className="b" /><SimSizeReporter /></>)
  const [a, b] = [...container.querySelectorAll("p")].map((part) => getComputedStyle(part))
  expect([a!.minHeight, a!.marginTop, a!.width]).toEqual(["824px", "-112.5px", `${window.innerWidth}px`])
  expect([b!.height, b!.backgroundImage]).toEqual(["450px", 'url("hero-100vh.jpg")'])
})

test("the style file of a saved change counts from that height too", () => {
  const { container } = render(<><section className="part" /><SimSizeReporter /></>)
  addStyle(".part { height: 80vh }")
  act(() => { document.head.lastElementChild!.dispatchEvent(new Event("load")) })
  expect(heights(container)).toEqual([720])
})
