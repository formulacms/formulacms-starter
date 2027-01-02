import { blockProfile } from "@/test-utils/block-profile"
import { useState, type ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { bindBlockFields, RichText } from "@/components/block-kit"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { asFixtureCards, fixtureAsBlock, fixtureCardsDef, fixtureCardsType } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
const own = vi.hoisted(() => ({ draw: null as unknown as (texts: [title: ReactNode, body: ReactNode][]) => ReactNode }))
vi.mock("@/components/blocks/block-sim-registry", () => ({
  BLOCK_SIM_COMPONENTS: {
    "fixture-cards": (block: Block, ctx: BlockRenderContext) => {
      const fields = bindBlockFields(fixtureCardsDef, block as never)
      const content = <section>{own.draw(asFixtureCards(block).items.map((_, index) => [
        <RichText key="title" fields={fields} fieldPath={`items[${index}].title`} host="inline" ctx={ctx} />,
        <RichText key="body" fields={fields} fieldPath={`items[${index}].body`} ctx={ctx} />,
      ]))}</section>
      return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
    },
  },
}))
vi.mock("./sim-size-reporter", () => ({ SimSizeReporter: () => null }))
import { PICK_ONLY_SCRIPT } from "./block-preview-frame"
import { currentSimBridge } from "./sim-frame-bridge"
import { SimSampleFrame } from "./sim-sample-frame"

// The page of the frame runs this script before React.
beforeAll(() => { window.eval(PICK_ONLY_SCRIPT) })
beforeEach(() => {
  // jsdom has no layout: a click has no letter under it.
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})
afterEach(() => {
  Reflect.deleteProperty(document, "elementFromPoint")
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  vi.restoreAllMocks()
})

function show(draw: typeof own.draw) {
  own.draw = draw
  const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
  const seed = fixtureAsBlock({ ...sample, items: [0, 1].map(() => structuredClone(sample.items[0]!)) })
  vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
  const { container } = render(<SimSampleFrame seed={seed} targets={[]}
    context={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
    outline={resolvePageOutline({ blocks: [seed], locale: "en", mode: "section" })} />)
  currentSimBridge(window)!.connect("parent", { change: () => true, history: vi.fn(), groupEnd: vi.fn(), save: vi.fn() })
  const field = (path: string) => container.querySelector<HTMLElement>(`[data-sim-field="${path}"]`)!
  return { container, field, editing: (path: string) => !!field(path)?.querySelector("[data-preview-inline-editor]") }
}
/** The clicks that the page still answers have been answered. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

/** Parts of the site owner: the editor sees the tag, never what the part draws. */
function Fold({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <details><summary>{title}</summary>{children}</details>
}
function Toggle({ title, children }: { title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <div><button aria-expanded={open} onClick={() => setOpen(!open)}>{title}</button><div hidden={!open}>{children}</div></div>
}
function Tabs({ rows }: { rows: [ReactNode, ReactNode][] }) {
  const [shown, setShown] = useState(0)
  return <>
    <div role="tablist">{rows.map(([title], index) =>
      <button key={index} role="tab" aria-selected={shown === index} onClick={() => setShown(index)}>{title}</button>)}</div>
    {rows.map(([, body], index) => <div key={index} role="tabpanel" hidden={shown !== index}>{body}</div>)}
  </>
}
const parts: Record<string, { draw: typeof own.draw; control: string; isOpen: (control: Element) => boolean }> = {
  "the accordion part of the site": {
    draw: (rows) => <Accordion type="multiple">{rows.map(([title, body], index) =>
      <AccordionItem key={index} value={`${index}`}><AccordionTrigger>{title}</AccordionTrigger><AccordionContent forceMount>{body}</AccordionContent></AccordionItem>)}</Accordion>,
    control: "[data-slot=accordion-trigger]",
    isOpen: (control) => control.getAttribute("aria-expanded") === "true",
  },
  "an own part with a button": {
    draw: (rows) => rows.map(([title, body], index) => <Toggle key={index} title={title}>{body}</Toggle>),
    control: "button[aria-expanded]",
    isOpen: (control) => control.getAttribute("aria-expanded") === "true",
  },
  "an own part with a details": {
    draw: (rows) => rows.map(([title, body], index) => <Fold key={index} title={title}>{body}</Fold>),
    control: "summary",
    isOpen: (control) => control.parentElement!.hasAttribute("open"),
  },
  tabs: {
    draw: (rows) => <Tabs rows={rows} />,
    control: "[role=tab]",
    isOpen: (control) => control.getAttribute("aria-selected") === "true",
  },
}

test.each(Object.keys(parts))("Edit: a click on the title of %s opens it and selects the title; then its text can be corrected", blockProfile([]), async (name) => {
  const { draw, control, isOpen } = parts[name]!
  const view = show(draw)
  const second = view.container.querySelectorAll(control)[1]!
  expect(isOpen(second)).toBe(false)
  fireEvent.click(view.field("items.1.title"), { detail: 1 })
  await waitFor(() => expect(isOpen(second)).toBe(true))
  expect(view.editing("items.1.title")).toBe(true)
  // The next clicks place the caret or select a word: the part stays open.
  fireEvent.click(view.field("items.1.title").querySelector("[contenteditable]")!, { detail: 2 })
  await settled()
  expect(isOpen(second)).toBe(true)
  fireEvent.click(view.field("items.1.body"), { detail: 1 })
  await waitFor(() => expect(view.editing("items.1.body")).toBe(true))
  expect(isOpen(second)).toBe(true)
})

test.each(["the accordion part of the site", "an own part with a button"])("Edit: Enter opens %s, and a second Enter leaves it open", blockProfile([]), async (name) => {
  const { draw, control, isOpen } = parts[name]!
  const view = show(draw)
  const second = view.container.querySelectorAll<HTMLElement>(control)[1]!
  // For Enter and Space on a button the browser sends a click without a pointer.
  fireEvent.click(second, { detail: 0 })
  await waitFor(() => expect(isOpen(second)).toBe(true))
  fireEvent.click(second, { detail: 0 })
  await settled()
  expect(isOpen(second)).toBe(true)
})

test("Edit: a link and a button that sends a form do nothing, also when they say that they open something", blockProfile([]), async () => {
  const used = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
  show(() => <>
    <a href="https://example.com/" onClick={used}>Read more</a>
    <a href="https://example.com/" role="button" aria-expanded={false} onClick={used}>More</a>
    <form onSubmit={used}>
      <button>Send</button>
      <button aria-expanded={false}>Send and show</button>
    </form>
  </>)
  const followed: boolean[] = []
  const watch = (event: Event) => followed.push(!event.defaultPrevented)
  window.addEventListener("click", watch, true)
  for (const words of ["Read more", "More", "Send", "Send and show"])
    expect(fireEvent.click(screen.getByText(words))).toBe(false)
  await settled()
  window.removeEventListener("click", watch, true)
  expect(used).not.toHaveBeenCalled()
  expect(followed).toHaveLength(4)
})

// A hover card of shadcn/ui takes its content out of the page when the pointer leaves it, also in the middle of a word.
test("Edit: a word typed in a part that closes meanwhile is still there when the part opens again", blockProfile([]), async () => {
  const Hover = ({ title, children }: { title: ReactNode; children: ReactNode }) => {
    const [open, setOpen] = useState(false)
    return <div data-hover="" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>{title}{open && <div>{children}</div>}</div>
  }
  const view = show((rows) => rows.map(([title, body], index) => <Hover key={index} title={title}>{body}</Hover>))
  const part = view.container.querySelectorAll("[data-hover]")[1]!
  fireEvent.mouseEnter(part)
  fireEvent.click(view.field("items.1.body"), { detail: 1 })
  await waitFor(() => expect(view.editing("items.1.body")).toBe(true))
  const host = view.field("items.1.body").querySelector<HTMLElement & { editor: Editor }>("[contenteditable]")!
  act(() => { host.editor.chain().focus("end").insertContent(" since May").run() })
  fireEvent.mouseLeave(part)
  await settled()
  expect(view.field("items.1.body")).toBeNull()
  fireEvent.mouseEnter(part)
  await waitFor(() => expect(view.field("items.1.body")).toHaveTextContent(/ since May$/))
})
