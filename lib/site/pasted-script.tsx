import { useEffect, useRef, type ReactNode } from "react"
import { numberIn, styleLinks, type Counter } from "./with-script"

/** One library of a pasted script, from the address that stood in the paste. `script`: gives its names to the window. `module`: is imported.
 * `package`: one from npm. While it is not installed, the script does not start. */
type Library = { script: string; integrity?: string } | { module: string } | { package: string; load: () => Promise<unknown> }
type Start = (page: Record<string, unknown>, loaded: unknown[]) => unknown

const loads = new Map<string, Promise<unknown>>()

/** Loads a library once for the page, however many blocks ask for it. The next visit tries a failed address again. */
function load(library: Library): Promise<unknown> {
  const address = "module" in library ? library.module : "package" in library ? library.package : library.script
  const known = loads.get(address)
  if (known) return known
  const loading: Promise<unknown> = "package" in library ? Promise.resolve().then(library.load) : "module" in library ? import(/* turbopackIgnore: true */ /* webpackIgnore: true */ library.module) : new Promise((done, failed) => {
    const tag = Object.assign(document.createElement("script"), { src: library.script, async: false, onload: done, onerror: () => { tag.remove(); failed(new Error(`${library.script} did not load.`)) } })
    if (library.integrity) Object.assign(tag, { integrity: library.integrity, crossOrigin: "anonymous" })
    document.head.append(tag)
  })
  loads.set(address, loading)
  loading.catch(() => loads.delete(address))
  return loading
}

const finders = ["querySelector", "querySelectorAll", "getElementById", "getElementsByClassName", "getElementsByTagName", "getElementsByName"] as const
const listed = (found: unknown) => found instanceof Element ? [found] : [...(found as Iterable<Element> | null) ?? []]
const attribute = (name: string, given: string) => `[${name}=${JSON.stringify(given)}]`
/** What each lookup means as a selector, to look again without the other blocks. */
const selectors: Record<(typeof finders)[number], (given: string) => string> = {
  querySelector: given => given, querySelectorAll: given => given, getElementsByTagName: given => given,
  getElementById: given => attribute("id", given), getElementsByName: given => attribute("name", given),
  getElementsByClassName: given => given.trim().split(/\s+/).map(name => attribute("class~", name)).join(""),
}

/** The lookups of the document, but in one block. What is not there is looked up in the page, never in another block. */
function lookups(block: Element, real: Document) {
  const inBlock: Record<string, (given: string) => unknown> = {
    querySelector: given => block.querySelector(given),
    querySelectorAll: given => block.querySelectorAll(given),
    getElementById: given => [...block.querySelectorAll("[id]")].find(({ id }) => id === given) ?? null,
    getElementsByClassName: given => block.getElementsByClassName(given),
    getElementsByTagName: given => block.getElementsByTagName(given),
    getElementsByName: given => block.querySelectorAll(`[name="${CSS.escape(given)}"]`),
  }
  return Object.fromEntries(finders.map(name => [name, (given: string) => {
    const own = inBlock[name]!(given)
    if (listed(own).length) return own
    const other: unknown = Reflect.apply(Document.prototype[name], real, [given])
    if (!listed(other).some(element => element.closest("[data-block]"))) return other
    const find = name === "querySelector" || name === "getElementById" ? "querySelector" : "querySelectorAll"
    return Reflect.apply(Document.prototype[find], real, [`:is(${selectors[name](String(given))}):not([data-block], [data-block] *)`])
  }]))
}

/** Runs `task` while the real document looks only in this block: a library that gets ".card" as text finds only this copy.
 * Nothing else of the page can run in between, and the lookups of the page are back also when the task fails. */
function whileLookingIn(own: Record<string, unknown>, real: Document, task: () => unknown) {
  const before = finders.map(name => [name, Object.getOwnPropertyDescriptor(real, name)] as const)
  try {
    for (const name of finders) Object.defineProperty(real, name, { value: own[name], configurable: true, writable: true })
    return task()
  } finally {
    for (const [name, was] of before) {
      if (was) Object.defineProperty(real, name, was)
      else Reflect.deleteProperty(real, name)
    }
  }
}

/** Gives the script the numbers that stand as text in the block, and the start that it found in the paste. The answer puts the texts back. */
function setCounters(block: Element, counters: readonly Counter[]) {
  const back = counters.flatMap(({ mark, number, from }) => [...block.querySelectorAll(`.${mark}`)].map(counter => {
    const text = counter.textContent, shown = numberIn(text), given = counter.getAttribute(number)
    if (shown && given !== null) {
      if (numberIn(given)?.value !== shown.value) counter.setAttribute(number, String(shown.value))
      if (from !== undefined) counter.textContent = from && text.replace(shown.written, from)
    }
    return () => { if (from !== undefined) counter.textContent = text }
  }))
  return () => back.forEach(run => run())
}

type Listener = EventListenerOrEventListenerObject
const hear = (target: EventTarget, listener: Listener, event: Event) => typeof listener === "function" ? listener.call(target, event) : listener.handleEvent(event)

/** Starts the pasted script for one copy of a block. The answer stops what it left on the page: listeners, timers and frames. */
export function startScript(block: HTMLElement, start: Start, libraries: readonly Library[] = [], counters: readonly Counter[] = []): () => void {
  const real = block.ownerDocument, view = real.defaultView!, ended = new AbortController(), { signal } = ended
  const own = lookups(block, real)
  /** What waits for the page to be ready. It is, so this runs at the end of the start. */
  const ready: (() => void)[] = []
  let isReady = false
  const whenReady = (run: () => unknown) => { if (isReady) whileLookingIn(own, real, run); else ready.push(run) }
  /** The document or the window as the script sees it. */
  const seen = <Target extends object>(target: Target, more: Record<string, unknown>) => new Proxy(target, {
    get(_, key) {
      if (typeof key === "string" && Object.hasOwn(more, key)) return more[key]
      const value: unknown = Reflect.get(target, key)
      // `window.window`, `self` and `document.defaultView`: jQuery compares them.
      if (value === view) return page.window
      // A class such as `window.Swiper` stays itself.
      return typeof value === "function" && !Object.hasOwn(value, "prototype") ? value.bind(target) : value
    },
    // jQuery notes its listeners on the window. The notes of one copy end with that copy.
    defineProperty(_, key, how) {
      if (typeof key !== "string" || !/^jQuery\d/.test(key)) return Reflect.defineProperty(target, key, how)
      more[key] = how.value
      return true
    },
    set(_, key, value) {
      if (typeof key === "string" && /^jQuery\d/.test(key)) { more[key] = value; return true }
      const [, type] = typeof key === "string" && typeof value === "function" ? /^on([a-z]+)$/.exec(key) ?? [] : []
      if (type) { listen(target as unknown as EventTarget)(type, value); return true }
      return Reflect.set(target, key, value)
    },
  })
  const listen = (target: EventTarget) => (type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions) => {
    if (!listener) return
    if (type === "DOMContentLoaded" || type === "load") return void ready.push(() => hear(target, listener, new Event(type)))
    // A click in another copy of the same block is not for this one.
    const heard = (event: Event) => {
      const copy = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-block]") : null
      if (!copy || copy === block || copy.dataset.block !== block.dataset.block) hear(target, listener, event)
    }
    heardAs.set(listener, [...heardAs.get(listener) ?? [], heard])
    target.addEventListener(type, heard, { ...(typeof options === "object" ? options : { capture: !!options }), signal })
  }
  const heardAs = new Map<Listener, Listener[]>()
  const unlisten = (target: EventTarget) => (type: string, listener: Listener, options?: boolean | EventListenerOptions) => {
    for (const heard of [listener, ...heardAs.get(listener) ?? []]) target.removeEventListener(type, heard, options)
  }
  const clock = (set: "setTimeout" | "setInterval" | "requestAnimationFrame", clear: "clearTimeout" | "clearInterval" | "cancelAnimationFrame") =>
    (...given: unknown[]) => {
      if (signal.aborted) return 0
      const id = Reflect.apply(view[set], view, given) as number
      signal.addEventListener("abort", () => view[clear](id), { once: true })
      return id
    }
  const shared = {
    setTimeout: clock("setTimeout", "clearTimeout"), setInterval: clock("setInterval", "clearInterval"),
    requestAnimationFrame: clock("requestAnimationFrame", "cancelAnimationFrame"),
  }
  // It would replace the whole page.
  const write = () => { throw new Error("document.write does not work in a block.") }
  const page: Record<string, unknown> = {
    ...shared, addEventListener: listen(view), removeEventListener: unlisten(view),
    document: seen(real, { ...own, addEventListener: listen(real), removeEventListener: unlisten(real), readyState: "complete", write, writeln: write }),
  }
  const ofWindow = { ...page }
  page.window = seen(view, ofWindow)
  /** jQuery for this copy: `$(".card")` finds only this copy, also in a later click, and `$(run)` runs at the end of the start. */
  const inThisCopy = (jQuery: (...given: unknown[]) => object) => {
    const own$: typeof jQuery = new Proxy(jQuery, {
      apply(_, self, given: unknown[]) {
        const [first] = given
        const later = (run: (this: unknown, $: unknown) => unknown) => { whenReady(() => run.call(page.document, own$)); return own$(page.document) }
        if (typeof first === "function") return later(first as Parameters<typeof later>[0])
        const found = whileLookingIn(own, real, () => Reflect.apply(jQuery, self, given)) as object
        return first === page.document ? Object.assign(found, { ready: later }) : found
      },
    })
    return own$
  }
  let stop: unknown, putTextsBack = () => {}
  // In development React starts an effect, stops it and starts it again. The first is stopped before this runs.
  Promise.resolve().then(() => signal.aborted ? [] : Promise.all(libraries.map(load))).then(loaded => {
    if (signal.aborted) return
    for (const name of ["$", "jQuery"]) {
      const library: unknown = Reflect.get(view, name)
      page[name] = typeof library === "function" && "fn" in library ? inThisCopy(library as never) : library
      if (library) Object.assign(ofWindow, { [name]: page[name] })
    }
    putTextsBack = setCounters(block, counters)
    const started = whileLookingIn(own, real, () => {
      const answer = start(page, loaded)
      for (const run of ready) run()
      isReady = true
      return answer
    })
    // A script that waits for something gives its answer later.
    return Promise.resolve(started).then(answer => {
      stop = answer
      if (signal.aborted) end()
    })
  }).catch((error: unknown) => {
    putTextsBack()
    console.error(`The script of the block "${block.dataset.block}" stopped.`, error)
  })
  const end = () => {
    ended.abort()
    if (typeof stop === "function") stop()
    stop = undefined
  }
  return end
}

/** The component that `script.js` beside a block exports. It draws the block as it is, and then starts the script in it.
 * `fonts` load also in an editor, where the script does not start.
 * `isScript`: the start of a pasted script takes the page; a block that only has fonts gives an empty one. */
export function pastedScript(start: Start, { libraries, styles = [], fonts = [], counters }: { libraries?: readonly Library[]; styles?: readonly string[]; fonts?: readonly string[]; counters?: readonly Counter[] } = {}) {
  return Object.assign(function BlockScript({ children }: { children: ReactNode }) {
    const end = useRef<HTMLSpanElement>(null)
    useEffect(() => {
      const block = end.current?.closest<HTMLElement>("[data-block]")
      if (block) return startScript(block, start, libraries, counters)
    }, [])
    return (
      <>
        {children}
        <span ref={end} hidden />
        {styleLinks([...styles, ...fonts])}
      </>
    )
  }, { fonts, isScript: start.length > 0 })
}
