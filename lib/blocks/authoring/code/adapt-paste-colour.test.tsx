import { createRequire } from "node:module"
import { resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, describe, expect, it } from "vitest"
import { bindBlockFields, RichText } from "@/components/block-kit"
import { group, richText } from "@/convex/lib/blocks/primitives"
import { stylesheetText } from "@/test-utils/stylesheets"
import { adaptPaste } from "./adapt-paste"

// jsdom applies no cascade layers. So this test finds the winning rule itself, by layer, weight and order,
// in the site's compiled stylesheet, and follows `var()`, `currentColor` and inheritance. It is not a browser.
const postcss = createRequire(createRequire(resolve("package.json")).resolve("@tailwindcss/postcss"))("postcss")
type Node = { type: string; name?: string; params?: string; parent?: Node }
type Rule = { layer: number; selector: string; prop: string; value: string; important: boolean; screens: string[] }
const css = stylesheetText("app/site.css")
const layers = /^@layer ([^{;]+);$/m.exec(css)![1]!.split(", ")

async function compile(own: string, classes = ""): Promise<Rule[]> {
  const { root } = await postcss([tailwind({ base: process.cwd(), optimize: { minify: false } })]).process(
    `${css}\n@source inline("text-gray-900 text-white bg-black bg-white text-sm text-lg ${classes}");\n@layer site-blocks {\n${own}}`, { from: resolve("app/globals.css") })
  const rules: Rule[] = []
  root.walkDecls(/^(?:color|font-size|line-height|background-color|border-.*color|--.+)$/, (decl: { prop: string; value: string; important?: boolean; parent: Node & { selectors?: string[] } }) => {
    let layer = layers.length
    const screens: string[] = []
    for (let host: Node | undefined = decl.parent.parent; host; host = host.parent) {
      if (host.name === "media") {
        if (!/^(?:not all and )?\(min-width: [\d.]+rem\)$/.test(host.params!)) return
        screens.push(host.params!)
      }
      if (host.name === "layer") layer = layers.indexOf(host.params!)
    }
    for (const selector of decl.parent.selectors ?? []) rules.push({ layer, selector, prop: decl.prop, value: decl.value, important: !!decl.important, screens })
  })
  return rules
}

/** Ids, then classes, attributes and states, then tags. `:where()` weighs nothing. */
function weight(selector: string) {
  let bare = selector
  for (let was = ""; was !== bare;) [was, bare] = [bare, bare.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "")]
  const count = (pattern: RegExp) => bare.match(pattern)?.length ?? 0
  return count(/(?<!\\)#[\w-]+/g) * 1e4 + count(/\.(?:\\.|[\w-])+|\[[^\]]*\]|(?<!:):(?!is\b|not\b)[\w-]+/g) * 100 + count(/(?:^|[\s>+~(])[a-z][\w-]*|::[\w-]+/g)
}

/** Whether a rule of Tailwind counts on a screen of this width. */
const fits = (screen: string, width: number) => {
  const [, limit] = /([\d.]+)rem/.exec(screen)!
  return screen.startsWith("not ") ? width < Number(limit) * 16 : width >= Number(limit) * 16
}

/** `width`: a screen in pixels; without it, only the rules for each screen count. An `!important` turns the layers round. */
function cascade(all: Rule[], width?: number) {
  const rules = all.filter(({ screens }) => screens.every((screen) => width !== undefined && fits(screen, width)))
  /** `part`: a pseudo-element, such as `::marker`. */
  const won = (element: Element, prop: string, part = "") => rules.map((rule, order) => ({ ...rule, order })).filter(({ selector, prop: name }) =>
    name === prop && (part ? selector.endsWith(part) : !selector.includes("::")) && element.matches(part ? selector.slice(0, -part.length) : selector))
    .sort((a, b) => Number(a.important) - Number(b.important) || (a.important ? b.layer - a.layer : a.layer - b.layer) || weight(a.selector) - weight(b.selector) || a.order - b.order).at(-1)?.value
  const variable = (element: Element | null, name: string): string | undefined => element ? won(element, name) ?? variable(element.parentElement, name) : undefined
  const settle = (element: Element, value: string): string => {
    const [, name] = /^var\((--[\w-]+)\)$/.exec(value) ?? []
    return name ? settle(element, variable(element, name)!) : value
  }
  const color = (element: Element, part = ""): string => {
    const value = settle(element, won(element, "color", part) ?? "inherit")
    if (!/^(?:currentcolor|inherit)$/i.test(value)) return value
    return part ? color(element) : element.parentElement ? color(element.parentElement) : "canvastext"
  }
  /** The size or the line height as written, that of the closest tag that sets one. */
  const written = (element: Element, prop: string): string => {
    const value = won(element, prop) ?? "inherit"
    return value === "inherit" ? written(element.parentElement!, prop) : value
  }
  return { color, written, background: (element: Element) => settle(element, won(element, "background-color") ?? "transparent") }
}

const words = (text: string, bold = false) => ({ type: "text", text, ...(bold && { marks: [{ type: "bold" }] }) })
const line = (...content: object[]) => ({ type: "paragraph", content })
const list = { type: "bulletList", content: [{ type: "listItem", content: [line(words("Lunch"))] }] }
const basic = [line(words("By "), words("fast", true), words(" boat")), list]
const full = [{ type: "heading", attrs: { level: 3 }, content: [words("Trips")] }, ...basic, { type: "codeBlock", content: [words("book()")] }]
const descriptor = { primary: group({ basic: richText({ profile: "basic" }), full: richText({ profile: "full" }) }) }
const fields = bindBlockFields(descriptor, { primary: {
  basic: JSON.stringify({ type: "doc", content: basic }), full: JSON.stringify({ type: "doc", content: full }) } })

function draw(profile: "basic" | "full", around: string, dark: boolean, classes = "mt-4") {
  document.documentElement.className = dark ? "dark" : ""
  document.body.innerHTML = `<div data-public-ui><div data-block="trips"><section class="contain-paint"><div id="around" class="${around}">${
    renderToStaticMarkup(<RichText fields={fields} fieldPath={`primary.${profile}`} className={classes} />)}</div></section></div></div>`
  return document.getElementById("around")!
}

let withFile: Rule[]
let without: Rule[]
beforeAll(async () => {
  const { styleSource } = adaptPaste({ type: "trips", body: "<section></section>" })
  ;[withFile, without] = [await compile(styleSource), await compile("")]
}, 60_000)

it.each(["text-sm", "text-lg"])("a long text has the size and the line height of %s around it (modals 5)", size => {
  const host = draw("full", size, false)
  const lines = [...host.querySelectorAll("p")]
  const [now, before] = [cascade(withFile), cascade(without)]
  expect(now.written(host, "font-size")).toBe(`var(--${size})`)
  for (const prop of ["font-size", "line-height"]) {
    expect(lines.map(line => now.written(line, prop))).toEqual(lines.map(() => now.written(host, prop)))
    expect(before.written(lines[0]!, prop)).not.toBe(now.written(host, prop))
  }
  // A heading that the site owner types stays larger than the text.
  expect(now.written(host.querySelector("h3")!, "font-size")).toMatch(/em$/)
})

// The pick in the Block editor for a formatted text: the classes that it writes, in the CSS of the browser.
describe("the size, the line height and the colour of a pick reach the words", () => {
  const picked = "lg:[&>.prose]:text-[14px]! lg:[&>.prose]:leading-[1.6]! md:max-lg:[&>.prose]:text-[13px]! max-md:[&>.prose]:text-[12px]! rich:text-[#123456] dark:rich:text-white"
  let pasted: Rule[]
  let plain: Rule[]
  beforeAll(async () => {
    const { styleSource } = adaptPaste({ type: "trips", body: "<section></section>" })
    const list = `${picked} prose prose-sm prose-stone text-body text-on-surface-muted`
    ;[pasted, plain] = [await compile(styleSource, list), await compile("", list)]
  }, 60_000)

  it.each([
    ["From code", () => pasted, "", "mt-4"],
    ["From code, with `prose prose-sm` in the paste", () => pasted, "prose prose-sm prose-stone", ""],
    ["written by hand", () => plain, "", "mt-4 text-sm"],
    ["supplied", () => plain, "", "text-body text-on-surface-muted"],
  ] as const)("%s", (_name, rules, around, classes) => {
    const parts = (host: Element) => [...host.querySelectorAll("p, h3, strong, li")]
    for (const dark of [false, true]) {
      const was = draw("full", around, dark, classes)
      const code = cascade(rules(), 1200).color(was.querySelector("pre code")!)
      const host = draw("full", around, dark, `${classes} ${picked}`)
      const colour = dark ? "#fff" : "#123456"
      const { color } = cascade(rules(), 1200)
      expect(new Set(parts(host).map((part) => color(part)))).toEqual(new Set([colour]))
      expect(color(host.querySelector("li")!, "::marker")).toBe(colour)
      expect(color(host.querySelector("pre code")!)).toBe(code)
      const paragraph = host.querySelector("p")!
      expect([390, 800, 1200].map((width) => cascade(rules(), width).written(paragraph, "font-size"))).toEqual(["12px", "13px", "14px"])
      expect(cascade(rules(), 1200).written(paragraph, "line-height")).toBe("1.6")
      expect(cascade(rules(), 800).written(paragraph, "line-height")).not.toBe("1.6")
      // A heading of the text follows the size.
      expect(cascade(rules(), 1200).written(host.querySelector("h3")!, "font-size")).toMatch(/em$/)
    }
  })

  it("a formatted text that is open for typing has the size that it has when it is closed", () => {
    const host = draw("basic", "", false, "mt-4 " + picked)
    const prose = host.querySelector(".prose")!
    const typing = prose.cloneNode(true) as Element
    typing.setAttribute("data-preview-inline-editor", "")
    prose.replaceChildren(typing)
    const { written } = cascade(plain, 1200)
    for (const prop of ["font-size", "line-height"]) expect(written(typing.querySelector("p")!, prop)).toBe(prop === "font-size" ? "14px" : "1.6")
  })
})

it("a pasted `prose-sm` with a grey of its own keeps its size and its grey", async () => {
  const { styleSource } = adaptPaste({ type: "trips", body: "<section></section>" })
  const { color, written } = cascade(await compile(styleSource, "prose prose-sm prose-stone text-[#6B6860]"))
  const host = draw("basic", "prose prose-sm prose-stone text-[#6B6860]", false)
  for (const words of host.querySelectorAll("p, strong, li")) {
    expect([color(words), written(words, "font-size"), written(words, "line-height")]).toEqual(["#6b6860", ".875rem", "1.71429"])
  }
}, 60_000)

describe("a long text has the colour of the pasted HTML around it", () => {
  const gray = "oklch(21% .034 264.665)"
  describe.each([["dark text", "text-gray-900", gray, gray], ["light text", "text-white bg-black", "#fff", "#fff"],
    ["no colour", "", "oklch(14.5% 0 0)", "oklch(98.5% 0 0)"]])("%s", (_name, around, light, dark) => {
    it.each([["basic", false], ["basic", true], ["full", false], ["full", true]] as const)("%s, dark site: %s", (profile, isDark) => {
      const host = draw(profile, around, isDark)
      const { color } = cascade(withFile)
      expect(color(host)).toBe(isDark ? dark : light)
      const parts = [...host.querySelectorAll("p, h1, h2, h3, h4, strong, li")]
      expect(new Set(parts.map(({ tagName }) => tagName.replace(/\d/, "")))).toEqual(new Set(["P", "STRONG", "LI", ...(profile === "full" ? ["H"] : [])]))
      expect(new Set(parts.map(part => color(part)))).toEqual(new Set([color(host)]))
      expect(color(host.querySelector("li")!, "::marker")).toBe(color(host))
      // Without the rule, the text style of FormulaCMS decides: the same HTML has other colours.
      const own = cascade(without)
      for (const part of parts.filter(({ tagName }) => tagName === "P")) expect(own.color(part)).not.toBe(color(host))
      expect(own.color(host.querySelector("li")!, "::marker")).not.toBe(color(host))
    })
  })

  // The starter does not ship lib/design-system/color.ts. All the colours here are neutral, so one number is enough.
  /** The light of a neutral colour, from 0 to 1. */
  function light(value: string) {
    const [, percent] = /^oklch\((\S+)% 0 (?:0|none)\)$/.exec(value) ?? []
    if (percent) return (Number(percent) / 100) ** 3
    if (value === "#fff" || value === "#000") return value === "#fff" ? 1 : 0
    throw new Error(`not a neutral colour: ${value}`)
  }
  /** Black that covers `under` in part, as a browser mixes it: in the written values, not in the light. */
  function onTop(value: string, under: string) {
    const digits = /^#(?:000(.)|000000(..))$/.exec(value)
    if (!digits) return light(value)
    const [was, alpha] = [light(under), Number.parseInt(digits[2] ?? digits[1]!.repeat(2), 16) / 255]
    const written = (was <= 0.0031308 ? was * 12.92 : 1.055 * was ** (1 / 2.4) - 0.055) * (1 - alpha)
    return written <= 0.04045 ? written / 12.92 : ((written + 0.055) / 1.055) ** 2.4
  }
  const contrast = (letters: string, background: number) => {
    const [dark, bright] = [light(letters), background].sort((a, b) => a - b)
    return (bright! + 0.05) / (dark! + 0.05)
  }
  // The page itself: --background in app/globals.css, which app/site.css loads.
  const page = { light: "oklch(100% 0 0)", dark: "oklch(14.5% 0 0)" }
  it.each([["a white card", "bg-white text-gray-900", "#fff"], ["a dark card", "bg-black text-white", "#000"], ["no card", "", undefined]] as const)(
    "a code sample keeps its letters and can be read on %s, in light and dark", (_name, around, card) => {
      for (const site of ["light", "dark"] as const) {
        const host = draw("full", around, site === "dark")
        const pre = host.querySelector("pre")!
        const [now, before] = [cascade(withFile), cascade(without)]
        const letters = now.color(pre.querySelector("code")!)
        expect([now.color(pre), letters]).toEqual([before.color(pre), before.color(pre.querySelector("code")!)])
        expect(contrast(letters, onTop(now.background(pre), card ?? page[site]))).toBeGreaterThanOrEqual(4.5)
        // Neutral-200 on neutral-800, then neutral-300 on black that covers four fifths.
        expect([letters, now.background(pre)]).toEqual(site === "light" ? ["oklch(92.2% 0 none)", "oklch(26.9% 0 none)"] : ["oklch(87% 0 none)", "#000c"])
        expect(now.background(host)).toBe(card ?? "transparent")
      }
    })

  it("without the rule, the code box of a text has the dark surface of the site and can be read on a white card too", () => {
    const pre = draw("full", "bg-white text-gray-900", true).querySelector("pre")!
    const { color, background } = cascade(without)
    expect(contrast(color(pre), onTop(background(pre), "#fff"))).toBeGreaterThanOrEqual(4.5)
  })
})
