import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseBlockTsx } from "./parse-tsx"
import type { BlockTree, TreeNode } from "./tree"

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}.tsx.txt`, import.meta.url), "utf8")
const all = (roots: TreeNode[]): TreeNode[] =>
  roots.flatMap((n) => (n.kind === "element" ? [n, ...all(n.children)] : [n]))
const hosts = (t: BlockTree, tag: string) =>
  all(t.roots).filter((n) => n.kind === "element" && n.tag === tag)
const text = (t: BlockTree) => all(t.roots).filter((n) => n.kind === "text")
const copy = (t: BlockTree) => text(t).map((n) => n.value)
const losses = (s: string, t: BlockTree, code = "not-yet-supported") =>
  t.warnings
    .filter((w) => w.code === code)
    .map((w) => s.slice(w.range.start, w.range.end))
const span = (s: string, needle: string, from = 0) => {
  const start = s.indexOf(needle, from)
  expect(start).toBeGreaterThanOrEqual(0)
  return { start, end: start + needle.length }
}
function checked(source: string) {
  const tree = parseBlockTsx(source, "initial")
  expect(parseBlockTsx(source, "initial")).toEqual(tree)
  expect(tree.warnings).toEqual(
    [...tree.warnings].sort(
      (a, b) =>
        a.range.start - b.range.start ||
        a.range.end - b.range.end ||
        a.code.localeCompare(b.code)
    )
  )
  expect(
    new Set(
      tree.warnings.map((w) => `${w.code}:${w.range.start}:${w.range.end}`)
    ).size
  ).toBe(tree.warnings.length)
  for (const w of tree.warnings) {
    expect(w.range.start).toBeGreaterThanOrEqual(0)
    expect(w.range.end).toBeLessThanOrEqual(source.length)
    expect(w.range.end).toBeGreaterThan(w.range.start)
  }
  for (const n of all(tree.roots))
    if (n.kind === "element") {
      expect(n.tag).not.toMatch(/^(script|iframe|input|form|button)$/)
      for (const a of n.attrs) {
        expect(a.name).not.toMatch(/^(on|dangerouslySetInnerHTML)/i)
        if (a.name === "href")
          expect(a.value).not.toMatch(/^\s*(javascript|data):/i)
      }
    }
  return tree
}

describe("C03a original-node local definitions through parseBlockTsx", () => {
  it("C03a-1 reaches FeatureCard once without counters, HTML or link logic", () => {
    const s = fixture("feature-card"),
      t = checked(s)
    expect(createHash("sha256").update(s).digest("hex")).toBe(
      "cafe617d27384ccba27197bdfbb0b30ca6fa01655a29052e2b3cebb21c95ab9e"
    )
    const headings = hosts(t, "h3")
    expect(headings).toHaveLength(1)
    const h = headings[0]
    expect(h.kind === "element" && h.attrs).toContainEqual(
      expect.objectContaining({
        name: "class",
        value:
          "text-xl font-display font-medium text-foreground mb-3 group-hover:text-secondary transition-colors",
      })
    )
    expect(h.kind === "element" && h.children).toEqual([
      {
        kind: "text",
        value: "",
        range: span(s, "feature.title"),
        read: {
          binding: span(s, "feature", s.indexOf("items.map")),
          path: ["title"],
        },
      },
    ])
    expect(s.slice(h.range.start, h.range.end)).toBe(
      '<h3 className="text-xl font-display font-medium text-foreground mb-3 group-hover:text-secondary transition-colors" style={{ fontFamily: "\'Cormorant Garamond\', serif" }}>\n                {title}\n            </h3>'
    )
    expect(copy(t).join("")).not.toMatch(/01|En savoir plus|__html/)
    expect(hosts(t, "a")).toHaveLength(0)
    expect(losses(s, t, "unresolved-list")[0]).toContain(
      "items.map((feature, i)"
    )
    expect(losses(s, t, "removed-attribute")).toContain(
      "dangerouslySetInnerHTML={{ __html: description }}"
    )
  })
  it("C03a-2 keeps both StepContent widths with a shared caller binding", () => {
    const s = fixture("step-content"),
      t = checked(s)
    expect(createHash("sha256").update(s).digest("hex")).toBe(
      "574a2dda09593586420de2ae46b1a68cc1528156441f2721ef463a81d1bb90ae"
    )
    const headings = hosts(t, "h3")
    expect(headings).toHaveLength(2)
    const binding = span(s, "step", s.indexOf("items.map"))
    for (const h of headings) {
      expect(h.kind === "element" && h.children).toEqual([
        {
          kind: "text",
          value: "",
          range: span(s, "step.stepTitle"),
          read: { binding, path: ["stepTitle"] },
        },
      ])
      expect(s.slice(h.range.start, h.range.end)).toContain("{step.stepTitle}")
    }
    const parents = all(t.roots).filter(
      (n) =>
        n.kind === "element" &&
        n.children.some(
          (c) =>
            c.kind === "element" &&
            c.tag === "div" &&
            c.children.some((c) => c.kind === "element" && c.tag === "h3")
        )
    )
    expect(parents).toHaveLength(2)
    expect(
      parents.map(
        (n) =>
          n.kind === "element" && n.attrs.find((a) => a.name === "class")?.value
      )
    ).toContain("flex-1 lg:hidden")
    expect(copy(t).join(" ")).not.toMatch(
      /Examen|Préparation|Intervention|Post-opératoire/
    )
    expect(losses(s, t)).toContain("{getStepTypeLabel(step.stepType)}")
    expect(losses(s, t, "unresolved-list-guard")[0]).toContain(
      "items.length > 0"
    )
    expect(losses(s, t, "unresolved-list")).toHaveLength(1)
  })
  it("C03a-3 selects HeroText and its direct JSX const, in order", () => {
    const s = fixture("hero-buttons"),
      t = checked(s)
    expect(createHash("sha256").update(s).digest("hex")).toBe(
      "16c3813283cd8d9120e070d862a6e716d5469b43c97d44ecbbb60116ee5d6a9b"
    )
    const anchors = hosts(t, "a")
    expect(anchors).toHaveLength(2)
    expect(
      anchors.map(
        (a) =>
          a.kind === "element" && a.attrs.find((a) => a.name === "href")?.value
      )
    ).toEqual(["#contact", "#features"])
    expect(
      anchors.map(
        (a) =>
          a.kind === "element" &&
          a.children.map((n) => (n.kind === "text" ? n.value : "")).join("")
      )
    ).toEqual(["Request a proposal ", "How we work "])
    expect(anchors.map((a) => s.slice(a.range.start, a.range.end))).toEqual([
      '<a href="#contact" className="btn btn-primary" style={{ minWidth: \'15rem\' }}>Request a proposal <ArrowRight size={18} /></a>',
      '<a href="#features" className="btn btn-secondary" style={{ minWidth: \'12rem\' }}>How we work <ArrowUpRight size={18} /></a>',
    ])
    expect(losses(s, t)).toEqual([
      "<ArrowRight size={18} />",
      "<ArrowUpRight size={18} />",
    ])
    expect(losses(s, t, "extra-section")).toHaveLength(1)
    expect(losses(s, t, "extra-section")[0]).toMatch(
      /^export function HeroImage/
    )
    expect(hosts(t, "img")).toHaveLength(0)
  })
  it("C03a-4 binds separate direct calls and children without leakage", () => {
    for (const definition of [
      "const Card=({title,children})=><h3>{title}{children}</h3>;",
      "function Card({title,children}){return <h3>{title}{children}</h3>}",
      "const Card=function(p){return <h3>{p.title}{p.children}</h3>};",
    ]) {
      const s = `${definition} export default () => <section><Card title="A">One</Card><Card title="B">Two</Card></section>`
      const t = checked(s)
      expect(copy(t)).toEqual(["A", "One", "B", "Two"])
      expect(text(t).map((n) => n.range)).toEqual([
        span(s, '"A"'),
        span(s, "One"),
        span(s, '"B"'),
        span(s, "Two"),
      ])
      expect(hosts(t, "h3")).toHaveLength(2)
    }
    const s =
      "const Card=({title})=> <h3>{title}</h3>; export default ({a,b})=> <section>{a.map(feature=><Card title={feature.title}/>)}{b.map(feature=><Card title={feature.title}/>)}</section>"
    const t = checked(s),
      leaves = text(t)
    expect(hosts(t, "h3")).toHaveLength(2)
    expect(leaves.map((n) => n.read)).toEqual([
      { binding: span(s, "feature", s.indexOf("a.map")), path: ["title"] },
      { binding: span(s, "feature", s.indexOf("b.map")), path: ["title"] },
    ])
  })

  it("C03a-5 keeps independent literal children of imported opaque wrappers only", () => {
    const s =
      'import Card from "./away"; export default () => <section><Card title="Hidden"><a href="/ok">Visible</a></Card></section>'
    const t = checked(s)
    expect(copy(t)).toEqual(["Visible"])
    expect(hosts(t, "a")[0]).toMatchObject({
      attrs: [{ name: "href", value: "/ok", range: span(s, 'href="/ok"') }],
    })
    expect(losses(s, t)).toEqual([
      '<Card title="Hidden"><a href="/ok">Visible</a></Card>',
    ])
    expect(text(t).every((n) => !n.read)).toBe(true)
    const opaque = checked(
      'import Card from "./away"; const Inner=()=> <b>Hidden</b>; export default ({secret})=> <section><Card title="Hidden">{secret}<Inner/><p>Visible</p></Card></section>'
    )
    expect(copy(opaque)).toEqual(["Visible"])
    expect(text(opaque).every((n) => !n.read)).toBe(true)
  })
  it("C03a-6 refuses hook bodies, including import and local aliases", () => {
    for (const [prefix, definition] of [
      [
        'import {useState as state} from "react";',
        "function Card(){const [x]=state(true); return <b>Hidden</b>}",
      ],
      [
        'import {useState as state} from "react"; const again=state;',
        "const Card=()=> <b>Hidden{again(true)}</b>;",
      ],
      [
        'import * as R from "react";',
        "const Card=()=> <b>Hidden{R.useEffect(()=>{})}</b>;",
      ],
      [
        'import * as R from "react"; const {useState: state}=R;',
        "const Card=()=> <b>Hidden{state(true)}</b>;",
      ],
      [
        'import {use as state} from "react";',
        "const Card=()=> <b>Hidden{state(promise)}</b>;",
      ],
    ]) {
      const s = `${prefix}${definition} export default () => <section><Card/><p>Safe</p></section>`
      const t = checked(s)
      expect(copy(t)).toEqual(["Safe"])
      expect(losses(s, t)).toContain("<Card/>")
    }
    const constant = checked(
      'import {useState as state} from "react"; const content=<b>Hidden{state(true)}</b>; export default ()=> <section>{content}<p>Safe</p></section>'
    )
    expect(copy(constant)).toEqual(["Safe"])
  })
  it("C03a-7 refuses aliases, shadowed bindings, nested definitions/expansion and recursion", () => {
    for (const [definitions, body, warning] of [
      [
        "const Card=()=> <b>Hidden</b>; const Alias=Card;",
        "<Alias/>",
        "<Alias/>",
      ],
      ["const Card=()=> <b>Hidden</b>;", "<Card/>", "<Card/>"],
      [
        "function Card(){function Nested(){return <b>Hidden</b>} return <Nested/>}",
        "<Card/>",
        "<Card/>",
      ],
      [
        "const Inner=()=> <b>Hidden</b>; const Card=()=> <div><Inner/><p>Kept</p></div>;",
        "<Card/>",
        "<Inner/>",
      ],
      ["const Card=()=> <div><Card/></div>;", "<Card/>", "<Card/>"],
      [
        "const Card=()=> <b>Hidden</b>; const Card=()=> <i>Hidden</i>;",
        "<Card/>",
        "<Card/>",
      ],
      [
        "function Card(){return <b>Hidden</b>} function Card(){return <i>Hidden</i>}",
        "<Card/>",
        "<Card/>",
      ],
      [
        'import Card from "next/link"; const Card=()=> <b>Hidden</b>;',
        "<Card/>",
        "<Card/>",
      ],
      ['const Card=({title="Hidden"})=> <b>{title}</b>;', "<Card/>", "<Card/>"],
    ]) {
      const shadow =
        definitions === "const Card=()=> <b>Hidden</b>;"
          ? "const Card=other;"
          : ""
      const s = `${definitions} export default function Root(){${shadow} return <section>${body}<p>Safe</p></section>}`
      const t = checked(s)
      expect(copy(t), definitions).not.toContain("Hidden")
      expect(copy(t)).toContain("Safe")
      expect(losses(s, t)).toContain(warning)
    }
  })
  it("C03a-8 refuses competing helper returns and preserves root selection policy", () => {
    const s =
      "function Card({ok}){if(ok)return <b>First</b>;return <b>Second</b>} export default () => <section><Card ok/><p>Safe</p></section>"
    const t = checked(s)
    expect(copy(t)).toEqual(["Safe"])
    expect(losses(s, t)).toEqual(["<Card ok/>"])
    const competing = checked(
      "export function Main({ok}){if(ok)return <section>First</section>;return <section>Second</section>}"
    )
    expect(competing.roots).toEqual([])
    expect(
      competing.warnings.filter((w) => w.code === "competing-return")
    ).toHaveLength(2)
    expect(
      copy(
        checked(
          "export const Extra=()=> <section>Hidden</section>; export default ()=> <section>Safe</section>"
        )
      )
    ).toEqual(["Safe"])
    expect(
      checked(
        "export const A=()=> <div>A</div>; export const B=()=> <section>B</section>"
      ).roots
    ).toEqual([])
  })
  it("C03a-9 remains inert, deterministic, UTF-16 located and literal-mode compatible", () => {
    const key = "__c03aExecuted"
    const global = globalThis as typeof globalThis & Record<string, unknown>
    global[key] = false
    const s = `globalThis.${key}=true; const Card=({url,children})=><div><script>bad()</script><a href={url} onClick={()=>bad()}>{children}</a><b dangerouslySetInnerHTML={{__html:"Hidden"}}/></div>; export default ()=> <section>😀<Card url="javascript:bad()">Safe</Card>{false && <b>Hidden</b>}</section>`
    const t = checked(s)
    expect(global[key]).toBe(false)
    delete global[key]
    expect(copy(t)).toEqual(["😀", "Safe"])
    expect(text(t).map((n) => n.range)).toEqual([
      span(s, "😀"),
      span(s, "Safe"),
    ])
    expect(hosts(t, "a")[0]).toMatchObject({ attrs: [] })
    expect(losses(s, t, "removed-attribute")).toEqual([
      "href={url}",
      "onClick={()=>bad()}",
      'dangerouslySetInnerHTML={{__html:"Hidden"}}',
    ])
    const literal =
      '<section><Card title="Hidden"><a href="/ok">Visible</a></Card><p>Safe</p></section>'
    expect(copy(parseBlockTsx(literal))).toEqual(["Safe"])
    expect(parseBlockTsx(literal).warnings.map((w) => w.code)).toEqual([
      "not-yet-supported",
    ])
    const bound = checked(
      'const Card=({title,url,children})=> <a title={title} href={url}>{children}</a>; export default ()=> <section><Card title={"&amp;"} url="/safe">A &amp; B</Card></section>'
    )
    expect(copy(bound)).toEqual(["A & B"])
    expect(hosts(bound, "a")[0]).toMatchObject({
      attrs: [
        expect.objectContaining({ name: "title", value: "&amp;" }),
        expect.objectContaining({ name: "href", value: "/safe" }),
      ],
    })
    const entity = checked(
      'const Card=({title})=> <h3>{title}</h3>; export default ()=> <section><Card title="A &amp; B"/></section>'
    )
    expect(copy(entity)).toEqual(["A & B"])
    const native = checked(
      'import L from "next/link"; import I from "next/image"; export default ()=> <section><L href="/ok">Visible</L><I alt="Picture"/></section>'
    )
    expect(hosts(native, "a")).toHaveLength(1)
    expect(hosts(native, "img")).toHaveLength(1)
    const shadow = checked(
      'import L from "next/link"; export default function Root(){const L=other; return <section><L href="/hidden">Visible</L></section>}'
    )
    expect(hosts(shadow, "a")).toHaveLength(0)
    expect(copy(shadow)).toEqual(["Visible"])
    const damaged = checked(
      'const Card=({title})=> <b title=>Hidden</b>; export default ()=> <section><Card title="A"/><p>Safe</p></section>'
    )
    expect(copy(damaged)).not.toContain("Hidden")
    const long = checked(
      " ".repeat(80_001) + "export default ()=> <section>Still here</section>"
    )
    expect(copy(long)).toEqual(["Still here"])
    expect(long.warnings.map(w => w.code)).not.toContain("paste-over-budget")
  })
})
