// The look of a React part: one real source, the real store, the real writer, and a canvas that draws the part with its own file.
import { act, fireEvent, render, screen } from "@testing-library/react"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({ apply: vi.fn(), undo: vi.fn(), use: vi.fn() }))
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.use }) }))
vi.mock("@/config/site-modes", () => ({ SITE_MODES: "both" }))
vi.mock("@/lib/blocks/sample", async (original) => ({ ...(await original<object>()), createSampleBlock: () => ({ id: "plans", type: "plans", enabled: true, primary: {} }) }))
vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: { desktop: true, mobile: true }, version: 1 })) }))
vi.mock("./read-renderer-source", () => ({ readSampleSourceAction: vi.fn(), applySpacingBatchAction: mocks.apply, undoSpacingBatchAction: mocks.undo }))

import { applyClassOperationFileBatch, undoClassOperationCheckpoint } from "@/lib/blocks/visual-tweak/class-operation-files"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import { AdminI18nProvider } from "@/test-utils/admin-i18n"
import { BLOCK_LAYER_READY_EVENT, type TargetInfo } from "./block-preview"
import { captureBlockThumbnail } from "./actions"
import { BlockTweakInspector } from "./block-tweak-inspector"
import { paintColours, type PushedOut } from "./colour-rows"
import { partMark } from "./part-element"
import type { EditRow } from "./visual-tweak-reducer"
import type { SpacingBatchEdit } from "./spacing-batch"
import { SIM_FRAME_CONNECTED } from "./sim-frame-bridge"
import { installSimTestBridge, openInspectorSections } from "./sim-frame-test-support"
import { tweakTargetsForSource } from "./tweak-target"
import { SavedAppearanceUndo, VisualTweakStatus } from "./visual-tweak-save-bar"
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"

const FILE = "components/blocks/plans.tsx"
const block = (classes: string) => featured ? `import { Card } from "@/site/parts/ui/card"
export function Plans() { return <section className="px-4">{rows.map((row) => <Card className={cn("${classes}", row.featured && "${featured}")} key={row.id}><p>A</p></Card>)}</section> }` : `import { Card } from "@/site/parts/ui/card"
export function Plans() { return <section className="px-4">{rows.map((row) => <Card${classes && ` className="${classes}"`} key={row}><p>A</p></Card>)}</section> }`
/** What the file of the part gives it. */
let own = "ring-1 shadow-xs bg-card rounded-xl"
/** The class of the card comes from an expression, and the first card of the list is the featured one. */
let featured = ""
const SHEET = `* { --tw: 0 } .ring, .ring-1 { box-shadow: rgb(200, 200, 200) 0px 0px 0px 1px, rgb(9, 9, 9) 0px 1px 2px 0px; } .shadow-xs:not(.ring, .ring-1) { box-shadow: rgb(9, 9, 9) 0px 1px 2px 0px; }
.border { border: 1px solid rgb(5, 5, 5); } .border-none { border-style: none; } .line { border: 1px solid rgb(5, 5, 5) !important; } .border-primary { border-color: rgb(1, 2, 3); }
.bg-card { background-color: rgb(250, 250, 250); } .bg-primary { background-color: rgb(1, 2, 3); } .stays { background-color: rgb(7, 7, 7) !important; } .veil { background-image: linear-gradient(transparent, rgb(1, 1, 1)); }
${["pl", "pr", "pt", "pb"].map((side) => `[class~="lg:[&&&]:${side}-8"] { padding-${{ pl: "left", pr: "right", pt: "top", pb: "bottom" }[side]}: 32px; }`).join(" ")}`
const SITE = [{ name: "primary", value: "rgb(1, 2, 3)" }]
let written = ""
let root = ""
const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
let canvas: Document
let language: "en" | "fr" = "en"

function connect() {
  document.querySelectorAll("iframe").forEach((frame) => frame.remove())
  const frame = document.createElement("iframe")
  document.body.append(frame)
  canvas = frame.contentDocument!
  const view = frame.contentWindow as Window & typeof globalThis
  view.Element.prototype.getClientRects = () => [new DOMRect()] as unknown as DOMRectList
  // No box in this canvas has a size, so no space moves anything.
  view.Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  canvas.head.innerHTML = `<style>${SHEET}</style>`
  const targets = tweakTargetsForSource(written, FILE)
  const [section, card, words] = targets
  const one = (more = "") => `<div data-tweak-loc="${card.loc}" class="${mergeTailwindClasses(own, card.sourceClassTokens.join(" "), more, partMark(card))}"><p data-tweak-loc="${words.loc}" class="${words.sourceClassTokens.join(" ")}">A</p></div>`
  canvas.body.innerHTML = `<div data-block-preview-root><section data-tweak-loc="${section.loc}" class="${section.sourceClassTokens.join(" ")}">${one(featured)}${one()}</section></div>`
  const bridge = installSimTestBridge(frame.contentWindow!)
  bridge.targets = targets.map((target) => ({ ...target, label: target.tag, path: target.sourcePath! }))
  act(() => {
    window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge }))
    window.dispatchEvent(new Event(BLOCK_LAYER_READY_EVENT))
  })
}
const SIDES = { top: "0px", right: "0px", bottom: "0px", left: "0px" }
const card = (more: Partial<TargetInfo> = {}) => {
  const target = tweakTargetsForSource(written, FILE)[1]
  return { ...target, label: "Card", path: `${target.loc}#0`, text: "", classAnchor: { kind: "source" }, ownText: false,
    metrics: { padding: SIDES, margin: SIDES, border: { ...SIDES, locked: false, divided: false }, gap: "0px", fontSize: "16px", lineHeight: "24px", rootFontSize: "16px", size: { width: 1, height: 1 } }, ...more } as unknown as TargetInfo
}
let store: ReturnType<typeof useVisualTweak>
function Probe() {
  // eslint-disable-next-line react-hooks/globals
  store = useVisualTweak()
  return null
}
const tree = (target: TargetInfo) => (
  <AdminI18nProvider locale={language}>
    <VisualTweakProvider type="plans" view="desktop" siteColours={SITE}>
      <VisualTweakStatus selected={target} />
      <SavedAppearanceUndo />
      <BlockTweakInspector target={target} onPreview={() => {}} onClose={() => {}} />
      <Probe />
    </VisualTweakProvider>
  </AdminI18nProvider>
)
function open(classes = "") {
  put(FILE, written = block(classes))
  const view = render(tree(card()))
  connect()
  return view
}
async function pick(row: RegExp, name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: row }), { button: 0 })
  fireEvent.click(await screen.findByRole("menuitem", { name }))
}
const shadows = () => [...canvas.querySelectorAll("section > div")].map((element) => canvas.defaultView!.getComputedStyle(element).boxShadow)
async function save() {
  await act(() => store.save())
  connect()
}
let server: Promise<unknown> = Promise.resolve()
/** A click on Undo in the message, until the server has answered. */
async function undo(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name })); await server })
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  mocks.use.mockReset().mockResolvedValue(null)
  own = "ring-1 shadow-xs bg-card rounded-xl"
  featured = ""
  language = "en"
  window.sessionStorage.clear()
  window.localStorage.clear()
  openInspectorSections()
  root = mkdtempSync(join(tmpdir(), "part-look-"))
  put(".formulacms/place.json", JSON.stringify({ format: 1, place: "mother" }))
  put("lib/blocks/blocks.manifest.json", JSON.stringify([{ type: "plans", archived: false }]))
  mkdirSync(join(root, "app"))
  copyFileSync("app/globals.css", join(root, "app/globals.css"))
  // What the two server actions do, without a login.
  const after = <T extends object>(result: T) => { written = readFileSync(join(root, FILE), "utf8"); return { ...result, files: [FILE], skipped: 0, version: 1, targets: tweakTargetsForSource(written, FILE) } }
  mocks.apply.mockReset().mockImplementation(({ edits, instead }: { edits: SpacingBatchEdit[]; instead?: string }) => server = (async () => {
    const result = await applyClassOperationFileBatch({ root, type: "plans", operations: edits, instead })
    return result.ok ? after({ ...result, results: edits.map((edit) => ({ id: JSON.stringify([edit.target, edit.scope, edit.group]), status: "applied" })) }) : result
  })())
  mocks.undo.mockReset().mockImplementation(({ checkpointId }: { checkpointId: string }) => server = (async () => {
    const result = await undoClassOperationCheckpoint({ root, type: "plans", checkpointId })
    return result.ok ? after(result) : result
  })())
})
afterEach(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); document.querySelectorAll("iframe").forEach((frame) => frame.remove()) })

test("a part shows its colours, space and corners, and says that it stands in a list", () => {
  open()
  expect(screen.queryByText(/uses your site/)).toBeNull()
  for (const name of ["Colours", "Padding and margin", "Rounded corners"]) expect(screen.getByText(name)).toBeInTheDocument()
  expect(screen.getByText("This changes every card of the list.")).toBeInTheDocument()
  // What the browser has, which no class of the block says.
  for (const name of ["Background card", "Border rgb(200, 200, 200)"]) expect(screen.getByRole("button", { name })).toBeEnabled()
})

test("a part without an element offers no change and says what it said before", () => {
  written = block("")
  render(tree(card({ editable: false })))
  expect(screen.getByText(/This part uses your site's styles\./)).toBeInTheDocument()
  expect(screen.queryByText("Padding and margin")).toBeNull()
})

test("Border None takes the ring of a card away and keeps its shadow", async () => {
  open()
  expect(screen.getByRole("button", { name: "Border rgb(200, 200, 200)" })).toBeEnabled()
  await pick(/^Border/, "None")
  expect(shadows()).toEqual(Array(2).fill("rgb(9, 9, 9) 0px 1px 2px 0px"))
  expect(screen.getByRole("button", { name: "Border None" })).toBeInTheDocument()
  await save()
  expect(written).toBe(block("ring-0"))
  // A colour brings a border, and the ring stays away.
  await pick(/^Border/, "primary")
  await save()
  expect(written).toBe(block("ring-0 border border-primary"))
})

test("a colour takes the place of the one in the file of the part, also in the canvas before Save", async () => {
  open("w-full")
  await pick(/^Background/, "primary")
  const first = canvas.querySelector("section > div")!
  expect([...first.classList]).toContain("bg-primary")
  expect([...first.classList]).not.toContain("bg-card")
  act(() => store.undo())
  expect([...first.classList]).toContain("bg-card")
})

test("no message for a change that the fresh picture shows", async () => {
  open()
  await pick(/^Background/, "primary")
  vi.useFakeTimers()
  await save()
  await wait(5000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("a change that a stronger rule of the part hides gets the message in both languages, and its Undo gives the file back", async () => {
  own += " stays"
  language = "fr"
  const view = open()
  await pick(/^Fond/, "primary")
  vi.useFakeTimers()
  await save()
  expect(written).toBe(block("bg-primary"))
  expect(screen.queryByTestId("unseen-change")).toBeNull()
  await wait(2000)
  expect(screen.getByTestId("unseen-change")).toHaveTextContent("Cette modification n’est pas visible sur cet élément. Annuler ?")
  language = "en"
  view.rerender(tree(card()))
  expect(screen.getByTestId("unseen-change")).toHaveTextContent("This change is not visible on this part. Undo?")
  await undo("Undo?")
  expect(mocks.undo).toHaveBeenCalledTimes(1)
  expect(written).toBe(block(""))
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("the sentence on the published pages comes first and stays; the message comes under it", async () => {
  own += " stays"
  mocks.use.mockResolvedValue({ pages: 2, inMenu: false })
  open()
  await pick(/^Background/, "primary")
  vi.useFakeTimers()
  await save()
  const sentence = () => screen.getByText("Changes saved. This block is on 2 published pages.")
  expect(sentence()).toBeVisible()
  expect(screen.queryByTestId("unseen-change")).toBeNull()
  await wait(2000)
  expect(sentence().compareDocumentPosition(screen.getByTestId("unseen-change")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await undo("Undo?")
  expect(screen.queryByText(/published pages/)).toBeNull()
  expect(written).toBe(block(""))
})

test("behind a half transparent gradient a hidden colour gets the message, and a colour that is there does not", async () => {
  for (const [more, seen] of [[" veil", 0], [" veil stays", 1]] as const) {
    own = `ring-1 shadow-xs bg-card rounded-xl${more}`
    const view = open()
    await pick(/^Background/, "primary")
    vi.useFakeTimers()
    await save()
    await wait(5000)
    expect(screen.queryAllByTestId("unseen-change")).toHaveLength(seen)
    vi.useRealTimers()
    view.unmount()
    document.querySelectorAll("iframe").forEach((frame) => frame.remove())
  }
})

test("its Undo takes back that change alone: what shows from the same Save stays", async () => {
  own += " stays"
  open()
  await pick(/^Background/, "primary")
  await pick(/^Border/, "None")
  vi.useFakeTimers()
  await save()
  expect(written).toBe(block("bg-primary ring-0"))
  await wait(2000)
  await undo("Undo?")
  expect(mocks.undo).not.toHaveBeenCalled()
  expect(written).toBe(block("ring-0"))
  connect()
  await wait(3000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("no message for a change of another screen size", async () => {
  open()
  const target = { ...tweakTargetsForSource(written, FILE)[1], label: "Card", path: "component.0" }
  act(() => store.setRows("mobile", [{ path: target.loc, axis: "pt", edit: { suffix: "4", valueRem: 1, target } }]))
  vi.useFakeTimers()
  await save()
  await wait(5000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

/** One change of one part in one step, as the fields of the panel write it. */
function space(part: number, ...axes: ("pl" | "pr" | "pt" | "pb" | "rounded-tl" | "text")[]) {
  const target = tweakTargetsForSource(written, FILE)[part]
  act(() => store.setEdits(target.loc, axes, { suffix: "8", valueRem: 2, target: { ...target, label: target.tag, path: target.sourcePath! } }))
}
async function undoMessage() {
  await wait(3000)
  await undo("Undo?")
  connect()
}
const SECTION = 0, CARD = 1, WORDS = 2
const pad = (side: string) => `lg:[&&&]:${side}-8`

test.each(["", "w-full  ", "bg-card w-full"])("each Undo takes back one change, and the last one gives the file back letter for letter: %j", async (classes) => {
  own += " stays"
  open(classes)
  const before = written
  await pick(/^Background/, "primary")
  space(SECTION, "pl")
  space(WORDS, "pt")
  vi.useFakeTimers()
  await save()
  const three = written
  const files = [three]
  for (let left = 3; left; left--) { await undoMessage(); files.push(written) }
  expect(files.at(-1)).toBe(before)
  // Never back to a file that an Undo has left.
  expect(new Set(files).size).toBe(4)
  for (const [index, count] of [3, 2, 1, 0].entries()) expect(["bg-primary", pad("pl"), pad("pt")].filter((one) => files[index].includes(one))).toHaveLength(count)
  await wait(3000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("a change that shows stays while the two beside it are taken back", async () => {
  own += " stays"
  open()
  await pick(/^Background/, "primary")
  await pick(/^Border/, "None")
  space(SECTION, "pl")
  vi.useFakeTimers()
  await save()
  await undoMessage()
  await undoMessage()
  expect(written).toBe(block("ring-0"))
  await wait(3000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("after an Undo the button for the whole Save goes to the file before it, and a new Save has its own Undo", async () => {
  own += " stays"
  open("w-full")
  const before = written
  await pick(/^Background/, "primary")
  space(SECTION, "pl")
  vi.useFakeTimers()
  await save()
  await undoMessage()
  const first = written
  expect(first).not.toBe(before)
  space(WORDS, "pt")
  await save()
  await undoMessage()
  expect(written).toBe(first)
  await act(async () => { await store.undoSaved() })
  expect(written).toBe(before)
  expect(store.savedCheckpoint).toBeNull()
})

test("sides changed one by one have one Undo each, linked sides have one together", async () => {
  open()
  const before = written
  space(CARD, "pl")
  space(CARD, "pr")
  vi.useFakeTimers()
  await save()
  await undoMessage()
  expect(["pl", "pr"].filter((side) => written.includes(pad(side)))).toHaveLength(1)
  await undoMessage()
  expect(written).toBe(before)
  space(CARD, "pt", "pr", "pb", "pl")
  await save()
  expect(["pl", "pr", "pt", "pb"].filter((side) => written.includes(pad(side)))).toHaveLength(4)
  await undoMessage()
  expect(written).toBe(before)
})

test("the file goes back only while nothing is unsaved, and no step back is taken while its picture is made", async () => {
  own += " stays"
  open()
  await pick(/^Background/, "primary")
  space(SECTION, "pl")
  vi.useFakeTimers()
  await save()
  const whole = () => screen.getByRole("button", { name: "Undo saved appearance changes" })
  expect(whole()).toBeEnabled()
  space(WORDS, "pt")
  expect(whole()).toBeDisabled()
  act(() => store.undo())
  expect(whole()).toBeEnabled()
  await wait(3000)
  let made!: () => void
  vi.mocked(captureBlockThumbnail).mockImplementationOnce(() => new Promise((resolve) => { made = () => resolve({ ok: true, before: { desktop: true, mobile: true }, version: 1 }) }))
  await undo("Undo?")
  await act(async () => {})
  const drafts = store.editCount
  expect(store.saving).toBe(true)
  for (const back of [
    () => fireEvent.keyDown(document.body, { key: "z", metaKey: true }),
    () => fireEvent.keyDown(document.body, { key: "z", metaKey: true, shiftKey: true }),
    store.undo,
    store.redo,
  ]) {
    act(() => { back() })
    expect(store.editCount).toBe(drafts)
  }
  await act(async () => made())
  expect(store.editCount).toBe(0)
  expect(store.saving).toBe(false)
})

test("a border colour that None hides gets no message, and an Undo of None keeps the colour", async () => {
  own = "border line bg-card"
  open("border border-dashed")
  await pick(/^Border/, "primary")
  const coloured = written.replace("border-dashed", "border-dashed border-primary")
  await pick(/^Border/, "None")
  vi.useFakeTimers()
  await save()
  expect(written).toContain("border-none")
  expect(written).toContain("border-primary")
  await undoMessage()
  expect(written).toBe(coloured)
  // What None left of this Save is looked at again: the line of the part is stronger.
  await undoMessage()
  expect(written).toBe(block("border border-dashed"))

  own = "border bg-card"
  connect()
  vi.useRealTimers()
  await pick(/^Border/, "primary")
  await pick(/^Border/, "None")
  vi.useFakeTimers()
  await save()
  await wait(5000)
  expect(screen.queryByTestId("unseen-change")).toBeNull()
})

test("Border None on a part whose ring has no number is saved, and its Undo gives the class back", async () => {
  own = "shadow-xs bg-card"
  open("ring ring-foreground/10")
  const before = written
  await pick(/^Border/, "None")
  await save()
  expect(store.status?.kind).toBe("applied")
  expect(written).toBe(block("ring-0 ring-foreground/10"))
  await act(async () => { await store.undoSaved() })
  expect(written).toBe(before)
})

/** The classes of each card as the page has them, without the marks of the draft. */
const faces = () => [...canvas.querySelectorAll("section > div")].map((element) => [...element.classList].filter((token) => !/^(?:draft:|tweak-part-)/.test(token)).sort().join(" "))

test.each([
  ["Border None, over the ring of the card", "", "ring-1 shadow-xs bg-card", () => pick(/^Border/, "None"), "ring-1"],
  ["a background", "", "bg-card dark:bg-input/30", () => pick(/^Background/, "primary"), "dark:bg-input/30"],
  ["a background, on a card with classes in the block", "p-2 lg:[&&&]:pl-8", "bg-card p-6", () => pick(/^Background/, "primary"), "bg-card"],
])("Undo and Redo after a Save show what the page shows after the next Save: %s", async (_name, classes, its, change, back) => {
  own = its
  open(classes)
  const before = faces()
  expect(before[0].split(" ")).toContain(back)
  await change()
  await save()
  const saved = faces()
  expect(saved).not.toEqual(before)
  for (let times = 0; times < 2; times++) {
    act(() => store.undo())
    expect(faces()).toEqual(before)
    act(() => store.redo())
    expect(faces()).toEqual(saved)
  }
  act(() => store.undo())
  await save()
  expect(written.replace(' className=""', "")).toBe(block(classes))
  expect(faces()).toEqual(before)
  act(() => store.redo())
  expect(faces()).toEqual(saved)
})

test("a space, a corner and a text size push nothing out of a card", async () => {
  own = "bg-card p-6 rounded-xl text-sm"
  open()
  const before = faces()[0]
  space(CARD, "pl", "rounded-tl", "text")
  await save()
  expect(written).toMatch(/pl-8.*rounded-tl-\S+.*text-\[/)
  expect(faces()[0].split(" ").filter((token) => !token.startsWith("lg:")).join(" ")).toBe(before)
})

test.each([
  ["a background", "bg-card p-6", /^Background/],
  ["a border", "border border-dashed border-input bg-card", /^Border/],
])("a colour, a Save, None, a Save and two Undos give the card its own classes back: %s", async (_name, its, row) => {
  own = its
  open()
  const before = faces()
  await pick(row, "primary")
  await save()
  const first = faces()
  await pick(row, "None")
  await save()
  expect(faces()).not.toEqual(first)
  act(() => store.undo())
  expect(faces()).toEqual(first)
  act(() => store.undo())
  expect(faces()).toEqual(before)
})

test("a class that the card has of its own and gets in the block too stays when the one of the block goes", () => {
  own = "bg-primary p-6"
  open()
  const pushedOut: PushedOut = new Map()
  const paint = (edit: object) => paintColours(canvas, [{ axis: "background-color", scope: "desktop", edit: { valueRem: 0, target: card(), ...edit } } as unknown as EditRow], SITE, pushedOut)
  paint({ suffix: "primary" })()
  written = block("bg-primary")
  connect()
  paint({ suffix: "", remove: true, expected: "bg-primary" })
  expect(faces()).toEqual(["bg-primary p-6", "bg-primary p-6"])
  // The page can draw the saved file before the draft ends: then the class is already there, and it stays.
  written = block("")
  connect()
  paint({ suffix: "", remove: true, expected: "bg-primary" })()
  expect(faces()).toEqual(["bg-primary p-6", "bg-primary p-6"])
})

test.each([
  ["bg-primary", "bg-card p-4", /^Border/, "None"],
  ["bg-primary", "bg-card p-4", /^Border/, "primary"],
  ["bg-primary", "bg-card p-4", "rounded-tl", ""],
  ["border-primary", "border border-input p-4", /^Background/, "primary"],
  ["border-primary", "border border-input p-4", "rounded-tl", ""],
] as const)("a featured card with %s of its own: a change moves no other class, in the draft, after Save, Undo and Redo: %s, %s %s", async (more, classes, row, name) => {
  featured = more
  open(classes)
  const plain = () => faces().map((one) => one.split(" ").filter((token) => !token.startsWith("lg:")).join(" "))
  const before = plain()
  // The colour that the condition gives is not offered for a change; every other one is.
  expect(screen.queryAllByRole("button", { name: more === "bg-primary" ? /^Background/ : /^Border/ }).filter((button) => !button.hasAttribute("disabled"))).toEqual([])
  expect(before[0].split(" ")).toContain(more)
  if (typeof row === "string") space(CARD, row)
  else await pick(row, name)
  const draft = plain()
  await save()
  expect(written).not.toBe(block(classes))
  const saved = plain()
  expect(draft).toEqual(saved)
  act(() => store.undo())
  expect(plain()).toEqual(before)
  act(() => store.redo())
  expect(plain()).toEqual(saved)
  act(() => store.undo())
  await save()
  expect(plain()).toEqual(before)
})
