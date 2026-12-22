import { describe, expect, test } from "vitest"
import { buildFieldDoc } from "./build"
import { resolveFieldContract } from "./contracts"
import { sanitizeLegacyHtml, validateDoc } from "./profiles"
import { toFieldShape } from "./shape"
import { validateStrict } from "./strict"

const doc = (node: unknown) => JSON.stringify({ type: "doc", content: [node] })
const text = [{ type: "text", text: "Keep" }]

describe("owner-chosen H1 storage", () => {
  test.each(["blockTitle", "itemTitle"] as const)("%s keeps H1 bytes on repeated writes", (role) => {
    const contract = resolveFieldContract({ contract: "title", heading: { role } })
    const value = doc({ type: "heading", attrs: { level: 1 }, content: text })
    const first = toFieldShape(contract, value)
    expect(first).toEqual({ value, removedLinks: [] })
    expect(toFieldShape(contract, first.value)).toEqual(first)
    expect(validateStrict(contract, first.value)).toEqual({ ok: true })
  })

  test.each(["blockTitle", "itemTitle"] as const)("%s keeps the previous bytes for every other title input", (role) => {
    const contract = resolveFieldContract({ contract: "title", heading: { role } })
    const expected = doc({ type: "heading", attrs: { level: role === "blockTitle" ? 2 : 3 }, content: text })
    const inputs = [
      ...[2, 3, 4, 5, 6].map((level) => doc({ type: "heading", attrs: { level }, content: text })),
      doc({ type: "paragraph", content: text }),
      "Keep",
    ]
    for (const value of inputs) {
      expect(toFieldShape(contract, value).value, value).toBe(expected)
      expect(toFieldShape(contract, expected).value).toBe(expected)
    }
  })

  test("H1 still strips links, joins breaks and writes only the level attribute", () => {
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
      value: doc({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "First Second Third" }] }),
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
    expect(validateDoc(value, "basic").ok).toBe(level === 1)
    expect(validateStrict("basic", value).ok).toBe(level === 1)
  })

  test("basic legacy HTML keeps H1 and still removes H4", () => {
    expect(sanitizeLegacyHtml("<h1>Keep</h1><h4>Other</h4>", "basic")).toBe("<h1>Keep</h1>Other")
  })

  test.each(["basic", "full"] as const)("AI Markdown never makes H1 in %s", (profile) => {
    const value = buildFieldDoc("# Top", profile, undefined, { markdown: true })
    expect(value).toEqual({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Top" }] }] })
    expect(validateStrict(profile, JSON.stringify(value))).toEqual({ ok: true })
  })
})
