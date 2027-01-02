// The script of a pasted section in a page: it sees only its own copy, and leaves the page as it was.
import { act, render } from "@testing-library/react"
import { createElement, StrictMode, type ComponentType, type ReactNode } from "react"
import ts from "typescript"
import { afterEach, expect, test, vi } from "vitest"
import { bindBlockFields, KitIcon, RichText } from "@/components/block-kit"
import { group, icon, richText } from "@/convex/lib/blocks/primitives"
import { keepScript } from "../blocks/authoring/code/keep-script"
import { pastedScript } from "./pasted-script"
import { withScript, withWiring } from "./with-script"

type Page = { document: Document; window: Window & typeof globalThis; setInterval: typeof setInterval }
const script = (start: (page: Page) => unknown) => pastedScript(start as unknown as Parameters<typeof pastedScript>[0])
const Block = ({ name = "tabs", children }: { name?: string; children: ReactNode }) => <div data-block={name}>{children}</div>
const finders = ["querySelector", "querySelectorAll", "getElementById"] as const
const ownLookups = () => finders.filter(name => Object.hasOwn(document, name))
const settle = () => act(async () => { await new Promise(done => setTimeout(done)) })
afterEach(() => vi.restoreAllMocks())

/** A section as the site owner pastes it. `Page` is its block for a visitor, after the site owner changed its text in the editor. */
function pasted(html: string) {
  const { paste, script } = keepScript(html), exports: { BlockScript?: ComponentType<{ children: ReactNode }> } = {}
  const { outputText } = ts.transpileModule(script!.source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  new Function("exports", "require", outputText)(exports, () => ({ pastedScript }))
  const drawnFrom = (node: Node, key = 0): ReactNode => node instanceof Element ? createElement(node.localName, { key, className: node.className || undefined }, ...[...node.childNodes].map(drawnFrom)) : node.textContent
  const Page = ({ change = text => text }: { change?: (text: string) => string }) => (
    <Block>{withScript(drawnFrom(new DOMParser().parseFromString(change(paste), "text/html").body.firstElementChild!), {}, exports.BlockScript!, script!.wiring)}</Block>
  )
  return { paste, source: script!.source, Page }
}

const wiring = {
  "js-1": [{ tag: "button", attributes: { type: "button", id: "tab-1" } }, { tag: "button", attributes: { type: "button", id: "tab-2" } }],
  "js-2": [{ attributes: { id: "panel-1", role: "tabpanel" } }, { attributes: { id: "panel-2", role: "tabpanel", hidden: true } }],
}
const drawn = (
  <section>
    <ul>{["One", "Two"].map(name => <li key={name} className="js-1">{name}</li>)}</ul>
    <ul>{["First", "Second"].map(text => <li key={text} className="js-2">{text}</li>)}</ul>
  </section>
)

test("two copies of the tabs on one page: a click changes only its own copy, with ids that stand twice", async () => {
  const Tabs = script(({ document }) => {
    document.getElementById("tab-2")!.addEventListener("click", () => { document.getElementById("panel-2")!.hidden = false })
  })
  const { container, unmount } = render(<StrictMode>{[1, 2].map(copy => <Block key={copy}>{withScript(drawn, {}, Tabs, wiring)}</Block>)}</StrictMode>)
  await settle()
  const [first, second] = [...container.querySelectorAll("[data-block]")].map(block => () => [...block.querySelectorAll<HTMLElement>("[id^=panel]")].map(panel => panel.hidden))
  container.querySelectorAll<HTMLElement>("#tab-2")[1]!.click()
  expect([first!(), second!()]).toEqual([[false, true], [false, false]])
  expect(ownLookups()).toEqual([])
  // Buttons and tab panels are no rows of a list.
  expect(container.querySelectorAll("ul, li")).toHaveLength(0)
  unmount()
})

test("a script that stops with an error leaves the block on the page, and the lookups of the page as they were", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  let during: string[] = []
  const Broken = script(() => { during = ownLookups(); throw new Error("Splide is not defined") })
  const { container } = render(<><p id="outside" /><Block>{withScript(drawn, {}, Broken, {})}</Block></>)
  await settle()
  expect(during).toEqual([...finders])
  expect(ownLookups()).toEqual([])
  expect(document.getElementById("outside")).not.toBeNull()
  expect(error).toHaveBeenCalledWith('The script of the block "tabs" stopped.', expect.any(Error))
  expect(container.textContent).toBe("OneTwoFirstSecond")
  expect([...container.querySelectorAll("section, li, p")].every(part => !part.hasAttribute("hidden"))).toBe(true)
})

test("the script waits for its package, and without the package it does not start: the block and the page stay", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  const start = vi.fn<(page: unknown, loaded: unknown[]) => void>()
  const There = pastedScript(start, { libraries: [{ package: "there", load: async () => ({ animate: 1 }) }] })
  const Missing = pastedScript(start, { libraries: [{ package: "missing", load: async () => { throw new Error("Cannot find module") } }] })
  const { container } = render(<><Block name="a"><Missing><p>Stays</p></Missing></Block><Block name="b"><There><p>Moves</p></There></Block></>)
  await settle()
  expect(start).toHaveBeenCalledOnce()
  expect(start.mock.calls[0]![1]).toEqual([{ animate: 1 }])
  expect(container).toHaveTextContent("StaysMoves")
  expect(error).toHaveBeenCalledWith('The script of the block "a" stopped.', expect.any(Error))
})

test("a package that never arrives holds only its own block, and the page keeps its own way to listen", async () => {
  const listen = [window.addEventListener, document.addEventListener], during: unknown[] = [], heard = vi.fn()
  const look = () => { during.push(window.addEventListener, document.addEventListener); window.addEventListener("load", heard, { once: true }) }
  const start = vi.fn(), started = vi.fn<(page: unknown, loaded: unknown[]) => void>()
  const Waits = pastedScript(start, { libraries: [{ package: "never", load: () => { look(); return new Promise(() => {}) } }] })
  const Works = pastedScript(started, { libraries: [{ package: "arrives", load: async () => { look(); return { go: 1 } } }] })
  const page = (shown: boolean) => <>{shown && <Block name="a"><Waits><p>Waits</p></Waits></Block>}<Block name="b"><Works><p>Works</p></Works></Block></>
  const { rerender } = render(page(true))
  await settle()
  expect(start).not.toHaveBeenCalled()
  expect(started).toHaveBeenCalledOnce()
  expect(started.mock.calls[0]![1]).toEqual([{ go: 1 }])
  rerender(page(false))
  await settle()
  // What other code of the page adds meanwhile stays a listener of the page: heard once, when the event comes.
  expect(heard).not.toHaveBeenCalled()
  window.dispatchEvent(new Event("load"))
  expect(heard).toHaveBeenCalledOnce()
  expect([...during, window.addEventListener, document.addEventListener]).toEqual([...listen, ...listen, ...listen])
})

test("the start line of a package runs in each copy of the block, also in one that comes back: one press opens, one press closes", async () => {
  const load = vi.fn(async () => ({
    init: () => document.querySelectorAll("[data-opens]").forEach(button => button.addEventListener("click", () => button.toggleAttribute("data-open"))),
  }))
  const Opens = pastedScript((_page, loaded) => (loaded[0] as { init: () => void }).init(), { libraries: [{ package: "opens", load }] })
  const copies = (...names: string[]) => <>{names.map(name => <Block key={name} name="faq"><Opens><button data-opens="">{name}</button></Opens></Block>)}</>
  const { rerender, getByText } = render(copies("first", "second"))
  await settle()
  rerender(copies("first"))
  await settle()
  rerender(copies("first", "second"))
  await settle()
  for (const name of ["first", "second"]) {
    getByText(name).click()
    expect(getByText(name)).toHaveAttribute("data-open")
    getByText(name).click()
    expect(getByText(name)).not.toHaveAttribute("data-open")
  }
  expect(load).toHaveBeenCalledOnce()
})

test("two blocks that start together each find their own part, and React draws on in between", async () => {
  const found: string[] = []
  const Reader = script(() => { found.push(document.querySelector(".name")!.textContent) })
  // This one waits for something in its start. The page must have its own lookups in the meantime.
  const Waiting = script(async page => { await Promise.resolve(); found.push(`${ownLookups().length} ${page.document.querySelector(".name")!.textContent}`) })
  render(<><Block name="a"><Waiting><p className="name">A</p></Waiting></Block><Block name="b"><Reader><p className="name">B</p></Reader></Block></>)
  await settle()
  expect(found.sort()).toEqual(["0 A", "B"])
  expect(ownLookups()).toEqual([])
})

test("jQuery sees a window, and finds one copy only, also in a later click and after a return to the page", async () => {
  // The parts of jQuery 3.7.1 that this stands on: it asks the real document, starts `$(run)` later, and notes its listeners on the window.
  type Fake = ((what: unknown) => { on: (type: string, run: () => void) => void; length: number; width: number }) & { fn: object }
  const fake = Object.assign((what: unknown) => {
    const target = what as Window & { jQuery3711?: { runs: (() => void)[] } }
    return {
      length: typeof what === "string" ? document.querySelectorAll(what).length : 1, width: target === target.window ? target.innerWidth : NaN,
      on: (type: string, run: () => void) => {
        if (!target.jQuery3711) {
          const notes = { runs: [] as (() => void)[] }
          Object.defineProperty(target, "jQuery3711", { value: notes, configurable: true })
          target.addEventListener(type, () => notes.runs.forEach(one => one()))
        }
        target.jQuery3711!.runs.push(run)
      },
    }
  }, { fn: {} }) as Fake
  vi.stubGlobal("$", fake)
  const seen: unknown[] = []
  const Questions = pastedScript(page => {
    const { $, window } = page as unknown as { $: Fake & ((run: () => void) => void); window: Window }
    $(() => { seen.push($(".js-1").length, $(window).width === window.innerWidth); $(window).on("scroll", () => seen.push("scrolled", $(".js-1").length)) })
  })
  const copies = <>{[1, 2].map(copy => <Block key={copy}><Questions>{drawn}</Questions></Block>)}</>
  for (const visit of [1, 2]) {
    const { unmount } = render(copies)
    await settle()
    expect(seen.splice(0), `visit ${visit}`).toEqual([2, true, 2, true])
    window.dispatchEvent(new Event("scroll"))
    expect(seen.splice(0), `visit ${visit}`).toEqual(["scrolled", 2, "scrolled", 2])
    unmount()
  }
  window.dispatchEvent(new Event("scroll"))
  expect(seen).toEqual([])
  vi.unstubAllGlobals()
})

test("a script never reaches another block, but finds the menu of the page", async () => {
  const seen: unknown[] = []
  const Reader = script(({ document }) => { seen.push(document.querySelector(".card"), document.getElementById("menu")?.textContent) })
  render(<><nav id="menu">Menu</nav><Block name="other"><p className="card" /></Block><Block><Reader>{drawn}</Reader></Block></>)
  await settle()
  expect(seen).toEqual([null, "Menu"])
})

test("leaving the page stops its listeners and its timers, and calls the function that it gave back", async () => {
  vi.useFakeTimers()
  const ticks = vi.fn(), scrolls = vi.fn(), stopped = vi.fn()
  const Ticking = script(({ window, setInterval }) => { setInterval(ticks, 100); window.addEventListener("scroll", scrolls); return stopped })
  const { unmount } = render(<Block><Ticking>{drawn}</Ticking></Block>)
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  window.dispatchEvent(new Event("scroll"))
  unmount()
  await vi.advanceTimersByTimeAsync(500)
  window.dispatchEvent(new Event("scroll"))
  expect([ticks, scrolls, stopped].map(call => call.mock.calls.length)).toEqual([2, 1, 1])
  vi.useRealTimers()
})

test("where the site owner writes, no script starts, every panel stands open and no text is in a button", async () => {
  const start = vi.fn(), Never = script(start)
  const { container } = render(<Block>{withScript(drawn, { withoutScripts: true }, Never, wiring)}</Block>)
  await settle()
  expect(start).not.toHaveBeenCalled()
  expect(container.querySelectorAll("[hidden], button")).toHaveLength(0)
  expect(container.querySelectorAll("#panel-2")).toHaveLength(1)
})

test("the fonts of a pasted section load also where the site owner writes", () => {
  const address = "https://fonts.googleapis.com/css2?family=Lora"
  render(<Block>{withScript(drawn, { withoutScripts: true }, pastedScript(() => {}, { fonts: [address] }), {})}</Block>)
  expect(document.head.querySelectorAll(`link[rel="stylesheet"][href="${address}"]`)).toHaveLength(1)
})

test("a tab that the site owner adds goes on with the ids of the tabs before it", () => {
  const { container } = render(withWiring([1, 2, 3].map(n => <p key={n} className="js-1">{n}</p>), wiring))
  expect([...container.querySelectorAll("button")].map(tab => tab.id)).toEqual(["tab-1", "tab-2", "tab-3"])
})

const counting = `<script>document.querySelectorAll(".n").forEach(one => { one.dataset.found = one.textContent; one.textContent = one.dataset.to })</script>`
test.each([
  ["the number stands there already", '<p class="n" data-to="120">120</p>', ">120<", ">150<", "150", "150"],
  ["the page starts at 0", '<p class="n" data-to="120">0</p>', ">120<", ">150<", "0", "150"],
  ["a sign and a comma", '<p class="n" data-to="1200">$1,200</p>', ">$1,200<", ">$1,500<", "$1,500", "1500"],
  ["0 with a sign, beside the time of the animation", '<p class="n" data-to="98.5" data-duration="900">0%</p>', ">98.5%<", ">99,5 %<", "0 %", "99.5"],
])("a counter ends at the number that the site owner writes: %s", async (_, tag, shown, corrected, found, end) => {
  const { paste, Page } = pasted(`<section>${tag}</section>${counting.replace("one.dataset.to })", "one.dataset.to; one.dataset.duration })")}`)
  expect(paste).toContain(shown)
  const { container, rerender } = render(<Page key="as pasted" />), counter = () => container.querySelector("p")!
  await settle()
  expect(counter().textContent).toBe(tag.match(/data-to="([\d.]+)"/)![1])
  rerender(<Page key="corrected" change={text => text.replace(shown, () => corrected)} />)
  await settle()
  expect([counter().dataset.found, counter().textContent]).toEqual([found, end])
})

test("a counter that nobody changed keeps its number, also when the site owner moves the rows", async () => {
  const { paste, Page } = pasted(`<section>${[["1200.00", "$1,200"], ["99.99", "99.99%"], ["1200", "1,200"]].map(([to, text]) => `<p class="n" data-to="${to}">${text}</p>`).join("")}</section>${counting}`)
  const [, uptime, customers] = paste.match(/<p.*?<\/p>/g)!
  const { container, rerender } = render(<Page key="as pasted" />), numbers = () => [...container.querySelectorAll("p")].map(row => Number(row.textContent))
  await settle()
  expect(numbers()).toEqual([1200, 99.99, 1200])
  rerender(<Page key="moved" change={text => text.replace(uptime! + customers!, () => customers! + uptime!)} />)
  await settle()
  expect(numbers()).toEqual([1200, 1200, 99.99])
})

test("a bar without a text gets the width that the site owner writes, and shows no number to visitors", async () => {
  const { paste, Page } = pasted(`<section><p class="bar" data-width="80"></p></section><script>document.querySelectorAll(".bar").forEach(bar => { bar.style.width = bar.dataset.width + "%" })</script>`)
  expect(paste).toContain(">80<")
  const { container } = render(<Page change={text => text.replace(">80<", ">65<")} />)
  await settle()
  expect([container.textContent, container.querySelector("p")!.style.width]).toEqual(["", "65%"])
})

test("a counter whose script fails shows the number of the site owner, not 0", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { Page } = pasted(`<section><p class="n" data-to="120">0</p></section><script>document.querySelector(".menu").click(); document.querySelector(".n").textContent = document.querySelector(".n").dataset.to</script>`)
  const { container } = render(<Page />)
  await settle()
  expect(container.textContent).toBe("120")
})

test.each([
  ["two numbers that the script reads", '<p class="n" data-to="120" data-more="7">0</p>', "one.dataset.more"],
  ["a number that the script never reads", '<p class="n" data-product="12">0</p>', ""],
  ["one row of the list is written in another way", '<p class="n" data-to="120">0</p><p class="n" data-to="1200">1.2k</p>', "one.dataset.to"],
])("a number that is not clearly the target stays as it was pasted: %s", (_, tags, read) => {
  const { paste, source } = pasted(`<section>${tags}</section><script>document.querySelectorAll(".n").forEach(one => { one.textContent = 1; ${read}; ${read && "one.dataset.to"} })</script>`)
  expect(paste).toContain(">0<")
  expect(source).not.toContain("counters")
})

test.each([
  ["the same text in every tag", "toggle(this)", "toggle(this)", "const toggle = button => button.nextSibling.classList.toggle('open')"],
  ["a number that counts", "toggle(1)", "toggle(2)", "const toggle = n => document.getElementById(`answer-${n}`).classList.toggle('open')"],
  ["a number in a text, and a return", "return toggle(event, 'answer-1')", "return toggle(event, 'answer-2')", "const toggle = (event, id) => { document.getElementById(id).classList.toggle('open'); return false }"],
])("a question that the site owner adds opens too: %s", async (_, first, second, code) => {
  const row = (act: string, n: number) => `<div><button onclick="${act}">Question</button><p id="answer-${n}">Answer</p></div>`
  const { paste, Page } = pasted(`<section>${row(first, 1)}${row(second, 2)}</section><script>${code}</script>`)
  const added = /<div><div(?:(?!<div>).)*<\/div>(?=<\/section>)/.exec(paste)![0]
  const { container } = render(<Page change={text => text.replace(added, added + added)} />)
  await settle()
  const buttons = [...container.querySelectorAll("button")]
  expect(buttons).toHaveLength(3)
  for (const [i, button] of buttons.entries()) {
    button.click()
    expect([...container.querySelectorAll("p")].map(answer => answer.classList.contains("open"))).toEqual(buttons.map((_, j) => j <= i))
  }
})

test("tags that do different things each keep their own", async () => {
  const { source } = pasted(`<section><button onclick="buy(499)">One</button><button onclick="buy(899)">Two</button><p onclick="show('red')">Red</p><p onclick="show('blue')">Blue</p></section>`)
  for (const act of ["buy(499)", "buy(899)", "show('red')", "show('blue')"]) expect(source).toContain(`    ${act}\n`)
  expect(source).toContain('document.querySelectorAll(".js-1")[1]?.addEventListener("click", function (event) {\n    buy(899)\n')
})

test("a lookup that the menu and another block answer gives the menu only", async () => {
  const seen: unknown[] = [], texts = (found: Iterable<Element>) => [...found].map(({ textContent }) => textContent)
  const Marker = script(({ document }) => {
    const links = document.querySelectorAll("nav a")
    links.forEach(link => link.classList.add("active"))
    seen.push(texts(links), links.item(0)?.textContent, texts(document.getElementsByClassName("link big")), texts(document.getElementsByTagName("a")), document.querySelector(".late")?.textContent, document.getElementById("same")?.textContent)
  })
  const links = (name: string) => <nav><a className="big link" href="#top">{name}</a></nav>
  const { container } = render(<>{links("Menu")}<Block name="other">{links("Other")}<p className="late" id="same">Other</p></Block><Block><Marker>{drawn}</Marker></Block><p className="late" id="same">Footer</p></>)
  await settle()
  expect(seen).toEqual([["Menu"], "Menu", ["Menu"], ["Menu"], "Footer", "Footer"])
  expect(texts(container.querySelectorAll(".active"))).toEqual(["Menu"])
})

const question = { primary: group({ words: richText({ contract: "title", heading: { role: "itemTitle", level: 3 } }), arrow: icon() }) }
const chosen = (level: number) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Is it free?" }] }] })
/** `<h3 id="head"><button>Is it free? <svg/></button></h3>` as AI draws it: the title field writes the heading, so it stands in the control. `alone`: without an icon, the title is the control. */
function asked(words: string, tag: string, alone = false, isEdited = false) {
  const fields = bindBlockFields(question, { primary: { words, arrow: "" } }), title = (look: string) => <RichText fields={fields} fieldPath="primary.words" className={look} />
  return render(withWiring(
    <div className="js-1">{alone ? title("js-2 p-4") : <span className="js-2 p-4"><span className="gap">{title("text-lg")}</span><KitIcon fields={fields} fieldPath="primary.arrow" place="pasted" /></span>}</div>,
    { "js-1": [{ attributes: { id: "head" } }], "js-2": [{ tag, attributes: { "aria-expanded": "false", "aria-controls": "body" } }] }, isEdited)).container
}
test.each([
  ["a button with words and an icon", "button", false, "Is it free?", "h3"],
  ["a link with words and an icon", "a", false, "Is it free?", "h3"],
  ["a button with words only", "button", true, "Is it free?", "h3"],
  ["a heading that the site owner chose", "button", false, chosen(5), "h5"],
])("a heading stands around its control: %s", (_, tag, alone, words, heading) => {
  const container = asked(words, tag, alone)
  expect(container.querySelectorAll("h1, h2, h3, h4, h5, h6")).toHaveLength(1)
  expect(container.querySelector(`.js-1#head > ${heading} > ${tag}.js-2.p-4[aria-controls=body]`)!.textContent).toBe("Is it free?")
  expect(container.querySelectorAll(tag)).toHaveLength(1)
})

test("the heading goes around the button only when it has words and a visitor sees it", () => {
  expect(asked("Is it free?", "button").querySelectorAll(".js-1 > h3 > button")).toHaveLength(1)
  expect(asked("", "button").querySelectorAll(".js-1 > button")).toHaveLength(1)
  const edited = asked("Is it free?", "button", false, true)
  expect(edited.querySelector(".js-1 > span.js-2 h3.text-lg")!.textContent).toBe("Is it free?")
  expect(edited.querySelector("button")).toBeNull()
})
