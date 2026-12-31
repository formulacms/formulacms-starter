import { act, fireEvent, render } from "@testing-library/react"
import type { ComponentProps, ReactElement, ReactNode } from "react"
import { Slot } from "radix-ui"
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from "vitest"
import { BlockTargetLayer } from "./block-target-layer"
import { partName, readParts } from "./part-name"
import { installSimTestBridge } from "./sim-frame-test-support"
import { tweakTargetsForSource } from "./tweak-target"

const screens = { sm: 40, md: 50, lg: 68.75 }
const at = (line: number) => `site/blocks/example.tsx:${line}:1`
/** The marks that the build writes on a tag. */
const mark = (line: number) => ({ "data-tweak-loc": at(line), "data-tweak-source": "hash" })
const words = (path: string, text: string) => <span data-sim-field={path}>{text}</span>
type Target = ComponentProps<typeof BlockTargetLayer>["targets"][number]
const target = (line: number, tag: string, more: Partial<Target> = {}): Target => ({
  loc: at(line), tag, sourceHash: "hash", sourceClassTokens: [], editable: more.component !== "part", templateWide: false, ...more,
})
const part = { component: "part" as const }
const row = { templateWide: true }

/** Parts of a site: one passes the marks on, one draws two elements, one passes on nothing. */
const Card = (props: ComponentProps<"div">) => <div {...props} />
const Pair = (props: ComponentProps<"div">) => <><div {...props} /><div {...props} /></>
const Form = ({ children }: { children: ReactNode }) => <form><button type="button">{children}</button></form>
const Button = ({ asChild, ...props }: ComponentProps<"button"> & { asChild?: boolean }) =>
  asChild ? <Slot.Root {...props as object} /> : <button {...props} />

let post: MockInstance<typeof window.postMessage>
beforeEach(() => {
  installSimTestBridge(window)
  post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList)
})
afterEach(() => vi.restoreAllMocks())

function show(children: ReactElement, targets: Target[], fields: string[]) {
  const entries = fields.map((path) => ({ path, fieldLabel: path.split(".").at(-1)!, text: path, kind: "text" as const }))
  const view = render(<><section {...mark(1)} data-testid="section">{children}</section>
    <BlockTargetLayer screenSizes={screens} entries={entries} targets={[target(1, "section"), ...targets]} /></>)
  const messages = (type: string) => post.mock.calls.map(([message]) => message as Record<string, unknown>).filter((message) => message.type === type)
  return {
    ...view,
    click(element: Element) {
      fireEvent.click(element)
      return messages("target-select").at(-1)!
    },
    async list(type = "own-cards", locale = "en") {
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      return readParts(messages("parts-available").at(-1)!.parts, type, locale).filter(({ listed }) => listed)
    },
  }
}
const lines = (parts: Awaited<ReturnType<ReturnType<typeof show>["list"]>>) =>
  parts.map(({ label, words, depth, repeated }) => `${"  ".repeat(depth)}${label}${words ? ` (${words})` : ""}${repeated ? " *" : ""}`)

test("the Section is selected when the canvas opens and after Escape", async () => {
  installSimTestBridge(window).readTargetPath = () => null
  const view = show(<p {...mark(2)} data-sim-field="primary.title">Title</p>, [target(2, "p")], ["primary.title"])
  await view.list()
  const selected = () => post.mock.calls.map(([message]) => message as Record<string, unknown>).findLast(({ type }) => type === "target-select")
  expect(selected()).toMatchObject({ label: "Section", section: true, key: at(1) })
  expect(view.click(view.getByText("Title"))).toMatchObject({ label: "title", section: false })
  fireEvent.keyDown(document.body, { key: "Escape" })
  expect(selected()).toMatchObject({ label: "Section" })
})

test("a link round one text is one part: the box is the link, the size of the words stays on their own tag", async () => {
  const view = show(<>
    <a href="https://example.com" {...mark(2)} data-testid="one"><span {...mark(3)} data-sim-field="primary.linkLabel" className="text-sm">Read</span><svg /></a>
    <a href="https://example.com" {...mark(4)} data-testid="two"><b {...mark(5)} data-sim-field="primary.title">Title</b><i {...mark(6)} data-sim-field="primary.body">Body</i></a>
  </>, [target(2, "a"), target(3, "Text"), target(4, "a"), target(5, "b"), target(6, "i")], ["primary.linkLabel", "primary.title", "primary.body"])
  for (const element of [view.getByText("Read"), view.getByTestId("one")])
    expect(view.click(element)).toMatchObject({ label: "Link", loc: at(2), path: "primary.linkLabel", key: at(2), textPart: { loc: at(3), className: "text-sm" } })
  expect(view.click(view.getByText("Title"))).toMatchObject({ label: "title", loc: at(5) })
  expect(lines(await view.list())).toEqual(["Section", "  Link", "  Link", "    Title", "    Body"])
})

test("a Card of the site in a list is one part with its places; its words stay parts of their own", async () => {
  const view = show(<div {...mark(2)}>{[0, 1].map((index) =>
    <Card key={index} {...mark(3)} data-testid={`card-${index}`}>
      <h3 {...mark(4)} data-sim-field={`primary.cards[${index}].title`}>{`Title ${index}`}</h3>
      <p {...mark(5)} data-sim-field={`primary.cards[${index}].body`}>{`Body ${index}`}</p>
    </Card>)}</div>,
  [target(2, "div"), target(3, "Card", { ...part, ...row }), target(4, "h3", row), target(5, "p", row)],
  [0, 1].flatMap((index) => [`primary.cards[${index}].title`, `primary.cards[${index}].body`]))
  const card = view.click(view.getByTestId("card-1"))
  expect(card).toMatchObject({ component: "part", editable: false, inside: true, key: at(3), ownText: false })
  expect(card.twins).toHaveLength(1)
  expect(partName(card as never, "own-cards", "en")).toEqual({ label: "Card" })
  expect(lines(await view.list())).toEqual(["Section", "  Cards", "    Card *", "      Title *", "      Body *"])
})

test("a part that draws two elements for one tag is no part: a click takes what stands round it", async () => {
  const view = show(<div {...mark(2)} style={{ backgroundColor: "red" }}><Pair {...mark(3)}>words</Pair></div>,
    [target(2, "div"), target(3, "Pair", part)], [])
  expect(view.click(view.getAllByText("words")[0])).toMatchObject({ loc: at(2) })
  expect((await view.list()).map(({ key }) => key)).toEqual([at(1), at(2)])
})

test("the link inside a Button of the site is the part, with the controls of the link", () => {
  const view = show(<Button asChild {...mark(2)}><a href="https://example.com" {...mark(3)}>{words("primary.linkLabel", "Go")}</a></Button>,
    [target(2, "Button", part), target(3, "a")], ["primary.linkLabel"])
  const link = view.click(view.getByText("Go"))
  expect(link).toMatchObject({ label: "Link", loc: at(3), editable: true })
  expect(link.component).toBeUndefined()
})

test("a button in a part that passes on no mark is found by its words, as a part of the site", async () => {
  const view = show(<div {...mark(2)} style={{ backgroundColor: "red" }}><h2 {...mark(3)} data-sim-field="primary.title">Title</h2>
    <Form {...mark(4)}>{words("primary.submitLabel", "Send")}</Form></div>,
  [target(2, "div"), target(3, "h2"), target(4, "Form", part)], ["primary.title", "primary.submitLabel"])
  const button = view.click(view.getByText("Send"))
  expect(button).toMatchObject({ label: "Button", component: "part", editable: false, inside: false, tag: "div" })
  expect(button.key).not.toBe(at(2))
  expect(lines(await view.list())).toEqual(["Section", "  Container (Title Send)", "    Title", "    Button"])
})

test("a painted box round one button without a mark of its own: a click on the box takes the button", () => {
  const view = show(<div {...mark(2)} data-testid="box" style={{ backgroundColor: "red" }}><Form {...mark(3)}>{words("primary.submitLabel", "Send")}</Form></div>,
    [target(2, "div"), target(3, "Form", part)], ["primary.submitLabel"])
  expect(view.click(view.getByTestId("box"))).toMatchObject({ label: "Button", component: "part", path: "primary.submitLabel" })
})

test("what a click could select stays selectable: an icon of a list, and a box with no part in it", () => {
  const view = show(<div {...mark(2)} data-testid="wide">{[0, 1].map((index) => <div key={index} {...mark(3)} data-testid={`circle-${index}`} style={{ backgroundColor: "red" }}>
    <span {...mark(4)} data-testid={`icon-${index}`}><svg /></span></div>)}
    <div {...mark(5)} data-testid="empty" /><div {...mark(6)} data-testid="wrapper"><p {...mark(7)}>Words</p></div></div>,
  [target(2, "div"), target(3, "div", row), target(4, "KitIcon", row), target(5, "div"), target(6, "div"), target(7, "p")], [])
  expect(view.click(view.getByTestId("icon-1"))).toMatchObject({ label: "Icon", loc: at(4), path: `${at(4)}#1`, parentLoc: `${at(3)}#1` })
  expect(view.click(view.getByTestId("circle-1"))).toMatchObject({ loc: at(3) })
  expect(view.click(view.getByTestId("empty"))).toMatchObject({ loc: at(5) })
  // The arrow goes from the words to their wrapper.
  expect(view.click(view.getByTestId("wrapper"))).toMatchObject({ label: "Section" })
  expect(view.click(view.getByText("Words"))).toMatchObject({ parentLoc: at(6) })
})

test("names say what is certain: divider, icon box, group, and a container with its first words", async () => {
  const face = { backgroundColor: "red" }
  const size = (width: number, height: number) => (el: HTMLElement | null) => { if (el) el.getBoundingClientRect = () => new DOMRect(0, 0, width, height) }
  const view = show(<>
    <div {...mark(2)} style={face} ref={size(200, 1)} />
    <div {...mark(3)} style={face} ref={size(40, 40)}><svg /></div>
    <div {...mark(4)} style={face} ref={size(300, 40)}><a href="https://example.com" style={face}>One</a><a href="https://example.com" style={face}>Two</a></div>
    <div {...mark(5)} style={face} ref={size(300, 90)}><p>One two, three</p><p>four, five six</p></div>
    <div {...mark(6)} style={face} ref={size(40, 40)} />
  </>, [2, 3, 4, 5, 6].map((line) => target(line, "div")), [])
  expect(lines(await view.list())).toEqual(["Section", "  Divider", "  Icon box", "  Button group", "  Container (One two, three four…)", "  Container"])
  expect((await view.list("own-cards", "fr")).map(({ label }) => label)).toEqual(["Section", "Séparateur", "Cadre d’icône", "Groupe de boutons", "Conteneur", "Conteneur"])
})

test("only a whole part from the canvas comes into the list", () => {
  const whole = { key: "a", path: "a", label: "Section", depth: 0, listed: true }
  expect(readParts([whole, null, "a", { ...whole, key: 3 }, { ...whole, depth: -1 }, { ...whole, depth: "1" }, { ...whole, label: {} }, { ...whole, path: "x".repeat(501) }], "own-cards", "en"))
    .toEqual([expect.objectContaining({ key: "a", repeated: false })])
  expect(readParts({ length: 1 }, "own-cards", "en")).toEqual([])
})

test("an item has the singular of its list, or stays a container", () => {
  const item = (field: string, locale = "en") => partName({ label: "Container", field, item: true, words: "One" }, "own-block", locale)
  expect([item("primary.cards"), item("primary.stories"), item("primary.boxes"), item("primary.movies")].map(({ label }) => label)).toEqual(["Card", "Story", "Box", "Movie"])
  expect(item("primary.staff")).toEqual({ label: "Container", words: "One" })
})

test("an unsaved change from before the parts had marks still finds its tag", () => {
  const source = `import { Card } from "@/components/ui/card"
export const Example = () => <section className="p-1"><Card><p className="p-2">a</p></Card><h2 className="p-3">b</h2></section>`
  expect(tweakTargetsForSource(source, "site/blocks/example.tsx").map(({ tag, sourcePath, editable }) => [tag, sourcePath, editable])).toEqual([
    ["section", "jsx.0", true], ["Card", "component.0", false], ["p", "jsx.1", true], ["h2", "jsx.2", true],
  ])
})

test("the background picture covers its part and is none itself: a click takes the part", async () => {
  const view = show(<div {...mark(2)} data-testid="box"><img alt="" {...mark(3)} data-sim-field="primary.background" data-testid="picture" /><p {...mark(4)} data-sim-field="primary.title">Title</p><p {...mark(5)} data-sim-field="primary.body">Body</p></div>,
    [target(2, "div", { background: "holder" }), target(3, "KitImage", { background: "picture" }), target(4, "p"), target(5, "p")], ["primary.background", "primary.title", "primary.body"])
  const box = view.click(view.getByTestId("picture"))
  expect(box).toMatchObject({ loc: at(2), path: at(2) })
  expect(view.click(view.getByTestId("box"))).toMatchObject({ loc: at(2), path: at(2) })
  expect((await view.list()).map(({ key }) => key)).not.toContain(at(3))
})
