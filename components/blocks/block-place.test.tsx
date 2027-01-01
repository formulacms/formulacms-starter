import { cache, Children, createContext, isValidElement, forwardRef, memo, use, useContext, useId, type ReactNode } from "react"
import { redirect } from "next/navigation"
import { act, render } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { prerender } from "react-dom/static"
import { afterEach, expect, test, vi } from "vitest"
import { NextIntlClientProvider } from "next-intl"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { formulacmsBlockTypes } from "@/test-utils/block-profile"

// A site owner writes the code of a block. When one block fails, the page
// keeps the others.

vi.mock("server-only", () => ({}))
const kept = vi.hoisted(() => vi.fn())
vi.mock("next/cache", () => ({ unstable_cache: (read: () => unknown, _key: string[], options: object) => () => { kept(options); return read() } }))

const { BlockList } = await import("./block-list")
const { holdBlocks } = await import("./block-place.server")
const { BlockBoundary, PartPlace } = await import("./block-boundary")

const blocks = ["one", "two", "three"].map((id) => ({ id, type: "rich-text", enabled: true, primary: {} })) as unknown as Block[]
/** The page as the public route draws it: block two is the block of the site owner. */
function page(Own: (props: { ctx?: unknown }) => ReactNode, isPreview = false) {
  const registry = { "rich-text": (block: Block, ctx: unknown) => {
    const { id } = block as { id: string }
    return id === "two" ? <Own ctx={ctx} /> : <p>{id}</p>
  } }
  const ctx = holdBlocks({ locale: "fr", defaultLocale: "en", pagePaths: {}, isPreview }, null, "/fr/trip")
  return <BlockList blocks={blocks} ctx={ctx} outline={{ fieldsByBlockId: {} } as never} registry={registry as never} />
}
async function html(node: ReactNode) {
  const { prelude } = await prerender(node, { onError: () => {} })
  return (await new Response(prelude).text()).replaceAll(/<!--.*?-->/g, "")
}
const wrapped = (type: string, inside: string) => `<div class="@container" data-block="${type}" data-block-space="">${inside}</div>`
const others = (two: string) => wrapped("rich-text", "<p>one</p>") + wrapped("rich-text", two) + wrapped("rich-text", "<p>three</p>")
const broken = (): never => { throw new Error("The own part is broken") }
const Broken = () => broken()
/** The server parts of a block get a reference to a client component; the client code that draws it then gets the component itself. */
function inBrowser<T extends object>(part: T): T {
  let isReference = true
  return new Proxy(part, { has: (target, name) => name === "$$typeof" ? isReference && !(isReference = false) : name in target })
}
const sentence = 'The block "rich-text" on the page /fr/trip is not shown, because it has an error.'
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {})

afterEach(() => { vi.restoreAllMocks(); kept.mockClear(); vi.unstubAllGlobals() })

test.each([
  ["the block itself", broken],
  ["a server part of the block", () => <section><h2>Trip</h2><Broken /></section>],
  ["a part inside an element of a part", () => <section>{[<ul key="a"><li><Broken /></li></ul>]}</section>],
  ["a part that waits", () => { const Later = async () => { await Promise.resolve(); return <Broken /> }; return <section><h2>Trip</h2><Later /></section> }],
  ["a server part inside a client part", () => { const Client = inBrowser(({ children }: { children: ReactNode }) => <ul>{children}</ul>); return <Client><Broken /></Client> }],
  ["a part with forwardRef", () => { const Part = forwardRef(Broken); return <section><Part /></section> }],
])("a fault in %s leaves this block out, and the log names page, block and error", async (_what, Own) => {
  const log = quiet()
  const text = await html(page(Own))
  // The mark hides the whole block (app/globals.css); the others stay.
  expect(text).toContain('<template data-block-failed=""></template>')
  for (const id of ["one", "three"]) expect(text).toContain(wrapped("rich-text", `<p>${id}</p>`))
  expect(log).toHaveBeenCalledWith(sentence, expect.objectContaining({ message: "The own part is broken" }))
  // The page without the block is made again after ten seconds, not after five minutes.
  expect(kept).toHaveBeenCalledWith({ revalidate: 10 })
})

/** Draws the page as a server does: there is no window. */
async function serverHtml(node: ReactNode) {
  vi.stubGlobal("window", undefined)
  const { prelude, postponed } = await prerender(node)
  expect(postponed).toBeNull()
  const text = await new Response(prelude).text()
  vi.unstubAllGlobals()
  return text
}

test.each([
  ["itself", (fault: () => ReactNode) => fault()],
  // The browser draws the page again when the fault is deeper in the part.
  ["in a part of it", (Fault: () => ReactNode) => <ul><li><Fault /></li></ul>],
])("a client part that fails on the server (%s) keeps the page and the rest of its block, and the browser draws it", async (_where, draw) => {
  const log = quiet()
  const onServer = { fails: true }
  const Fault = () => onServer.fails ? broken() : <b>Seats</b>
  const Client = inBrowser(() => draw(Fault))
  const Own = () => <section><h2>Trip</h2><Client /></section>
  const text = await serverHtml(page(Own))
  for (const kept of ["<p>one</p>", "<h2>Trip</h2>", "<p>three</p>"]) expect(text).toContain(kept)
  expect(text).not.toContain("own part is broken")
  expect(log).toHaveBeenCalledWith(sentence, expect.any(Error))

  log.mockClear()
  onServer.fails = false
  const container = Object.assign(document.createElement("div"), { innerHTML: text })
  document.body.append(container)
  const inTheBrowser = <>{blocks.map((block, index) => index === 1
    ? <div key={index} className="@container" data-block="rich-text" data-block-space=""><BlockBoundary><section><h2>Trip</h2><PartPlace id="two-part-0" part={() => draw(Fault)} props={{}} name={{ block: "rich-text", page: "" }} /></section></BlockBoundary></div>
    : <div key={index} className="@container" data-block="rich-text" data-block-space=""><BlockBoundary><p>{(block as { id: string }).id}</p></BlockBoundary></div>)}</>
  const mismatch = vi.fn()
  await act(async () => { hydrateRoot(container, inTheBrowser, { onRecoverableError: mismatch }) })
  expect(container.querySelector("b")?.textContent).toBe("Seats")
  expect(container.querySelector("template")).toBeNull()
  if (_where === "itself") expect(mismatch).not.toHaveBeenCalled()
  container.remove()
})

test("a client part that only misses the window of the browser is not reported as a block that is not shown", async () => {
  const log = quiet()
  const Client = inBrowser(() => { throw new ReferenceError("window is not defined") })
  await serverHtml(page(() => <section><Client /></section>))
  expect(log).toHaveBeenCalledWith('A part of the block "rich-text" on the page /fr/trip is drawn only in the browser.', expect.any(ReferenceError))
  expect(log).toHaveBeenCalledTimes(1)
})

test("the browser takes over a client part that works, also one with an id for a label", async () => {
  const Field = ({ label }: { label: string }) => { const id = useId(); return <p><label htmlFor={id}>{label}</label><input id={id} /></p> }
  const Form = () => { const id = useId(); return <form aria-labelledby={id}><h3 id={id}>Ask</h3>{["Name", "Date"].map((label) => <Field key={label} label={label} />)}</form> }
  const place = <BlockBoundary><PartPlace id="own-part" part={Form} props={{}} name={{ block: "rich-text", page: "" }} /></BlockBoundary>
  const container = Object.assign(document.createElement("div"), { innerHTML: await serverHtml(place) })
  const mismatch = vi.fn()
  await act(async () => { hydrateRoot(container, place, { onRecoverableError: mismatch }) })
  expect(container.querySelectorAll("label")).toHaveLength(2)
  expect(mismatch).not.toHaveBeenCalled()
})

test("a client part that works on the server is in the HTML, also on a long page (facebook/react#35460)", async () => {
  const Client = inBrowser(() => <section>{"Long text. ".repeat(3000)}</section>)
  const text = await serverHtml(page(() => <Client />))
  expect(text).toContain("Long text. ")
  expect(text).not.toMatch(/<!--\$|<template|<script/)
})

test("a preview shows a sentence with the name of the block in its place", async () => {
  quiet()
  expect(await html(page(broken, true))).toContain("Le bloc « Texte enrichi » ne peut pas s’afficher, car il a une erreur. Son contenu est conservé.")
})

const word = Promise.resolve("Lake")
const Trip = createContext("no trip")
const WithId = ({ children }: { children?: ReactNode }) => { const id = useId(); return <label id={id}>{children}</label> }
const Used = () => <b>{use(word)}</b>
const Waits = ({ children }: { children?: ReactNode }) => <Waited>{children}</Waited>
async function Waited({ children }: { children?: ReactNode }) { await new Promise((done) => setTimeout(done, 5)); return <p>{children}</p> }
const provider = () => inBrowser(({ children }: { children: ReactNode }) => <Trip.Provider value="Lake">{children}</Trip.Provider>)
const reader = () => inBrowser(() => { const id = useId(); return <i id={id}>{useContext(Trip)}</i> })
const read = cache(() => "Lake")
const Cached = () => <u>{read()}</u>
const Memo = memo(WithId)
const Ref = forwardRef<HTMLElement, { children?: ReactNode }>(function Ref({ children }, ref) { return <em ref={ref}>{children}<WithId /></em> })
const tabs = () => inBrowser(({ children }: { children: ReactNode }) => {
  const parts = Children.toArray(children), keys = parts.map((part) => isValidElement(part) ? part.key : "")
  return <section title={keys.join(" ")}>{parts.find((_, index) => keys.indexOf(keys[index]!) === index && index === 1)}</section>
})
const Morning = () => <b>Morning</b>, Evening = ({ children }: { children?: ReactNode }) => <b>Evening{children}</b>
/** Each of these works. `Last` stands at the deepest place. */
const healthy: [string, (Last: () => ReactNode) => ReactNode][] = [
  ["useId() in a part of a part that waits", (Last) => { const Later = async () => { await word; return <WithId><Last /></WithId> }; return <Later /> }],
  ["use() in a part of a part that waits", (Last) => { const Later = async () => { await word; return <div><Used /><Last /></div> }; return <Later /> }],
  ["cache() in a part of a part that waits", (Last) => { const Later = async () => { await word; return <><Cached /><Last /></> }; return <Later /> }],
  ["context through a client part", (Last) => { const Provider = provider(), Reader = reader(); return <Provider><Waits><Reader /><Last /></Waits></Provider> }],
  ["a list with keys", (Last) => <ul>{["a", "b"].map((key) => <WithId key={key}>{key}</WithId>)}{[<Waits key="c"><Last /></Waits>]}</ul>],
  ["a client part that takes a part by its key", (Last) => { const Tabs = tabs(); return <Tabs><Morning /><Evening><Last /></Evening></Tabs> }],
  ["parts with and without a key", (Last) => { const Tabs = tabs(); return <Tabs><Morning /><Evening key="0"><Last /></Evening><Morning key="null" /><WithId /></Tabs> }],
  ["three levels", (Last) => <Waits><WithId><Waits><Used /><Memo><Ref><Last /></Ref></Memo></Waits></WithId></Waits>],
  ["two parts side by side, one waits", (Last) => { const Reader = reader(); return <section><Waits><Last /></Waits><WithId>now</WithId><Reader /></section> }],
]
const bare = (Own: () => ReactNode) => <>{blocks.map((block, index) =>
  <div key={index} className="@container" data-block="rich-text" data-block-space="">{index === 1 ? <Own /> : <p>{(block as { id: string }).id}</p>}</div>)}</>

test.each(healthy)("a block with %s gives the same HTML as without the hold", async (_what, draw) => {
  const log = quiet()
  const Own = () => draw(() => <WithId>end</WithId>)
  const text = await html(page(Own))
  expect(text).toBe(await html(bare(Own)))
  expect(await serverHtml(page(Own))).toBe(await serverHtml(bare(Own)))
  expect(text).toContain("end")
  expect(log).not.toHaveBeenCalled()
  expect(kept).not.toHaveBeenCalled()
})

test.each(INSTALLED_BLOCK_TYPES.filter((type) => formulacmsBlockTypes.includes(type)))("the block %s gives the same HTML as without the hold", async (type) => {
  const sample = [createSampleBlock(type)]
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/trip", pageId: "page", moduleAvailability: { form: true, email: true, inbox: true } }
  const outline = resolvePageOutline({ blocks: sample, locale: "en", mode: "section" })
  const [held, plain] = [holdBlocks(ctx, null, "/trip"), ctx].map((context) =>
    html(<NextIntlClientProvider locale="en" messages={{}}><BlockList blocks={sample} ctx={context} outline={outline} /></NextIntlClientProvider>))
  expect(await held).toBe(await plain)
  expect((await plain).length).toBeGreaterThan(200)
})

test.each(healthy)("a block with %s is held when its deepest part fails", async (_what, draw) => {
  const log = quiet()
  const text = await html(page(() => draw(Broken)))
  // The mark hides the whole block (app/globals.css).
  expect(text).toContain("<template data-block-failed")
  expect(text).toContain(wrapped("rich-text", "<p>three</p>"))
  expect(log).toHaveBeenCalledWith(sentence, expect.objectContaining({ message: "The own part is broken" }))
  expect(kept).toHaveBeenCalledWith({ revalidate: 10 })
})

test.each([
  ["draws other parts", ({ ctx }: { ctx?: unknown }) => <section data-own={String("placeBlock" in (ctx as object) && !!(ctx as { placeBlock?: unknown }).placeBlock)}><b>Lake</b></section>, '<section data-own="false"><b>Lake</b></section>'],
  ["waits with use()", () => <b>{use(word)}</b>, "<b>Lake</b>"],
  ["has an async part", () => { const Later = async () => <b>{await word}</b>; return <Later /> }, "<b>Lake</b>"],
])("a block that %s is not a fault", async (_what, Own, text) => {
  const log = quiet()
  expect(await html(page(Own))).toBe(others(text))
  expect(log).not.toHaveBeenCalled()
  expect(kept).not.toHaveBeenCalled()
})

test("redirect() in a block is not a fault", async () => {
  await expect(html(page(() => redirect("/other")))).rejects.toThrow("NEXT_REDIRECT")
})

test("a fault in the browser takes only its block, and a change of the block draws it again", () => {
  quiet()
  const Part = ({ fails }: { fails: boolean }) => fails ? broken() : <b>Seats</b>
  const view = (fails: boolean, content: object) => <><p>one</p><BlockBoundary content={content} failed={<i>left out</i>}><Part fails={fails} /></BlockBoundary></>
  const first = {}
  const { container, rerender } = render(view(true, first))
  expect(container.innerHTML).toBe("<p>one</p><i>left out</i>")
  rerender(view(false, first))
  expect(container.innerHTML).toBe("<p>one</p><i>left out</i>")
  rerender(view(false, {}))
  expect(container.innerHTML).toBe("<p>one</p><b>Seats</b>")
})
