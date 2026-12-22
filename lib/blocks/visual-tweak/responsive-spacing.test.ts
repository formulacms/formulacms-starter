// @vitest-environment node
import { compile } from "tailwindcss"
import { describe, expect, test } from "vitest"
import { scanCss, type CssNode } from "@/lib/design-system/css-scan"
import { applyClassOperationBatch, hashTweakSource } from "./class-operations"
import type { SpacingAxis } from "./map-target"
import { spacingScreenSizes, type SpacingScreen } from "./responsive-spacing"
import { emitScopedSpacingUtility, findExpectedSpacingUtility } from "./spacing-operation"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"

const file = "components/blocks/example.tsx"
const theme = "@theme { --spacing: 0.25rem; --breakpoint-sm: 40rem; --breakpoint-md: 48rem; --breakpoint-lg: 64rem; --breakpoint-xl: 80rem; }"
const customTheme = "@theme { --breakpoint-md: 800px; --breakpoint-lg: 1100px; }"
const source = (classes: string) => `export function Example(){return <section className="${classes}">Hi</section>}`
const classes = (input: string) => input.match(/className="([^"]*)"/)![1].split(/\s+/)
type Change = [SpacingScreen, SpacingAxis, string | null]

function apply(input: string, changes: Change[], css = theme) {
  const entry = enumerateTweakLocations(input, file)[0]
  return applyClassOperationBatch({
    source: input,
    file,
    screenSizes: spacingScreenSizes(css),
    operations: changes.map(([scope, axis, value]) => {
      const expected = findExpectedSpacingUtility(classes(input), axis, scope)
      const common = { target: entry.loc, tag: entry.tag, scope, group: `spacing:${axis}` as const, sourceHash: hashTweakSource(input) }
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
}
type Side = keyof typeof propertyNames

// Resolve just the declarations generated for these static fixture classes.
// A `@container` rule applies when `containerWidth` (default: the window width) meets its condition.
function valueAt(css: CssNode[], width: number, side: Side, containerWidth = width) {
  let winner = { priority: -Infinity, specificity: -1, value: 0 }
  const layers: string[] = []
  function visit(nodes: CssNode[], specificity: number, layer = Infinity) {
    for (const node of nodes) {
      if (node.kind === "rule") {
        if (node.selector.startsWith(".")) visit(node.children, 1, layer)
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

async function computed(input: string, widths: number[], side: Side, css = theme) {
  const compiler = await compile(`${css}\n@tailwind utilities;`)
  const output = compiler.build(classes(input))
  expect(output).not.toContain("!important")
  const { nodes } = scanCss(output)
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

  // B645: the Hero lays out by its own width, so its classes are container variants.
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
