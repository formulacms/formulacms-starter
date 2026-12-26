import { describe, expect, test } from "vitest"
import { buildFieldDoc } from "./build"
import { resolveFieldContract } from "./contracts"
import { sanitizeLegacyHtml, validateDoc } from "./profiles"
import { toFieldShape } from "./shape"
import { validateStrict } from "./strict"

const doc = (node: unknown) => JSON.stringify({ type: "doc", content: [node] })
const text = [{ type: "text", text: "Keep" }]

describe("owner-chosen heading level storage", () => {
  test.each((["blockTitle", "itemTitle"] as const).flatMap((role) => [1, 2, 3, 4, 5, 6].map((level) => [role, level] as const)))("%s keeps the bytes of H%i on repeated writes", (role, level) => {
    const contract = resolveFieldContract({ contract: "title", heading: { role } })
    const value = doc({ type: "heading", attrs: { level }, content: text })
    const first = toFieldShape(contract, value)
    expect(first).toEqual({ value, removedLinks: [] })
    expect(toFieldShape(contract, first.value)).toEqual(first)
    expect(validateStrict(contract, first.value)).toEqual({ ok: true })
  })

  test.each([["blockTitle", undefined, 2], ["itemTitle", undefined, 3], ["blockTitle", 4, 4]] as const)("%s with start level %s gives H%i to a title without a valid level", (role, level, start) => {
    const contract = resolveFieldContract({ contract: "title", heading: { role, level } })
    const expected = doc({ type: "heading", attrs: { level: start }, content: text })
    const inputs = [
      ...[0, 7, "4"].map((level) => doc({ type: "heading", attrs: { level }, content: text })),
      doc({ type: "paragraph", content: text }),
      "Keep",
    ]
    for (const value of inputs) {
      expect(toFieldShape(contract, value).value, value).toBe(expected)
      expect(toFieldShape(contract, expected).value).toBe(expected)
    }
  })

  test("H1 still strips links, keeps breaks and writes only the level attribute", () => {
    const contract = resolveFieldContract("title")
    const value = doc({
      type: "heading", attrs: { level: 1, unexpected: "discard" },
      content: [
        { type: "text", text: "First", marks: [{ type: "link", attrs: { href: "/first" } }] },
        { type: "hardBreak" },
        { type: "text", text: "Second\nThird" },
      ],
    })
    const first = toFieldShape(contract, value)
    expect(first).toEqual({
      value: doc({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "First" }, { type: "hardBreak" }, { type: "text", text: "Second" }, { type: "hardBreak" }, { type: "text", text: "Third" }] }),
      removedLinks: [{ href: "/first" }],
    })
    expect(toFieldShape(contract, first.value)).toEqual({ value: first.value, removedLinks: [] })
    expect(validateStrict(contract, first.value)).toEqual({ ok: true })
  })

  test("inline still turns H1 into a paragraph", () => {
    expect(toFieldShape(resolveFieldContract("inline"), doc({ type: "heading", attrs: { level: 1 }, content: text })).value)
      .toBe(doc({ type: "paragraph", content: text }))
  })

  test.each([1, 4])("basic validates heading level %s through both validators", (level) => {
    const value = doc({ type: "heading", attrs: { level }, content: text })
    expect(validateDoc(value, "basic").ok).toBe(true)
    expect(validateStrict("basic", value).ok).toBe(true)
  })

  test("basic legacy HTML keeps H1 and H4", () => {
    expect(sanitizeLegacyHtml("<h1>Keep</h1><h4>Other</h4>", "basic")).toBe("<h1>Keep</h1><h4>Other</h4>")
  })

  test.each(["basic", "full"] as const)("AI Markdown keeps # as H1 in %s", (profile) => {
    const value = buildFieldDoc("# Top", profile, undefined, { markdown: true })
    expect(value).toEqual({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Top" }] }] })
    expect(validateStrict(profile, JSON.stringify(value))).toEqual({ ok: true })
  })
})
