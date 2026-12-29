// @vitest-environment node
import { blockProfile } from "@/test-utils/block-profile"
import { compile } from "tailwindcss"
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import { scanCss, type CssNode } from "@/lib/design-system/css-scan"
import { applyClassOperationBatch, hashTweakSource } from "./class-operations"
import type { StyleAxis } from "./map-target"
import { spacingScreenSizes, type SpacingScreen } from "./responsive-spacing"
import { emitScopedSpacingUtility, findExpectedSpacingUtility, operationGroup, scopedSpacingSuffix } from "./spacing-operation"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"

const file = "components/blocks/example.tsx"
const theme = "@theme { --spacing: 0.25rem; --breakpoint-sm: 40rem; --breakpoint-md: 48rem; --breakpoint-lg: 64rem; --breakpoint-xl: 80rem; }"
const customTheme = "@theme { --breakpoint-md: 800px; --breakpoint-lg: 1100px; }"
const source = (classes: string) => `export function Example(){return <section className="${classes}">Hi</section>}`
const classes = (input: string) => input.match(/className="([^"]*)"/)![1].split(/\s+/)
type Change = [SpacingScreen, StyleAxis, string | null]

function apply(input: string, changes: Change[], css = theme) {
  const entry = enumerateTweakLocations(input, file)[0]
  return applyClassOperationBatch({
    source: input,
    file,
    screenSizes: spacingScreenSizes(css),
    operations: changes.map(([scope, axis, value]) => {
      const expected = findExpectedSpacingUtility(classes(input), axis, scope)
      const common = { target: entry.loc, tag: entry.tag, scope, group: operationGroup(axis), sourceHash: hashTweakSource(input) }
      if (value === null) {
        if (!expected) throw new Error("The fixture needs a saved utility to remove.")
        return { ...common, kind: "class.remove", expected, postcondition: { kind: "class-absent" } }
      }
      const next = emitScopedSpacingUtility(axis, value, scope)
      return { ...common, kind: "class.replace", expected, next, postcondition: { kind: "class-token", value: next } }
    }),
  })
}

function save(input: string, changes: Change[], css = theme) {
  const result = apply(input, changes, css)
  expect(result.ok, JSON.stringify(result)).toBe(true)
  if (!result.ok) throw new Error(result.error)
  return result.source
}

const propertyNames = {
  left: ["padding", "padding-inline", "padding-left"],
  right: ["padding", "padding-inline", "padding-right"],
  top: ["margin", "margin-block", "margin-top"],
  column: ["gap", "column-gap"],
  row: ["gap", "row-gap"],
  size: ["font-size"],
  line: ["line-height"],
  borderTop: ["border-width", "border-block-width", "border-top-width"],
  borderLeft: ["border-width", "border-inline-width", "border-left-width"],
}
type Side = keyof typeof propertyNames

// Resolve just the declarations generated for these static fixture classes.
// Text sides give the declared value as it is written.
// A `@container` rule applies when `containerWidth` (default: the window width) meets its condition.
function valueAt(css: CssNode[], width: number, side: Side, containerWidth = width) {
  let winner: { priority: number; specificity: number; value: number | string } = { priority: -Infinity, specificity: -1, value: 0 }
  const layers: string[] = []
  function visit(nodes: CssNode[], specificity: number, layer = Infinity) {
    for (const node of nodes) {
      if (node.kind === "rule") {
        // `[&&&]` compiles to the class written three times; `\.` and `\:` are part of a name.
        if (node.selector.startsWith(".")) visit(node.children, node.selector.match(/(?<!\\)[.:]/g)!.length, layer)
        else if (node.selector === "&&&") visit(node.children, specificity * 3, layer)
        else if (node.selector === "&:first-child") visit(node.children, specificity + 1, layer)
      } else if (node.kind === "at-statement" && node.name === "layer") {
        layers.push(...node.params.split(",").map(name => name.trim()))
      } else if (node.kind === "at-block" && node.name === "layer") {
        if (!layers.includes(node.params)) layers.push(node.params)
        visit(node.children, specificity, layers.indexOf(node.params))
      } else if (node.kind === "at-block" && node.name === "media") {
        const condition = /^\(width\s*(>=|<)\s*(\d+(?:\.\d+)?)(px|rem)\)$/.exec(node.params)
        if (!condition) throw new Error(`Unexpected fixture media condition: ${node.params}`)
        const boundary = Number(condition[2]) * (condition[3] === "rem" ? 16 : 1)
        if (condition[1] === ">=" ? width >= boundary : width < boundary) visit(node.children, specificity, layer)
      } else if (node.kind === "at-block" && node.name === "container") {
        const condition = /^\(width\s*(>=|<)\s*(\d+(?:\.\d+)?)(px|rem)\)$/.exec(node.params)
        if (!condition) throw new Error(`Unexpected fixture container condition: ${node.params}`)
        const boundary = Number(condition[2]) * (condition[3] === "rem" ? 16 : 1)
        if (condition[1] === ">=" ? containerWidth >= boundary : containerWidth < boundary) visit(node.children, specificity, layer)
      } else if (node.kind === "declaration" && specificity >= 0 && propertyNames[side].includes(node.property)) {
        const layerOrder = layer === Infinity ? layers.length : layer
        const priority = node.important ? 1000 - layerOrder : layerOrder
        if (priority < winner.priority || (priority === winner.priority && specificity < winner.specificity)) continue
        if (side === "size" || side === "line") {
          winner = { priority, specificity, value: node.value }
          continue
        }
        const term = node.value.replace(/^calc\((.+)\)$/, "$1").replace("var(--spacing)", "4")
        const factors = term.split("*").map(factor => Number(factor.trim().replace(/px$/, "")))
        if (factors.some(Number.isNaN)) throw new Error(`Unexpected fixture spacing value: ${node.value}`)
        winner = { priority, specificity, value: factors.reduce((a, b) => a * b, 1) }
      }
    }
  }
  visit(css, -1)
  return winner.value
}

/** `page` holds the classes of the other blocks on the page: one style sheet serves them all. */
async function computed(input: string, widths: number[], side: Side, css = theme, page = "") {
  const compiler = await compile(`${css}\n@tailwind utilities;`)
  const own = classes(input)
  const output = compiler.build([...own, ...page.split(" ").filter(Boolean)])
  expect(output).not.toContain("!important")
  // The section takes only the rules of its own classes.
  const matching = (nodes: CssNode[]): CssNode[] => nodes.flatMap((node): CssNode[] => {
    const name = node.kind === "rule" && /^\.((?:\\.|[\w-])+)/.exec(node.selector)?.[1].replace(/\\(.)/g, "$1")
    if (name) return own.includes(name) ? [node] : []
    return "children" in node ? [{ ...node, children: matching(node.children) }] : [node]
  })
  const nodes = matching(scanCss(output).nodes)
  return widths.map(width => valueAt(nodes, width, side))
}

const widths = [390, 767, 768, 769, 1023, 1024, 1025, 1280, 1536]

describe("a saved side changes only its range in the compiled Tailwind CSS", () => {
  test.each([
    { base: "p-4", scope: "mobile", want: [40, 40, 16, 16, 16, 16, 16, 16, 16] },
    { base: "px-4 md:px-8", scope: "tablet", want: [16, 16, 40, 40, 40, 32, 32, 32, 32] },
    { base: "p-4 max-sm:px-2 sm:pl-6 md:px-8 xl:pl-12", scope: "desktop", want: [8, 24, 32, 32, 32, 40, 40, 40, 40] },
  ] as const)("$scope overrides $base and preserves the other side", async ({ base, scope, want }) => {
    const before = source(`rounded ${base}`)
    const after = save(before, [[scope, "pl", "10"]])
    expect(classes(after).slice(0, -1)).toEqual(classes(before))
    expect(await computed(after, widths, "left")).toEqual(want)
    expect(await computed(after, widths, "right")).toEqual(await computed(before, widths, "right"))
  })

  test.each([["tablet", "desktop"], ["desktop", "tablet"]] as const)(
    "composes separate %s and %s saves, repeated edits and targeted reset",
    async (first, second) => {
      const before = source("px-4 md:px-8")
      const change = (scope: SpacingScreen): Change => [scope, "pl", scope === "tablet" ? "10" : "6"]
      const once = save(before, [change(first)])
      const twice = save(once, [change(second)])
      expect(await computed(twice, widths, "left")).toEqual([16, 16, 40, 40, 40, 24, 24, 24, 24])
      const replaced = save(twice, [["tablet", "pl", "12"]])
      expect(classes(replaced)).toHaveLength(classes(twice).length)
      expect(await computed(replaced, widths, "left")).toEqual([16, 16, 48, 48, 48, 24, 24, 24, 24])
      const reset = save(replaced, [["tablet", "pl", null]])
      expect(await computed(reset, widths, "left")).toEqual([16, 16, 32, 32, 32, 24, 24, 24, 24])
      expect(save(reset, [["desktop", "pl", null]])).toBe(before)
    }
  )

  test("edits negative margin and both gap axes with px breakpoints and rem overlaps", async () => {
    const css = `${theme}\n${customTheme}`
    const before = source("m-4 lg:mt-8 gap-3 sm:gap-5 xl:gap-x-8")
    const after = save(before, [["tablet", "mt", "-4"], ["desktop", "gap-x", "6"], ["desktop", "gap-y", "10"]], css)
    const boundaries = [799, 800, 801, 1099, 1100, 1101, 1536]
    expect(await computed(after, boundaries, "top", css)).toEqual([16, -16, -16, -16, 32, 32, 32])
    expect(await computed(after, boundaries, "column", css)).toEqual([20, 20, 20, 20, 24, 24, 24])
    expect(await computed(after, boundaries, "row", css)).toEqual([20, 20, 20, 20, 40, 40, 40])
  })

  test("overrides the shipped heading's first-child margin only in the edited range", async () => {
    const before = source("mt-6 first:mt-0")
    const after = save(before, [["tablet", "mt", "10"]])
    expect(await computed(after, widths, "top")).toEqual([0, 0, 40, 40, 40, 0, 0, 0, 0])
  })

  // The Hero lays out by its own width, so its classes are container variants.
  test("accepts and beats a container-width variant such as the Hero's @min-[44.0625rem]:px-8", async () => {
    const before = source("px-4 @min-[44.0625rem]:px-8 @min-[60.0625rem]:py-24")
    const after = save(before, [["mobile", "pl", "2"], ["tablet", "pl", "10"], ["desktop", "pl", "6"]])
    expect(await computed(after, [390, 767, 768, 1023, 1024, 1536], "left")).toEqual([8, 8, 40, 40, 24, 24])
    expect(await computed(after, [390, 767, 768, 1023, 1024, 1536], "right")).toEqual([16, 32, 32, 32, 32, 32])
  })

  test("refuses a container-width variant combined with another state class", () => {
    for (const token of ["@min-[44rem]:[&.featured]:px-8", "@min-[44rem]:hover:focus:px-8", "@min-[44rem]:px-8!"]) {
      expect(apply(source(`px-4 ${token}`), [["tablet", "pl", "10"]]), token).toMatchObject({ ok: false, code: "unsafe-spacing" })
    }
  })

  // A container can be wider than the window, so a forced container rule can apply at any screen width.
  test.each(["@min-[1024px]:px-8!", "@min-[64rem]:px-8!"])(
    "refuses a mobile edit beside the forced container rule %s, which can apply at any screen width",
    (token) => {
      for (const axis of ["pl", "px"] as const) {
        expect(apply(source(`px-4 ${token}`), [["mobile", axis, "2"]]), axis).toMatchObject({ ok: false, code: "unsafe-spacing" })
      }
    }
  )

  test.each(["[&.featured]:px-8", "md:px-8!", "[padding-left:32px]"])(
    "refuses an unsafe competing rule in the whole batch before persisting any side (%s)",
    (token) => {
      const result = apply(source(`px-4 ${token}`), [["tablet", "mt", "6"], ["tablet", "pl", "10"]])
      expect(result).toMatchObject({ ok: false, code: "unsafe-spacing" })
      expect(result).not.toHaveProperty("source")
    }
  )
})

describe("the width of a border on one side", () => {
  test.each([
    { base: "border-l border-background/15", scope: "tablet", left: [1, 1, 3, 3, 3, 1, 1, 1, 1], top: 0 },
    { base: "border border-gray-200 dark:border-gray-700 hover:border-primary", scope: "desktop", left: [1, 1, 1, 1, 1, 3, 3, 3, 3], top: 1 },
    { base: "md:border-2 border-dashed", scope: "mobile", left: [3, 3, 2, 2, 2, 2, 2, 2, 2], top: undefined },
    { base: "border-x-4 xl:border-l-0", scope: "desktop", left: [4, 4, 4, 4, 4, 3, 3, 3, 3], top: 0 },
  ] as const)("$base takes it on $scope alone, and the other sides stay", async ({ base, scope, left, top }) => {
    const before = source(base)
    const after = save(before, [[scope, "border-l", "0.75"]])
    expect(await computed(after, widths, "borderLeft")).toEqual(left)
    expect(await computed(after, widths, "borderTop")).toEqual(await computed(before, widths, "borderTop"))
    if (top !== undefined) expect(await computed(after, widths, "borderTop")).toEqual(widths.map(() => top))
    expect(save(after, [[scope, "border-l", null]])).toBe(before)
  })

  test.each(["dark:border-2", "hover:border-l-4", "border-2!", "[border-left:2px_solid]"])(
    "is refused beside %s, which it would hide or could not change",
    (token) => expect(apply(source(`border ${token}`), [["desktop", "border-l", "0.75"]])).toMatchObject({ ok: false, code: "unsafe-spacing" })
  )

  test("is one exact class: a whole number of px for one side", () => {
    expect(scopedSpacingSuffix("lg:[&&&]:border-l-[3px]", "border-l", "desktop")).toBe("0.75")
    for (const token of ["border-l-[3px]", "lg:border-l-[3px]", "lg:[&&&]:border-l-3", "lg:[&&&]:border-l-[1.5px]", "lg:[&&&]:border-l-[3rem]", "lg:[&&&]:-border-l-[3px]", "lg:[&&&]:border-[3px]"])
      expect(scopedSpacingSuffix(token, "border-l", "desktop"), token).toBeNull()
  })
})

test("compiled block spacing wins over earlier normal rules and yields to owner important rules", async () => {
  const before = source("host")
  const after = save(before, [["desktop", "pl", "10"]])
  const normal = `
    ${theme}
    @layer base, utilities;
    @layer base {
      .host { padding-left: 16px; }
      .host { padding-left: 24px; }
    }
    @layer utilities { @tailwind utilities; }
  `
  const compiler = await compile(normal)
  const result = compiler.build(classes(after))
  expect(result).not.toContain("!important")
  expect([768, 1024].map(width => valueAt(scanCss(result).nodes, width, "left"))).toEqual([24, 40])
  const ownerImportant = scanCss(`${result}\n.host { padding-left: 32px !important; }`).nodes
  expect([768, 1024].map(width => valueAt(ownerImportant, width, "left"))).toEqual([32, 32])
})

describe("font size and line height of one text", () => {
  const at = [390, 767, 768, 1023, 1024, 1536]
  const css = `${theme}\n@theme { --color-primary: #123456; --text-display: 4rem; --text-lead: 1.25rem; --text-lead--line-height: 1.6; }`
  const reads = (input: string, axis: "text" | "leading", scope: SpacingScreen) => {
    const token = findExpectedSpacingUtility(classes(input), axis, scope)
    return token && scopedSpacingSuffix(token, axis, scope)
  }

  test("a tablet heading keeps 24px and 1.43; desktop, phone, colour, alignment and another block stay", async () => {
    const before = source("text-center text-lead text-primary")
    const after = save(before, [["tablet", "leading", "1.43"], ["tablet", "text", "24"]], css)
    expect(classes(after)).toEqual([
      "text-center", "text-lead", "text-primary", "md:max-lg:[&&&]:text-[24px]", "md:max-lg:[&&&]:leading-[1.43]",
    ])
    const size = "var(--text-lead)"
    const line = "var(--tw-leading, var(--text-lead--line-height))"
    expect(await computed(after, at, "size", css)).toEqual([size, size, "24px", "24px", size, size])
    expect(await computed(after, at, "line", css)).toEqual([line, line, "1.43", "1.43", line, line])
    expect([reads(after, "text", "tablet"), reads(after, "leading", "tablet"), reads(after, "text", "desktop")])
      .toEqual(["24", "1.43", null])
    const page = classes(after).join(" ")
    expect(await computed(before, at, "size", css, page)).toEqual(Array(6).fill(size))
    expect(await computed(before, at, "line", css, page)).toEqual(Array(6).fill(line))
  })

  test.each([
    ["one class list", (list: string) => `"${list}"`],
    ["a cn(...) call", (list: string) => `{cn("text-center", props.className, "${list}")}`],
  ])("in %s a size saved after its line height keeps that line height", (_, className) => {
    const component = (list: string) => `import { cn } from "@/lib/utils"; export function Example(props){return <h2 className=${className(list)}>Hi</h2>}`
    const saved = "lg:[&&&]:leading-[1.43]"
    const input = component(`text-primary ${saved}`)
    const entry = enumerateTweakLocations(input, file)[0]
    const next = "lg:[&&&]:text-[24px]"
    const result = applyClassOperationBatch({
      source: input, file, screenSizes: spacingScreenSizes(css),
      operations: [{
        kind: "class.replace", target: entry.loc, tag: "h2", scope: "desktop", group: operationGroup("text"),
        expected: null, next, sourceHash: hashTweakSource(input), postcondition: { kind: "class-token", value: next },
      }],
    })
    expect(result).toMatchObject({ ok: true, source: component(`text-primary ${next} ${saved}`) })
    expect(mergeTailwindClasses(`text-primary ${next} ${saved}`)).toContain(saved)
    expect(mergeTailwindClasses(`${saved} ${next}`)).not.toContain(saved)
  })

  test("the Hero title takes a tablet size over its own; desktop and phone keep the Hero's size", blockProfile(["hero"]), async () => {
    const hero = "components/blocks/hero.tsx"
    const input = readFileSync(hero, "utf8")
    const title = (code: string) => enumerateTweakLocations(code, hero).find((entry) => entry.tag === "RichText")!
    const next = emitScopedSpacingUtility("text", "40", "tablet")
    const result = applyClassOperationBatch({
      source: input, file: hero, screenSizes: spacingScreenSizes(css),
      operations: [{
        kind: "class.replace", target: title(input).loc, tag: "RichText", scope: "tablet", group: operationGroup("text"),
        expected: null, next, sourceHash: hashTweakSource(input), postcondition: { kind: "class-token", value: next },
      }],
    })
    if (!result.ok) throw new Error(`${result.code}: ${result.error}`)
    const list = /<RichText[^>]*className="([^"]*)"/.exec(result.source)![1]
    expect(list).toContain(next)
    const own = "min(var(--text-display), 11.25cqi)"
    expect(await computed(source(list), at, "size", css)).toEqual(["var(--text-display)", own, "40px", "40px", own, own])
  })

  test("the words of a formatted text have a size for each screen, and the size stays before the line height", () => {
    const rich = (classes: string) => `import { RichText } from "@/components/block-kit"; export function Example(){return <RichText className="${classes}" fieldPath="primary.body" />}`
    let saved = rich("text-body lg:[&&&]:pt-[8px]")
    for (const change of [["desktop", "rich:leading", "1.6"], ["desktop", "rich:text", "14"], ["mobile", "rich:text", "12"], ["tablet", "rich:text", "13"]] as Change[]) saved = save(saved, [change], css)
    expect(classes(saved).filter((token) => token.startsWith("lg:[&>"))).toEqual(["lg:[&>.prose]:text-[14px]!", "lg:[&>.prose]:leading-[1.6]!"])
    expect(classes(saved)).toEqual(expect.arrayContaining(["text-body", "lg:[&&&]:pt-[8px]", "max-md:[&>.prose]:text-[12px]!", "md:max-lg:[&>.prose]:text-[13px]!"]))
    expect(new Set(mergeTailwindClasses(classes(saved).join(" ")).split(" "))).toEqual(new Set(classes(saved)))
    const other = save(saved, [["mobile", "rich:text", null], ["tablet", "rich:text", null], ["desktop", "rich:text", null], ["desktop", "rich:leading", null]], css)
    expect(other).toBe(rich("text-body lg:[&&&]:pt-[8px]"))
    // Only a formatted text takes them, and an `!` that somebody else wrote stays refused.
    expect(apply(source("p-4"), [["desktop", "rich:text", "14"]], css)).toMatchObject({ ok: false })
    for (const token of ["[&>.prose]:text-lg!", "[&_p]:text-lg", "prose-p:text-lg"])
      expect(apply(rich(token), [["desktop", "rich:text", "14"]], css), token).toMatchObject({ ok: false, code: "unsafe-spacing" })
  })

  test("refuses a size that cannot win and reads back only the classes the cells write", () => {
    for (const token of ["text-lead!", "hover:focus:text-lead", "lg:[&&&]:text-[1.5rem]"])
      expect(apply(source(token), [["desktop", "text", "24"]], css), token).toMatchObject({ ok: false, code: "unsafe-spacing" })
    for (const [axis, token] of [["text", "text-lead"], ["text", "text-[1.5rem]"], ["text", "text-primary"], ["leading", "leading-6"], ["leading", "leading-[24px]"]] as const)
      expect(scopedSpacingSuffix(`lg:[&&&]:${token}`, axis, "desktop"), token).toBeNull()
  })
})
