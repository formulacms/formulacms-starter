import { existsSync, readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import {
  extractProperties,
  evaluateTokenContrast,
} from "./check-public-token-contrast"
import { scanCss, walkCss } from "../lib/design-system/css-scan"

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8")

describe("public token scope / contrast adapter", () => {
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
