import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, onTestFinished, test } from "vitest"
import { writeFixturePlace } from "../test-utils/fixture-place"
import {
  checkTokenContrast,
  extractProperties,
  evaluateTokenContrast,
} from "./check-public-token-contrast"
import { scanCss, walkCss } from "../lib/design-system/css-scan"

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8")

describe("public token scope / contrast adapter", () => {
  test("checks the named mark colour pair and its fallback in every theme scope", () => {
    expect(css).toContain("--color-mark-background: var(--public-mark-background);")
    expect(css).toContain("--color-mark-foreground: var(--public-mark-foreground);")
    let scopes = 0
    walkCss(scanCss(css).nodes, (node) => {
      if (node.kind !== "rule" || !node.children.some(
        (child) => child.kind === "declaration" && child.property === "--public-mark-background"
      )) return
      scopes++
      expect(node.children.some((child) => child.kind === "declaration" &&
        child.property === "--public-mark-foreground" && child.value === "var(--foreground)"
      ), node.selector).toBe(true)
    })
    expect(scopes).toBe(4)
    const marked = evaluateTokenContrast(css).filter(({ name }) =>
      name.endsWith("on mark background")
    )
    expect(marked.map(({ theme, name }) => [theme, name])).toEqual([
      ["light", "named text on mark background"],
      ["dark", "named text on mark background"],
    ])
    expect(marked.every(({ ratio, min }) => min === 4.5 && ratio >= min)).toBe(true)
    const regressed = css
      .replaceAll("--public-mark-background: oklch(0.9219060168 0 0)", "--public-mark-background: oklch(0.145 0 0)")
      .replaceAll("--public-mark-background: oklch(0.3406970569 0 0)", "--public-mark-background: oklch(0.985 0 0)")
    expect(evaluateTokenContrast(regressed).filter(
      ({ name, ratio, min }) => name.endsWith("on mark background") && ratio < min
    )).toHaveLength(2)
    const regressedForeground = css.replaceAll(
      "--public-mark-foreground: var(--foreground)",
      "--public-mark-foreground: var(--public-mark-background)"
    )
    expect(evaluateTokenContrast(regressedForeground).filter(
      ({ name, ratio, min }) => name.endsWith("on mark background") && ratio < min
    )).toHaveLength(2)
    expect(css).toMatch(/:where\(\[data-public-ui\] mark, \.ProseMirror mark\)\s*\{\s*background-color: var\(--public-mark-background\);\s*color: var\(--public-mark-foreground\);/)
  })

  test("shared rings, input borders, placeholders and status text pass in both themes", () => {
    const results = evaluateTokenContrast(css)
    expect(new Set(results.map((result) => result.theme))).toEqual(
      new Set(["light", "dark"])
    )
    expect(results.filter(({ ratio, min }) => ratio < min)).toEqual([])
  })

  test("catches the former low-contrast ring and translucent input border class", () => {
    const regressed = css
      .replaceAll("--ring: oklch(0.556 0 0)", "--ring: oklch(0.708 0 0)")
      .replaceAll("--input: oklch(0.708 0 0)", "--input: oklch(1 0 0 / 15%)")
    const failures = evaluateTokenContrast(regressed).filter(
      ({ ratio, min }) => ratio < min
    )
    expect(
      failures.some(
        ({ theme, name }) => theme === "light" && name === "ring on background"
      )
    ).toBe(true)
    expect(
      failures.some(
        ({ theme, name }) => theme === "dark" && name === "input border on card"
      )
    ).toBe(true)
  })

  test("every public runtime palette declaration is scoped, including demo/dark rules", () => {
    const declarations: string[] = []
    walkCss(scanCss(css).nodes, (node, ancestors) => {
      if (
        node.kind !== "declaration" ||
        ![
          "--brand",
          "--brand-foreground",
          "--accent-brand",
          "--public-heading-family",
        ].includes(node.property)
      )
        return
      const rule = ancestors.filter((parent) => parent.kind === "rule").at(-1)
      expect(rule?.kind).toBe("rule")
      if (rule?.kind !== "rule") return
      expect(
        rule.selector
          .split(",")
          .every((part) => part.includes("[data-public-ui]"))
      ).toBe(true)
      declarations.push(node.property)
    })
    expect(new Set(declarations)).toEqual(
      new Set([
        "--brand",
        "--brand-foreground",
        "--accent-brand",
        "--public-heading-family",
      ])
    )
  })

  test("simulator selectors do not set or withhold public tokens", () => {
    const violations = (source: string) => {
      const found: string[] = []
      const scan = scanCss(source)
      expect(scan.issues).toEqual([])
      walkCss(scan.nodes, (node, ancestors) => {
        if (node.kind !== "declaration" || !node.property.startsWith("--")) return
        const selectors = ancestors
          .filter((parent) => parent.kind === "rule")
          .map((parent) => parent.selector)
        if (selectors.some((selector) => /data-public-simulator|\.sim-[\w-]+/.test(selector))) {
          found.push(node.property)
        }
      })
      return found
    }
    expect(violations(css)).toEqual([])
    expect(violations('[data-public-ui]:not([data-public-simulator]) { --primary: var(--brand); }')).toEqual(["--primary"])
    expect(violations('.sim-example [data-public-ui] { --brand: red; }')).toEqual(["--brand"])
  })

  test("single source of truth for the focus ring: another unit's preview outline relies on it", () => {
    const light = extractProperties(css, ":root").get("--ring")
    const dark = extractProperties(css, ".dark").get("--ring")
    const pinned = new Map<string, string>()
    walkCss(scanCss(css).nodes, (node, ancestors) => {
      if (node.kind !== "declaration" || node.property !== "--ring") return
      const layer = ancestors.find(
        (parent) => parent.kind === "at-block" && parent.name === "layer"
      )
      if (layer?.kind !== "at-block" || layer.params.trim() !== "admin-base")
        return
      const rule = ancestors.filter((parent) => parent.kind === "rule").at(-1)
      if (rule?.kind !== "rule" || !rule.selector.includes("[data-preview-"))
        return
      pinned.set(rule.selector.replace(/\s+/g, " ").trim(), node.value)
    })
    const entries = [...pinned.entries()]
    const darkPins = entries.filter(([selector]) => selector.startsWith(".dark"))
    const lightPins = entries.filter(([selector]) => !selector.startsWith(".dark"))
    expect(lightPins.length).toBeGreaterThan(0)
    expect(darkPins.length).toBeGreaterThan(0)
    for (const [, value] of lightPins) expect(value).toBe(light)
    for (const [, value] of darkPins) expect(value).toBe(dark)
  })

  test("reads default light/dark public colors without accidentally checking demo indigo", () => {
    const light = extractProperties(css, ":root")
    const dark = extractProperties(css, ".dark")
    expect(light.get("--brand")).toBe("oklch(0.205 0 0)")
    expect(dark.get("--brand")).toBe("oklch(0.922 0 0)")
    expect(light.get("--primary")).toBe("var(--brand)")
    expect(dark.get("--primary")).toBe("var(--brand)")
    expect(light.get("--ring")).toBe("oklch(0.556 0 0)")
    expect(dark.get("--ring")).toBe("oklch(0.708 0 0)")
  })

  test("includes the owner's scoped override layer and preserves source/overlay palette parity", () => {
    const override =
      css +
      `\n@layer public-tokens-overrides { [data-public-ui] { --brand: oklch(0.3 0.1 260); } [data-public-ui].dark { --brand: oklch(0.9 0.1 260); } }`
    expect(extractProperties(override, ":root").get("--brand")).toBe(
      "oklch(0.3 0.1 260)"
    )
    expect(extractProperties(override, ".dark").get("--brand")).toBe(
      "oklch(0.9 0.1 260)"
    )
  })
})

describe("the colours of a site owner", () => {
  /** A project with these values in the style layer of the site. */
  function project(place: "mother" | "child", values: string, globals = css) {
    const root = mkdtempSync(join(tmpdir(), "token-contrast-"))
    onTestFinished(() => rmSync(root, { recursive: true }))
    writeFixturePlace(root, place)
    for (const folder of ["app", "site/styles"]) mkdirSync(join(root, folder), { recursive: true })
    writeFileSync(join(root, "app/globals.css"), globals)
    writeFileSync(join(root, "app/site-styles.generated.css"), '@import "../site/styles/tokens.css" layer(site-public);\n')
    writeFileSync(join(root, "site/styles/tokens.css"), `[data-public-ui] { ${values} }`)
    return checkTokenContrast(root)
  }
  const pair = (results: ReturnType<typeof evaluateTokenContrast>, name: string) =>
    results.find((result) => result.theme === "light" && result.name === name)

  test("lays a see-through colour over its ground", () => {
    const { good, weak } = project("child", "--background: #ffffff; --card: transparent; --foreground: rgba(0, 0, 0, 0.5); --muted: rgb(0 0 0 / 50%);")
    // Half black over white is #808080: 3.95 on white, and on a ground of half black it is 1.90.
    expect(pair(weak, "text-on-surface on bg-surface")?.ratio).toBeCloseTo(3.95, 1)
    // A transparent card shows the page.
    expect(pair(weak, "text-on-surface on bg-surface-3")?.ratio).toBe(pair(weak, "text-on-surface on bg-surface")?.ratio)
    expect(pair(weak, "text-on-surface on bg-surface-2")?.ratio).toBeLessThan(3)
    expect(pair(good, "text-on-surface-muted on bg-surface")?.ratio).toBeGreaterThan(4.5)
  })

  test("a see-through page background counts once: the page itself is the ground", () => {
    const { weak } = project("child", "--background: rgba(0, 0, 0, 0.5); --foreground: #ffffff; --muted-foreground: #ffffff;")
    for (const name of ["text-on-surface on bg-surface", "placeholder on input fill on background"])
      expect(weak.find((result) => result.theme === "light" && result.name === name)?.ratio, name).toBeCloseTo(3.98, 2)
  })

  test("a weak pair and a colour that cannot be read are listed, and only this repository stops on them", () => {
    const values = "--foreground: #dddddd; --brand: color-mix(in oklab, red, blue);"
    const site = project("child", values)
    expect(pair(site.weak, "text-on-surface on bg-surface")).toMatchObject({ min: 4.5, ratio: expect.any(Number) })
    expect(pair(site.weak, "text-brand link on bg-surface")?.unread).toBe("cannot read --brand: color-mix(in oklab, red, blue)")
    expect(site.stops).toEqual([])
    const source = project("mother", values)
    expect(source.stops).toEqual(source.weak)
    expect(source.weak).toEqual(site.weak)
  })

  test("a weak admin colour of formulacms still stops in a site, whatever the public colours are", () => {
    const { stops } = project("child", "--muted-foreground: #000000;", css.replace("--muted-foreground: oklch(0.545 0 0)", "--muted-foreground: oklch(0.9 0 0)"))
    expect(stops.map(({ name }) => name)).toContain("text-on-surface-muted on bg-surface")
  })
})
