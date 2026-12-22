import { describe, expect, it } from "vitest"
import { describeTypeScaleMappings } from "../../../lib/blocks/authoring/type-scale"
import {
  MAX_MARKUP_CHARS,
  buildMarkupSection,
  buildMarkupSectionForLang,
} from "./markup"

describe("buildMarkupSection", () => {
  it("returns an empty string when no markup is provided", () => {
    expect(buildMarkupSection({})).toBe("")
    expect(buildMarkupSection({ html: "", tsx: "   " })).toBe("")
    expect(buildMarkupSection({ html: null, tsx: undefined })).toBe("")
  })

  it("emits an HTML structural-source-of-truth block", () => {
    const block = buildMarkupSection({ html: "<section>hi</section>" })
    expect(block).toContain("Source markup (HTML) — STRUCTURAL SOURCE OF TRUTH")
    expect(block).toContain("KEEP its colours and text sizes exactly")
    expect(block).toContain("Write spacing and layout as block-own names and css values")
    expect(block).not.toContain("Use standard numeric utilities.")
    expect(block).toContain("```html\n<section>hi</section>\n```")
  })

  it("emits a TSX block that reads correctly on its own", () => {
    const block = buildMarkupSection({ tsx: "<Section/>" })
    expect(block).toContain("Source markup (JSX/TSX) — STRUCTURAL SOURCE OF TRUTH")
    // Worded to stand alone — must not dangle a reference to a missing HTML block.
    expect(block).toContain("Apply the same rules as for source HTML")
    expect(block).not.toContain("Apply the same rules as the HTML block")
    expect(block).toContain("Write spacing and layout as block-own names and css values")
    expect(block).not.toContain("Use standard numeric utilities.")
    expect(block).toContain("```tsx\n<Section/>\n```")
  })

  it("keeps the design's colours and sizes, not the site's type-scale mapping (owner F1)", () => {
    const block = buildMarkupSection({ html: "<h1/>" })
    // Code input keeps exact values (the renderer prompt names them and holds the
    // values), so this section no longer maps classes to site roles.
    expect(block).not.toContain(describeTypeScaleMappings())
    expect(block).not.toContain("text-lead")
    expect(block).not.toContain("TRANSLATE")
  })

  it("places HTML before TSX when both are present", () => {
    const block = buildMarkupSection({ html: "<h1/>", tsx: "<H1/>" })
    expect(block.indexOf("(HTML)")).toBeLessThan(block.indexOf("(JSX/TSX)"))
  })

  it("trims surrounding whitespace from the payload", () => {
    const block = buildMarkupSection({ html: "\n  <p/>  \n" })
    expect(block).toContain("```html\n<p/>\n```")
  })
})

describe("buildMarkupSectionForLang", () => {
  it("routes html and tsx to the matching block", () => {
    expect(buildMarkupSectionForLang("<p/>", "html")).toContain("(HTML)")
    expect(buildMarkupSectionForLang("<P/>", "tsx")).toContain("(JSX/TSX)")
  })

  it("returns an empty string for empty markup regardless of lang", () => {
    expect(buildMarkupSectionForLang("", "html")).toBe("")
    expect(buildMarkupSectionForLang("   ", "tsx")).toBe("")
  })
})

describe("MAX_MARKUP_CHARS", () => {
  it("is a sane positive cap", () => {
    expect(MAX_MARKUP_CHARS).toBeGreaterThan(10_000)
  })
})
