import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { PublicMenuItem } from "@/lib/menu/public-contract"
import { MainNav } from "@/lib/site/templates/header/main-menu"

// A visitor opens the panels of the main menu that a site owner filled in.

vi.mock("next/navigation", () => ({ usePathname: () => "/" }))

const link = { type: "internal", url: "/repair" } as const
const items: PublicMenuItem[] = ["Workshop", "The team"].map((label) => ({
  id: label,
  label,
  panel: {
    columns: 3,
    sections: [
      {
        id: `${label}-links`,
        kind: "linkGroup",
        links: [{ id: `${label}-link`, label: "Repair", target: link }],
      },
    ],
  },
}))

const item = (name = "The team") => screen.getByRole("button", { name })
const isOpen = () => item().getAttribute("aria-expanded") === "true"
const mouse = { pointerType: "mouse" }
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

function arrive(name?: string) {
  fireEvent.pointerEnter(item(name), mouse)
  fireEvent.pointerMove(item(name), mouse)
}
const click = (pointerType = "mouse") =>
  fireEvent.click(item(), { pointerType, detail: 1 })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test.each([60, 200, 250, 600])(
  "a click %i ms after the mouse arrives leaves the panel open, the next one closes it",
  (ms) => {
    render(<MainNav items={items} />)
    arrive()
    wait(ms)
    click()
    wait(500)
    expect(isOpen()).toBe(true)
    click()
    wait(500)
    expect(isOpen()).toBe(false)
  }
)

test("a click keeps the panel also when the mouse came from the next item or came back", () => {
  render(<MainNav items={items} />)
  for (let visit = 1; visit <= 2; visit++) {
    arrive("Workshop")
    wait(300)
    fireEvent.pointerLeave(item("Workshop"), mouse)
    arrive()
    click()
    expect(isOpen()).toBe(true)
    fireEvent.pointerLeave(item(), mouse)
    wait(500)
    expect(isOpen()).toBe(false)
  }
})

test("a tap and a key open the panel, and the second one closes it", () => {
  render(<MainNav items={items} />)
  const tap = () => {
    fireEvent.pointerEnter(item(), { pointerType: "touch" })
    click("touch")
  }
  tap()
  expect(isOpen()).toBe(true)
  tap()
  expect(isOpen()).toBe(false)

  // Enter and Space on a button, also while the mouse rests on it.
  arrive()
  wait(300)
  expect(isOpen()).toBe(true)
  fireEvent.click(item(), { detail: 0 })
  expect(isOpen()).toBe(false)
})

// Numbers of a real menu with six items: the place of the item, the width of its
// panel and the width of the window without its scroll bar.
test.each([
  ["the first item, 3 columns", 252, 768, 1280, 252],
  ["the fifth item, 3 columns", 686, 768, 1280, 488],
  ["the last item, 1 column", 658, 256, 1024, 658],
  ["the last item, 4 columns, a scroll bar", 658, 976, 1009, 16.5],
])("the whole panel is in the window: %s", (_, start, width, room, left) => {
  let resize = () => {}
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(report: () => void) {
        resize = report
      }
      observe() {}
      disconnect() {}
    }
  )
  // The boxes as a browser gives them: the list item holds the panel.
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.parentElement
    }
  )
  let windowWidth = room
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this === document.documentElement ? windowWidth : width
    }
  )
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(start, 0, 100, 36)
  )

  render(<MainNav items={items} />)
  fireEvent.click(item())
  const panel = document.getElementById(item().getAttribute("aria-controls")!)!
  expect(start + parseFloat(panel.style.left)).toBe(left)

  // The visitor makes the window as wide as a large screen: under its item again.
  windowWidth = 2560
  resize()
  expect(start + parseFloat(panel.style.left)).toBe(start)
})
