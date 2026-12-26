import { describe, expect, test } from "vitest"
import { resolveFieldContract } from "./contracts"
import { toComparisonForm } from "./comparison"
import { toFieldShape } from "./shape"
import { validateStrict } from "./strict"
import { buildPMDocForContract } from "./build"

const title = resolveFieldContract({
  contract: "title",
  heading: { role: "itemTitle" },
})
const inline = resolveFieldContract({ contract: "inline" })

describe("RF2a field shape and transition readers", () => {
  test("title conversion is idempotent and preserves already-canonical bytes", () => {
    const canonical = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Keep" }],
        },
      ],
    })
    expect(toFieldShape(title, canonical)).toEqual({
      value: canonical,
      removedLinks: [],
    })
    expect(toFieldShape(title, toFieldShape(title, "Plain").value).value).toBe(
      toFieldShape(title, "Plain").value
    )
  })

  test("contract-aware title builder uses the role default and turns newlines into breaks", () => {
    expect(
      buildPMDocForContract("one\ntwo", {
        contract: "title",
        heading: { role: "itemTitle" },
      })
    ).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [
            { type: "text", text: "one" },
            { type: "hardBreak" },
            { type: "text", text: "two" },
          ],
        },
      ],
    })
  })

  test("title upcast trims empty edges, keeps its lines and reports links in order", () => {
    const source = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph" },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "A",
              marks: [{ type: "link", attrs: { href: "/a" } }],
            },
          ],
        },
        { type: "paragraph" },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "B",
              marks: [{ type: "link", attrs: { pageId: "p2" } }],
            },
          ],
        },
        { type: "paragraph" },
      ],
    })
    const result = toFieldShape(title, source)
    expect(JSON.parse(result.value).content[0].attrs.level).toBe(3)
    expect(
      JSON.parse(result.value).content[0].content.map(
        (node: { type: string }) => node.type
      )
    ).toEqual(["text", "hardBreak", "text"])
    expect(result.removedLinks).toEqual([{ href: "/a" }, { pageId: "p2" }])
    expect(toFieldShape(title, "").value).toBe(
      JSON.stringify({
        type: "doc",
        content: [{ type: "heading", attrs: { level: 3 } }],
      })
    )
    expect(toFieldShape(title, "   ").value).toBe(
      JSON.stringify({
        type: "doc",
        content: [{ type: "heading", attrs: { level: 3 } }],
      })
    )
  })

  test("inline downcast and title conversion preserve malformed values", () => {
    const heading = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 4 },
          content: [{ type: "text", text: "x" }],
        },
      ],
    })
    expect(
      JSON.parse(toFieldShape(inline, heading).value).content[0].type
    ).toBe("paragraph")
    const malformed = '{"type":"doc","content":[null]}'
    expect(toFieldShape(title, malformed)).toEqual({
      value: malformed,
      removedLinks: [],
    })
    expect(toFieldShape(inline, "<p>legacy</p>").value).toBe("<p>legacy</p>")
    expect(toFieldShape(title, "<p>legacy</p>").value).toBe("<p>legacy</p>")
  })

  test("title conversion preserves multi-heading and mixed wrapper docs as unconvertible", () => {
    const twoHeadings = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "One" }],
        },
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Two" }],
        },
      ],
    })
    const mixed = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "One" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "Two" }] },
      ],
    })
    expect(toFieldShape(title, twoHeadings)).toEqual({
      value: twoHeadings,
      removedLinks: [],
    })
    expect(toFieldShape(title, mixed)).toEqual({
      value: mixed,
      removedLinks: [],
    })
  })

  test("keeps the saved heading level and its bytes", () => {
    const nonDefault = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 4 },
          content: [{ type: "text", text: "Keep" }],
        },
      ],
    })
    expect(toFieldShape(title, nonDefault).value).toBe(nonDefault)
  })

  test("comparison flattens wrappers but preserves edge paragraphs and text/marks", () => {
    const a = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph" },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "x", marks: [{ type: "bold" }] }],
        },
      ],
    })
    const b = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 5 },
          content: [
            { type: "hardBreak" },
            { type: "hardBreak" },
            { type: "text", text: "x", marks: [{ type: "bold" }] },
          ],
        },
      ],
    })
    // Inline keeps its breaks; a title compares the same lines in any wrapper.
    expect(toComparisonForm("inline", a)).toContain('"type":"hardBreak"')
    expect(toComparisonForm("title", b)).toBe(
      '{"content":[{"attrs":{"level":5},"content":[{"type":"hardBreak"},{"type":"hardBreak"},{"marks":[{"type":"bold"}],"text":"x","type":"text"}],"type":"heading"}],"type":"doc"}'
    )
  })

  test("body comparisons canonicalize JSON formatting but preserve semantic changes", () => {
    const compact =
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Body","marks":[{"type":"bold"}]}]}]}'
    const spaced =
      '{ "content" : [ { "content" : [ { "text" : "Body", "type" : "text", "marks" : [ { "type" : "bold" } ] } ], "type" : "paragraph" } ], "type" : "doc" }'
    const changedText = spaced.replace("Body", "Changed")
    const changedMark = spaced.replace('"bold"', '"italic"')
    const linked =
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Body","marks":[{"type":"link","attrs":{"href":"/one"}}]}]}]}'
    const changedLink = linked.replace("/one", "/two")
    expect(toComparisonForm("basic", compact)).toBe(
      toComparisonForm("basic", spaced)
    )
    expect(toComparisonForm("basic", compact)).not.toBe(
      toComparisonForm("basic", changedText)
    )
    expect(toComparisonForm("basic", compact)).not.toBe(
      toComparisonForm("basic", changedMark)
    )
    expect(toComparisonForm("basic", linked)).not.toBe(
      toComparisonForm("basic", changedLink)
    )
  })
})

// ADR-0055 amendment (owner 2026-12-25): a title may take several lines.
describe("titles with line breaks", () => {
  const doc = (...nodes: unknown[][]) =>
    JSON.stringify({
      type: "doc",
      content: nodes.map((content) => ({
        type: "heading",
        attrs: { level: 3 },
        ...(content.length ? { content } : {}),
      })),
    })
  const t = (text: string, marks?: unknown[]) => ({
    type: "text",
    text,
    ...(marks ? { marks } : {}),
  })
  const br = { type: "hardBreak" }
  const bold = [{ type: "bold" }]
  const line = (value: string) =>
    JSON.parse(toFieldShape(title, value).value).content[0].content

  test("B770: inner breaks stay; leading, trailing and repeated breaks vanish", () => {
    expect(line(doc([t("a"), br, t("b")]))).toEqual([t("a"), br, t("b")])
    expect(line(doc([t("a"), br, br, br, t("b")]))).toEqual([t("a"), br, t("b")])
    expect(line(doc([br, t("a"), br]))).toEqual([t("a")])
    expect(line(doc([t("a "), br, t(" b")]))).toEqual([t("a"), br, t("b")])
  })

  test("newlines in text and plain text, and two blocks, become lines", () => {
    expect(line(doc([t("a\nb")]))).toEqual([t("a"), br, t("b")])
    expect(line("a\r\nb\n")).toEqual([t("a"), br, t("b")])
    const paragraphs = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [t("a")] },
        { type: "paragraph" },
        { type: "paragraph", content: [t("b")] },
      ],
    })
    expect(line(paragraphs)).toEqual([t("a"), br, t("b")])
  })

  test("empty and break-only titles are an empty heading", () => {
    expect(toFieldShape(title, doc([br, br])).value).toBe(doc([]))
    expect(toFieldShape(title, "").value).toBe(doc([]))
  })

  test("marks stay on both sides of a break", () => {
    expect(line(doc([t("a", bold), br, t("b", bold)]))).toEqual([
      t("a", bold),
      br,
      t("b", bold),
    ])
    expect(line(doc([t("a", bold), br, t("b")]))).toEqual([
      t("a", bold),
      br,
      t("b"),
    ])
  })

  test("an already-canonical title stays byte for byte", () => {
    for (const value of [
      doc([t("Plain")]),
      doc([t("A "), t("bold", bold), t(" word")]),
      doc([t("One"), br, t("two", bold)]),
      doc([t("Spaces  inside and trailing ")]),
    ])
      expect(toFieldShape(title, value).value).toBe(value)
  })

  test("the strict validator accepts a break under a title and refuses a raw newline, a link and a second heading", () => {
    expect(validateStrict(title, doc([t("a"), br, t("b")]))).toEqual({ ok: true })
    expect(validateStrict(title, doc([t("a b")]))).toEqual({ ok: true })
    expect(validateStrict(title, doc([t("a\nb")])).ok).toBe(false)
    expect(validateStrict(title, doc([t("a\r\nb")])).ok).toBe(false)
    const link = { type: "link", attrs: { href: "/a" } }
    expect(validateStrict(title, doc([t("a", [link])])).ok).toBe(false)
    expect(validateStrict(title, doc([t("a")], [t("b")])).ok).toBe(false)
  })

  test("comparison: a break and a space are two different titles", () => {
    const withBreak = doc([t("a"), br, t("b")])
    const withSpace = doc([t("a b")])
    expect(toComparisonForm("title", withBreak)).not.toBe(
      toComparisonForm("title", withSpace)
    )
  })
})
