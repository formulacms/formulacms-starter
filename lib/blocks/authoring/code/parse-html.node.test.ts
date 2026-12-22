import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { parseBlockHtml as parse } from "./parse-html"
import type { TreeNode } from "./tree"

const fixture = readFileSync(new URL("./fixtures/gridwork.html", import.meta.url), "utf8")
const elements = (nodes: TreeNode[]): Extract<TreeNode, { kind: "element" }>[] =>
  nodes.flatMap((node) => node.kind === "element" ? [node, ...elements(node.children)] : [])
const parseBlockHtml = (source: string) => {
  const tree = parse(source)
  const authored = elements(tree.roots).filter((node) => !node.implied).map((node) => node.range.start)
  expect(new Set(authored).size).toBe(authored.length)
  return tree
}
const text = (nodes: TreeNode[]): string => nodes.map((node) => node.kind === "text" ? node.value : text(node.children)).join("")

describe("parseBlockHtml C01", () => {
  it("C01-1 parses Gridwork deterministically into located inert data", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    try {
      expect(createHash("sha256").update(fixture).digest("hex")).toBe("5b7d9d84e9070a121d3ce082b77ba2ca29ba6cf19a457d4d971fe3201f84aa9a")
      const tree = parseBlockHtml(fixture)
      expect(parseBlockHtml(fixture)).toEqual(tree)
      expect(tree.warnings).toEqual([])
      expect(tree.roots).toHaveLength(1)
      expect(elements(tree.roots).filter((node) => node.tag === "section")).toHaveLength(1)
      expect(elements(tree.roots).filter((node) => node.tag === "h3").map((node) => text(node.children))).toEqual(["Research", "Design", "Build", "Support"])
      const classes = elements(tree.roots).find((node) => node.tag === "div")!.attrs[0]
      expect(classes.value).toBe("services grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4")
      expect(fixture.slice(classes.range.start, classes.range.end)).toBe(`class="${classes.value}"`)
      expect(JSON.parse(JSON.stringify(tree))).toEqual(tree)
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(parseBlockHtml("")).toEqual({ roots: [], stylesheets: [], warnings: [] })
      const oversize = "😀" + "x".repeat(79_999)
      const large = parseBlockHtml(oversize)
      expect(text(large.roots)).toBe(oversize)
      // The paste cap is the server's (server.ts); the parser keeps every character.
      expect(large.warnings).toEqual([])
    } finally { fetchSpy.mockRestore() }
  })

  it("C01-2 anchors implied tbody to the table, retaining authored row spans", () => {
    const source = "😀<table><tr><td>A<tr><td>B</table>"
    const tree = parseBlockHtml(source)
    const [table, tbody, row, cell, row2] = elements(tree.roots)
    expect(table.range).toEqual({ start: 2, end: source.length })
    expect(tbody).toMatchObject({ tag: "tbody", implied: true, range: table.range })
    expect(row.implied).toBe(false)
    expect(source.slice(row.range.start, row.range.end)).toBe("<tr><td>A")
    expect(source.slice(cell.range.start, cell.range.end)).toBe("<td>A")
    expect(source.slice(row2.range.start, row2.range.end)).toBe("<tr><td>B")
    expect(tree.warnings).toEqual([])
  })

  it("C01-3 warns once at each required opening or stray closing token", () => {
    const source = "<section><div>hello</aside></section></div>"
    const tree = parseBlockHtml(source)
    expect(parseBlockHtml(source)).toEqual(tree)
    expect(tree.warnings.map((warning) => [warning.code, source.slice(warning.range.start, warning.range.end)])).toEqual([
      ["missing-end-tag", "<div>"], ["stray-end-tag", "</aside>"], ["stray-end-tag", "</div>"],
    ])
    expect(text(tree.roots)).toBe("hello")
    expect(parseBlockHtml("<ul><li>one<li>two</ul><p>last").warnings).toEqual([])
    expect(parseBlockHtml("<div>tail").warnings).toEqual([{ code: "missing-end-tag", range: { start: 0, end: 5 } }])
    expect(parseBlockHtml('<p title="unterminated>').warnings.some((warning) => warning.code === "eof-in-tag")).toBe(true)
    expect(parseBlockHtml("<pre>&lt;/aside&gt;</pre>").warnings).toEqual([])
  })

  it("C01-4 drops active capabilities and preserves safe siblings and literals", () => {
    const source = '<div onclick="globalThis.__c01Executed=true" style="color: red">A<script>globalThis.__c01Executed=true</script><a href="JaVa&#x09;ScRiPt:alert(1)" onmouseover="x">B</a><iframe srcdoc="x">hidden</iframe><img src="https://example.test/load" srcset="x 1x" alt="ok"><template><b>hidden</b></template><object data="x">hidden</object><svg><script>x</script></svg><x-widget><strong>C &amp; D</strong></x-widget><a href="/safe" data-key="v"> E </a></div>'
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    try {
      const tree = parseBlockHtml(source)
      expect(text(tree.roots)).toBe("ABC & D E ")
      const nodes = elements(tree.roots)
      expect(nodes.map((node) => node.tag)).toEqual(["div", "a", "img", "strong", "a"])
      expect(nodes[0].attrs.map(({ name, value }) => [name, value])).toEqual([["style", "color: red"]])
      expect(nodes[1].attrs).toEqual([])
      expect(nodes[2].attrs.map(({ name, value }) => [name, value])).toEqual([["alt", "ok"]])
      expect(nodes.at(-1)!.attrs.map(({ name, value }) => [name, value])).toEqual([["href", "/safe"], ["data-key", "v"]])
      expect(tree.warnings).toHaveLength(12)
      expect(tree.warnings.every(({ range }) => range.end > range.start && range.end <= source.length)).toBe(true)
      expect(source.slice(tree.warnings[0].range.start, tree.warnings[0].range.end)).toBe('onclick="globalThis.__c01Executed=true"')
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(Object.hasOwn(globalThis, "__c01Executed")).toBe(false)
      for (const url of ["javascript:x", "java\nscript:x", "data:text/html,x", "vbscript:x"]) {
        expect(elements(parseBlockHtml(`<a href="${url}">ok</a>`).roots)[0].attrs).toEqual([])
      }
    } finally { fetchSpy.mockRestore() }
  })

  it("C01-5 extracts exact CSS spans once without exposing style as a host", () => {
    const source = "<!--ignored--> \n<style>\n.x::before { content: '<tag>'; }\r\n</style><p> x </p>\n"
    const tree = parseBlockHtml(source)
    const start = source.indexOf("<style>")
    const end = source.indexOf("</style>")
    expect(tree.stylesheets).toEqual([{ css: source.slice(start + 7, end), range: { start, end: end + 8 }, contentRange: { start: start + 7, end } }])
    expect(elements(tree.roots).map((node) => node.tag)).toEqual(["p"])
    expect(text(tree.roots)).toBe(" x ")
    expect(tree.warnings).toEqual([])
    for (const [input, expected] of [
      ["<script>x", [["missing-end-tag", 0, 8], ["removed-element", 0, 8]]],
      ["<style>x", [["missing-end-tag", 0, 7]]],
      ["<div><span>x", [["missing-end-tag", 0, 5], ["missing-end-tag", 5, 11]]],
      ["</p>", [["stray-end-tag", 0, 4]]],
      ["<div/><br/>", [["missing-end-tag", 0, 6], ["non-void-html-element-start-tag-with-trailing-solidus", 0, 6]]],
      ["<template><div>x</template>", [["removed-element", 0, 10], ["missing-end-tag", 10, 15]]],
    ] as const) {
      const recovered = parseBlockHtml(input)
      expect(recovered.warnings.map(({ code, range }) => [code, range.start, range.end]), input).toEqual(expected)
      expect(parseBlockHtml(input)).toEqual(recovered)
    }
  })

  it("C01-6 keeps reconstructed formatting implied and authored offsets unique", () => {
    const source = "<p><b>A</p>B</b>"
    const tree = parseBlockHtml(source)
    const [paragraph, original, reconstructed] = elements(tree.roots)
    expect(paragraph.tag).toBe("p")
    expect(original).toMatchObject({ tag: "b", implied: false, range: { start: 3, end: 7 } })
    expect(reconstructed).toMatchObject({ tag: "b", implied: true, range: { start: 0, end: source.length } })
    expect(text(original.children)).toBe("A")
    expect(text(reconstructed.children)).toBe("B")
    expect(tree.warnings).toEqual([{ code: "missing-end-tag", range: { start: 3, end: 6 } }])
    expect(parseBlockHtml(source)).toEqual(tree)
  })
})
