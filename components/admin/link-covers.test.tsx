// @vitest-environment jsdom
import { act, render } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { LinkCovers } from "./link-covers"

// jsdom has no layout: `data-size` gives a box its width and height.
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const size = Number(this.getAttribute("data-size") ?? 100)
    return new DOMRect(0, 0, size, size)
  })
})
const visible = vi.fn((el: Element) => !el.closest("[data-unseen]"))
beforeEach(() => {
  Element.prototype.checkVisibility = function () { return visible(this) }
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
    return this.parentElement!.closest("[data-card]")
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const Link = (props: ComponentProps<"a">) => <a href="#guide" {...props}>{props.children}</a>
const over = { position: "absolute", inset: 0 } as const
const covers = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-link-cover]")].map((el) => el.id)

test("in both previews the pointer goes through what a link lays over its card, and through nothing else", () => {
  for (const root of [{ "data-public-simulator": "" }, { "data-preview-block-occurrence": "" }]) {
    const { container, unmount } = render(
      <div {...root}>
        <LinkCovers />
        <Link id="named" aria-label="Open" style={over} />
        <Link id="screen-reader" style={over}><span data-size="1">Read more</span></Link>
        <Link><span id="span" style={over} />Title</Link>
        <Link id="nested" style={over}><span id="inner" style={over} /></Link>
        <Link id="words" style={over}>Read more</Link>
        <Link id="words-inside" style={over}><span>Read more</span></Link>
        <Link id="picture" style={over}><svg /></Link>
        <Link id="colour" style={{ ...over, backgroundColor: "red" }} />
        <Link id="plain" />
        <button><i id="dot" /><i id="painted-dot" style={{ ...over, backgroundColor: "red" }} /></button>
        <div id="no-link" style={over} />
        <button id="editor-button" data-preview-chrome="" style={over} />
      </div>
    )
    expect(covers(container)).toEqual(["named", "screen-reader", "span", "nested", "inner"])
    unmount()
  }
})

test("in both previews the pointer goes through an input that is laid over its words and cannot be seen, and through no other", () => {
  const unseen = { ...over, opacity: 0 }
  for (const root of [{ "data-public-simulator": "" }, { "data-preview-block-occurrence": "" }]) {
    const { container, unmount } = render(
      <div {...root}>
        <LinkCovers />
        <label data-card=""><input type="checkbox" id="service" style={unseen} /><span data-sim-field="website">Website</span></label>
        <label data-card=""><input type="radio" id="size" style={unseen} />S</label>
        <label data-card=""><input type="checkbox" id="visible" style={over} />Website</label>
        <label data-card=""><input type="checkbox" id="in-flow" style={{ opacity: 0 }} />Website</label>
        <input id="editor-input" data-preview-chrome="" style={unseen} />
      </div>
    )
    expect(covers(container)).toEqual(["service", "size"])
    expect(container.querySelectorAll("[data-under-cover]")).toHaveLength(1)
    unmount()
  }
})

test("a visible text in the flow of a covered card takes the pointer that the card took from it, one laid over a picture does not", () => {
  const texts = (
    <div style={{ pointerEvents: "none" }}>
      <p data-preview-field="intro" />
      <p data-preview-field="caption" style={over} />
      <p data-preview-field="hidden" data-unseen="" />
    </div>
  )
  const { container } = render(
    <div data-preview-block-occurrence="">
      <LinkCovers />
      <article data-card="covered"><Link aria-label="Open" style={over} />{texts}</article>
      <article data-card="plain"><Link>Open</Link>{texts}</article>
    </div>
  )
  expect(
    [...container.querySelectorAll("[data-under-cover]")].map((el) => [
      el.closest("[data-card]")?.getAttribute("data-card"),
      el.getAttribute("data-preview-field"),
    ])
  ).toEqual([["covered", "intro"]])
})

test("a card that changes in the open editor is looked at again", async () => {
  const card = (color?: string) => (
    <div data-public-simulator="">
      <LinkCovers />
      <Link id="link" aria-label="Open" style={{ ...over, backgroundColor: color }} />
      {color && <Link id="added" aria-label="Open" style={over} />}
    </div>
  )
  const { container, rerender } = render(card())
  expect(covers(container)).toEqual(["link"])
  await act(async () => rerender(card("red")))
  expect(covers(container)).toEqual(["added"])
})

test("only a link or its title stretched over the card lets the pointer through its ::after, a larger touch area does not", () => {
  // jsdom gives no style of a pseudo element: `data-after` is its inset.
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, part) => {
    if (!part) return real(el)
    const side = part === "::after" ? el.getAttribute("data-after") : null
    const sides = { top: side, right: side, bottom: side, left: side }
    return { content: side ? '""' : "none", position: side ? "absolute" : "static", ...sides } as CSSStyleDeclaration
  })
  const { container } = render(
    <div data-public-simulator="">
      <LinkCovers />
      <Link id="stretched" data-after="0px">Open</Link>
      <Link><span id="stretched-title" data-after="0px">Title</span></Link>
      <Link id="touch-area" data-after="-8px">Menu</Link>
      <button id="own-touch-area" data-after="0px" style={{ position: "relative" }}>Save</button>
    </div>
  )
  // The elements whose ::after the rule takes the pointer from.
  const rule = container.querySelector("style")!.textContent!.match(/theme \{([^{]*)\{ pointer-events: none/)![1]
  const through = container.querySelectorAll(rule.replaceAll("::before", ":not(*)").replaceAll("::after", ""))
  expect([...through].map((el) => el.id)).toEqual(["stretched", "stretched-title"])
})
