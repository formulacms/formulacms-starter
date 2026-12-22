import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import type { BlockTree, TreeNode } from "./tree"

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const populated = fixture("stats-populated.tsx.txt")
const html = fixture("stats.html")
const original = fixture("stats-original.tsx.txt")
const withoutSpans = (tree: BlockTree) =>
  JSON.parse(
    JSON.stringify(tree, (key, value) =>
      key === "range" || key === "contentRange" || key === "dropped" ? undefined : value
    )
  )
const nodes = (roots: TreeNode[]): TreeNode[] =>
  roots.flatMap((node) =>
    node.kind === "element" ? [node, ...nodes(node.children)] : [node]
  )
const leaves = (tree: BlockTree) =>
  nodes(tree.roots).filter((node) => node.kind === "text")
const slices = (source: string, tree: BlockTree) =>
  tree.warnings.map((warning) => [
    warning.code,
    source.slice(warning.range.start, warning.range.end),
  ])

describe("parseBlockTsx C02", () => {
  it("C02-1 matches the independently hand-authored Stats HTML, with original ranges", () => {
    const tree = parseBlockTsx(populated)
    const twin = parseBlockHtml(html)
    expect(withoutSpans(tree)).toEqual(withoutSpans(twin))
    expect(tree.warnings).toEqual([])
    expect(tree.stylesheets).toEqual([])
    expect(tree.roots).toHaveLength(1)
    expect(tree.roots[0]).toMatchObject({
      kind: "element",
      tag: "section",
      implied: false,
    })
    const copy = [
      "Excellence",
      "Une Expérience qui Inspire Confiance",
      "30+",
      "Années d'Expérience en Chirurgie Mammaire",
      "500+",
      "Augmentations Mammaires Réalisées avec Succès",
    ]
    expect(leaves(tree).map((node) => node.value)).toEqual(copy)
    expect(leaves(twin).map((node) => node.value)).toEqual(copy)
    const raw = [
      "\n                Excellence\n            ",
      "\n                Une Expérience\n                qui Inspire Confiance\n            ",
      ...copy.slice(2),
    ]
    expect(
      leaves(tree).map((node) =>
        populated.slice(node.range.start, node.range.end)
      )
    ).toEqual(raw)
    expect(
      leaves(twin).map((node) => html.slice(node.range.start, node.range.end))
    ).toEqual(copy)
    for (const [source, result] of [
      [populated, tree],
      [html, twin],
    ] as const) {
      for (const node of nodes(result.roots)) {
        expect(node.range.start).toBeGreaterThanOrEqual(0)
        expect(node.range.end).toBeLessThanOrEqual(source.length)
        if (node.kind !== "element") continue
        const text = source.slice(node.range.start, node.range.end)
        expect(text.startsWith(`<${node.tag}`)).toBe(true)
        expect(text.endsWith(`</${node.tag}>`) || text.endsWith("/>")).toBe(
          true
        )
        for (const attr of node.attrs) {
          const name =
            source === populated && attr.name === "class"
              ? "className"
              : attr.name
          expect(source.slice(attr.range.start, attr.range.end)).toMatch(
            new RegExp(`^${name}=`)
          )
          expect(attr.range.start).toBeGreaterThan(node.range.start)
          expect(attr.range.end).toBeLessThan(node.range.end)
        }
      }
    }
    expect(parseBlockTsx(populated)).toEqual(tree)
  })

  it("C02-2 serializes literal style strings, px lengths and unitless numbers as inert CSS", () => {
    const source = `<div style={{ fontFamily: "'Outfit', sans-serif", marginTop: 12, padding: 0, opacity: 0.5, lineHeight: 1.4, zIndex: 2, "--accent": "red", "--step": 3, msTransition: "all 1s" }}>Styled</div>`
    const expected = `<div style="font-family: 'Outfit', sans-serif; margin-top: 12px; padding: 0; opacity: 0.5; line-height: 1.4; z-index: 2; --accent: red; --step: 3; -ms-transition: all 1s">Styled</div>`
    const tree = parseBlockTsx(source)
    expect(withoutSpans(tree)).toEqual(withoutSpans(parseBlockHtml(expected)))
    expect(tree.warnings).toEqual([])
    const element = tree.roots[0]
    expect(element.kind).toBe("element")
    if (element.kind === "element") {
      expect(
        source.slice(element.attrs[0].range.start, element.attrs[0].range.end)
      ).toBe(source.slice(5, source.indexOf(">")))
    }
    const mixed = `<p style={{ color: "red", [field]: "blue", margin: size, width: read(), ...rest, mystery: 2, opacity: 0.8 }}>Safe</p>`
    const partial = parseBlockTsx(mixed)
    expect(partial.roots[0]).toMatchObject({
      attrs: [{ name: "style", value: "color: red; opacity: 0.8" }],
    })
    expect(slices(mixed, partial)).toEqual([
      ["not-yet-supported", '[field]: "blue"'],
      ["not-yet-supported", "margin: size"],
      ["not-yet-supported", "width: read()"],
      ["not-yet-supported", "...rest"],
      ["not-yet-supported", "mystery: 2"],
    ])
  })

  it("C02-3 never executes, resolves imports or mines wrappers and ambiguous generic arrows", () => {
    expect(createHash("sha256").update(original).digest("hex")).toBe(
      "9c2223539ffc256809bb81f0cc898f444f8c38d8aca889fc87c707e0f85ee268"
    )
    const sentinel = vi.fn()
    const fetch = vi.spyOn(globalThis, "fetch")
    vi.stubGlobal("__c02Sentinel", sentinel)
    try {
      for (const source of [
        original,
        `() => (<div>Invented</div>)`,
        `<T>(value: T) => <div>Invented</div>`,
        `function View() { globalThis.__c02Sentinel(); return <div>Invented</div> }`,
      ]) {
        const tree = parseBlockTsx(source)
        expect(tree.roots).toEqual([])
        expect(tree.warnings.length).toBeGreaterThan(0)
        expect(tree.warnings.some((w) => w.code === "not-yet-supported")).toBe(
          true
        )
        for (const warning of tree.warnings) {
          expect(warning.range.start).toBeGreaterThanOrEqual(0)
          expect(warning.range.end).toBeLessThanOrEqual(source.length)
        }
      }
      const generic = parseBlockTsx(`<T>(value: T) => <div>Invented</div>`)
      expect(generic.warnings.some((w) => w.code.startsWith("syntax-"))).toBe(
        true
      )
      const source = `import "c02-unresolvable-sentinel"; globalThis.__c02Sentinel(); (<p>Literal</p>);`
      const tree = parseBlockTsx(source)
      expect(leaves(tree).map((node) => node.value)).toEqual(["Literal"])
      expect(slices(source, tree)).toEqual([
        ["not-yet-supported", 'import "c02-unresolvable-sentinel";'],
        ["not-yet-supported", "globalThis.__c02Sentinel()"],
      ])
      expect(sentinel).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      fetch.mockRestore()
    }
  })

  it("FCV-3 keeps only whole classes around holes and never reads conditional branches", () => {
    const conditional = '${isEven ? "lg:pr-12" : "lg:order-2 lg:pl-12"}'
    const source = '<><div className={`hidden lg:block lg:w-1/2 ' + conditional + '`}/>' +
      '<p className={`${prefix}-500 flex\\tbg-${tone}-${shade} rounded ${extra}`}/>' +
      '<span className={`${only}`}/></>'
    const tree = parseBlockTsx(source)
    expect(withoutSpans(tree).roots).toEqual(withoutSpans(parseBlockTsx(
      '<><div className="hidden lg:block lg:w-1/2"/><p className="flex rounded"/><span/></>'
    )).roots)
    expect(slices(source, tree)).toEqual(
      [conditional, "${prefix}", "${tone}", "${shade}", "${extra}", "${only}"].map(hole => ["dynamic-class", hole])
    )
  })

  it("C02-4 locates unsupported constructs, strips active content and keeps literal siblings intact", () => {
    const source = `(<><p>😀 Before</p>{slice.title}{items.map(x => <b>{x.name}</b>)}<Local><i>Invented</i></Local><div {...props} title={field}>After {call()} still</div></>)`
    const tree = parseBlockTsx(source)
    expect(leaves(tree).map((node) => node.value)).toEqual([
      "😀 Before",
      "After ",
      " still",
    ])
    expect(
      nodes(tree.roots)
        .filter((node) => node.kind === "element")
        .map((node) => node.tag)
    ).toEqual(["p", "div"])
    expect(slices(source, tree)).toEqual([
      ["not-yet-supported", "{slice.title}"],
      ["mapped-rows-left-out", "{items.map(x => <b>{x.name}</b>)}"],
      ["not-yet-supported", "<Local><i>Invented</i></Local>"],
      ["not-yet-supported", "{...props}"],
      ["not-yet-supported", "title={field}"],
      ["not-yet-supported", "{call()}"],
    ])
    // Lists: left-out children are kept apart from attribute diagnostics.
    expect(tree.dropped?.map(({ start, end }) => source.slice(start, end))).toEqual([
      "{slice.title}", "{items.map(x => <b>{x.name}</b>)}", "<Local><i>Invented</i></Local>", "{call()}",
    ])
    const safe = `<><script>bad()</script><svg><text>gone</text></svg><p onClick={call()}>A &amp; &#x1f600; &amp;lt;</p><a href="java&#x73;cript&#58;bad()">Link</a><a href="/safe?a=1&amp;b=2" className="ok">Safe</a><label htmlFor="x">Label</label></>`
    const twin = `<script>bad()</script><svg><text>gone</text></svg><p onclick="call()">A &amp; &#x1f600; &amp;lt;</p><a href="java&#x73;cript&#58;bad()">Link</a><a href="/safe?a=1&amp;b=2" class="ok">Safe</a><label for="x">Label</label>`
    expect(withoutSpans(parseBlockTsx(safe))).toEqual(
      withoutSpans(parseBlockHtml(twin))
    )
    expect(leaves(parseBlockTsx(safe)).map((node) => node.value)).toEqual([
      "A & 😀 &lt;",
      "Link",
      "Safe",
      "Label",
    ])
    const css = `<><style>/* inert */</style><p>Safe</p></>`
    const sheet = parseBlockTsx(css).stylesheets[0]
    expect(css.slice(sheet.contentRange.start, sheet.contentRange.end)).toBe(
      "/* inert */"
    )
    expect(css.slice(sheet.range.start, sheet.range.end)).toBe(
      "<style>/* inert */</style>"
    )
    const spaced = `<p>Same  line\r\n\t next\r   last\n</p>`
    expect(leaves(parseBlockTsx(spaced)).map((node) => node.value)).toEqual([
      "Same  line next last",
    ])
    const large = `<p>${"x".repeat(80_001)}</p>`
    const over = parseBlockTsx(large)
    expect(leaves(over).map((node) => node.value)).toEqual(["x".repeat(80_001)])
    expect(over.warnings).toEqual([])
    expect(parseBlockTsx(source)).toEqual(tree)
  })
})

// Week 1 (release 0.5.4): Create must not drop rows a section maps from data.
describe("parseBlockTsx mapped rows in Create", () => {
  it.each([
    "{items.map(item => <li>{item}</li>)}",
    "{(items.map(item => <li>{item}</li>))}",
    "{items.map(renderItem)}",
    "{items.map(({ name }) => { const label = name; return <li>{label}</li> })}",
    "{[1, 2].map(n => <li>{n}</li>)}",
    "{items?.map(item => <li>{item}</li>)}",
    // Week 1 fix 1: transparent syntax on the call and its callee, and a literal "map" access.
    "{(items.map)(render)}",
    '{items["map"](render)}',
    "{items[`map`](render)}",
    '{items?.["map"](render)}',
    "{items.map!(render)}",
    "{items.map?.(render)}",
    "{(items.map as Render)(render)}",
    "{items.map(render) as ReactNode}",
    "{items.map(render) satisfies ReactNode}",
    "{items.map(render)!}",
  ])("marks a left-out mapped row with the range of the whole expression: %s", (row) => {
    const source = `<section><h2>Team</h2><ul>${row}</ul></section>`
    expect(slices(source, parseBlockTsx(source))).toEqual([["mapped-rows-left-out", row]])
  })

  it.each([
    ["<section><h2 title={items.map(i => i.name)}>Team</h2></section>", "title={items.map(i => i.name)}"],
    ["<section><h2>Team</h2><p>{format(price)}</p></section>", "{format(price)}"],
    ["<section><h2>Team</h2>{open && <p>Hi</p>}</section>", "{open && <p>Hi</p>}"],
  ])("keeps the generic warning for %s", (source, slice) => {
    expect(slices(source, parseBlockTsx(source))).toEqual([["not-yet-supported", slice]])
  })

  // Week 1 fix 1: a drawing drops its expression children through the same check.
  it.each([
    ['<section><h2>Sales</h2><svg>{points.map(p => <circle cx={p.x} cy={p.y} r="3" />)}</svg></section>',
      '{points.map(p => <circle cx={p.x} cy={p.y} r="3" />)}'],
    ['<section><h2>Sales</h2><svg><path d="M0 0h4" /><g>{(points.map)(dot)}</g></svg></section>', "{(points.map)(dot)}"],
  ])("marks a mapped row inside a drawing: %s", (source, row) => {
    const warnings = slices(source, parseBlockTsx(source))
    expect(warnings).toContainEqual(["mapped-rows-left-out", row])
    expect(warnings.map(([code]) => code)).not.toContain("not-yet-supported")
  })

  it("keeps the generic warning for an ordinary drawing expression and a map in a drawing attribute", () => {
    const plain = '<section><h2>Sales</h2><svg><path d="M0 0h4" />{label}</svg></section>'
    expect(slices(plain, parseBlockTsx(plain))).toEqual([["not-yet-supported", "{label}"]])
    const attribute = '<section><h2>Sales</h2><svg><path d={points.map(p => p.x).join(" ")} /><path d="M0 0h4" /></svg></section>'
    expect(slices(attribute, parseBlockTsx(attribute))).toEqual([["removed-attribute", 'd={points.map(p => p.x).join(" ")}']])
  })

  // Week 1 fix 2: one rule over what Create leaves out. A left-out JSX child is refused at its
  // own range when a map is invoked anywhere inside it, whatever the spelling or the depth.
  it.each([
    ['<ul>{items[("map")](render)}</ul>', '{items[("map")](render)}'],
    ['<ul>{items["map" as const](render)}</ul>', '{items["map" as const](render)}'],
    ["{ok && (<ul>{items.map(render)}</ul>)}", "{ok && (<ul>{items.map(render)}</ul>)}"],
    // Week 1 fix 3: an ordinary condition that holds a direct map stays refused.
    ["{ok && items.map(render)}", "{ok && items.map(render)}"],
    ["<ul>{items.map.call(items, render)}</ul>", "{items.map.call(items, render)}"],
    ["<ul>{items.map.apply(items, [render])}</ul>", "{items.map.apply(items, [render])}"],
    ["<ul>{items.map.bind(items)(render)}</ul>", "{items.map.bind(items)(render)}"],
    ["<Card>{items.map(render)}</Card>", "<Card>{items.map(render)}</Card>"],
    ["<ul>{(0, items.map)(render)}</ul>", "{(0, items.map)(render)}"],
    ["<ul>{(track(), items.map(render))}</ul>", "{(track(), items.map(render))}"],
    // Week 1 fix 3: a comma inside the key.
    ['<ul>{items[(track(), "map")](render)}</ul>', '{items[(track(), "map")](render)}'],
    // A map that makes no rows is refused too: the rule reads the call, not its use.
    ['<p>{items.map(name).join(", ")}</p>', '{items.map(name).join(", ")}'],
    ["<style>{items.map(rule)}</style>", "{items.map(rule)}"],
  ])("refuses a left-out child that invokes map: %s", (part, dropped) => {
    const source = `<section><h2>Team</h2>${part}</section>`
    expect(slices(source, parseBlockTsx(source))).toEqual([["mapped-rows-left-out", dropped]])
  })

  it.each([
    ["<svg><>{points.map(dot)}</></svg>", "<>{points.map(dot)}</>"],
    ['<svg><path d="M0 0h4" /><text>{points.map(label)}</text></svg>', "<text>{points.map(label)}</text>"],
    ['<svg><path d="M0 0h4" /><g fill="url(#fade)">{points.map(dot)}</g></svg>', '<g fill="url(#fade)">{points.map(dot)}</g>'],
  ])("refuses a drawing part left out with a map inside, once: %s", (drawing, dropped) => {
    const source = `<section><h2>Sales</h2>${drawing}</section>`
    const warnings = slices(source, parseBlockTsx(source))
    expect(warnings.filter(([, slice]) => slice === dropped)).toEqual([["mapped-rows-left-out", dropped]])
    expect(warnings.map(([code]) => code)).not.toContain("not-yet-supported")
  })

  it.each([
    ["<p>{location.map}</p>", [["not-yet-supported", "{location.map}"]]],
    ["<Card title={items.map(i => i.name)} />", [["not-yet-supported", "<Card title={items.map(i => i.name)} />"]]],
    ["{ok && <p title={items.map(i => i.name)}>Hi</p>}", [["not-yet-supported", "{ok && <p title={items.map(i => i.name)}>Hi</p>}"]]],
    ["<ul>{...items.map(render)}</ul>", [["not-yet-supported", "{...items.map(render)}"]]],
    ['<svg><path d="M0 0h4" /></svg>', []],
    // A closed part goes as a whole, as before, whatever it holds.
    ["<nav hidden><ul>{items.map(render)}</ul></nav>", [["hidden-part", "<nav hidden>"]]],
  ])("keeps the result it gave before for a left-out part that invokes no map in its rows: %s", (part, expected) => {
    const source = `<section><h2>Team</h2>${part}</section>`
    expect(slices(source, parseBlockTsx(source))).toEqual(expected)
  })

  // Week 1 fix 3: a top-level statement that is not JSX is not a left-out child. It keeps the
  // line warning and range it had at 4e12ad34, whatever it calls, and the JSX beside it is kept.
  it.each([
    ["console.log([1,2].map(String)); <section><h2>Team</h2></section>", "console.log([1,2].map(String))", 1],
    ["items.map(i => <li>{i}</li>)", "items.map(i => <li>{i}</li>)", 0],
    ["export default function Team(){return items.map(i => <li key={i}>{i}</li>)}",
      "export default function Team(){return items.map(i => <li key={i}>{i}</li>)}", 0],
  ])("keeps the line warning for a top-level statement that is not JSX: %s", (source, warned, roots) => {
    const tree = parseBlockTsx(source)
    expect(slices(source, tree)).toEqual([["not-yet-supported", warned]])
    expect(tree.roots).toHaveLength(roots)
  })

  // Week 1 fix 3, documented limit (docs/planning/supported-limits.md, owner rule 2026-12-12):
  // a map reached through more than one indirection or a conditional callee is left out with
  // the line warning, not refused.
  it.each([
    "{items.map.bind(items).call(null, render)}",
    "{(ok ? items.map : other.map).call(items, render)}",
  ])("leaves out a composed map call with the line warning (documented limit): %s", (part) => {
    const source = `<section><h2>Team</h2>${part}</section>`
    expect(slices(source, parseBlockTsx(source))).toEqual([["not-yet-supported", part]])
  })

  it("keeps a comment child silent and leaves Initial mode unchanged", () => {
    expect(parseBlockTsx("<section><h2>Team</h2>{/* rows */}</section>").warnings).toEqual([])
    const source = "<section><h2>Team</h2><ul>{items.map(renderItem)}</ul></section>"
    expect(parseBlockTsx(source, "initial").warnings.map(w => w.code)).not.toContain("mapped-rows-left-out")
  })
})

describe("parseBlockTsx component that only returns markup", () => {
  const bare = `<section className="p-4"><h1>Title</h1></section>`
  const same = (source: string, warnings: string[] = []) => {
    const tree = parseBlockTsx(source)
    expect(withoutSpans({ ...tree, warnings: [] })).toEqual(withoutSpans({ ...parseBlockTsx(bare), warnings: [] }))
    expect(tree.warnings.map((w) => w.code)).toEqual(warnings)
  }
  it("reads the returned markup like a bare paste", () => {
    same(`export default function Hero() { return (${bare}) }`)
    same(`function Hero() { return ${bare}; }`)
    same(`export const Hero = () => (${bare})`)
    same(`const Hero = function () { return ${bare} }`)
    same(`export default () => ${bare}`)
    same(`export default (function () { return (${bare}) })`)
    same(`export function Hero() { return ${bare} }`)
    same(`const Hero = (() => ${bare})`)
  })
  it("keeps the import warning and unwraps one component only", () => {
    same(`import x from "y"\nexport default function Hero() { return ${bare} }`, ["not-yet-supported"])
    const two = `function A() { return ${bare} }\nexport default function B() { return <p>Second</p> }`
    const tree = parseBlockTsx(two)
    expect(leaves(tree).map((n) => n.value)).toEqual(["Second"])
    expect(slices(two, tree)).toEqual([["not-yet-supported", `function A() { return ${bare} }`]])
  })
  it.each([
    `function Hero({ title }) { return <h1>x</h1> }`,
    `function Hero() { const a = 1; return <h1>{a}</h1> }`,
    `async function Hero() { return <h1>x</h1> }`,
    `function Hero() { return <ul>{items.map((i) => <li>{i}</li>)}</ul> }`,
    `function Hero() { return <div>{open && <p>x</p>}</div> }`,
    `function Hero() { return <div>{open ? <p>x</p> : null}</div> }`,
    `const { Hero = () => <section>Actual</section> } = () => <section>Wrong</section>`,
    `const [Hero] = () => <section/>`,
    `const Hero! = () => <section/>`,
    `const Hero = (() => <section/>) as any`,
    `const Hero = make(() => <section/>)`,
    `const Hero = (() => <section/>) satisfies Function`,
    `const Hero = (other, () => <section/>)`,
    `function* Hero() { return <section/> }`,
    `function Hero<T>() { return <section/> }`,
    `declare function Hero(): any`,
    `function Hero(): any;`,
    `declare function Hero() { return <section/> }`,
    `declare const Hero = () => <section/>`,
    `@decorate function Hero() { return <section/> }`,
    `@decorate export default () => <section/>`,
    `const Hero = async () => <section/>`,
    `let Hero = () => <section><h2>Title</h2></section>`,
    `var Hero = () => <section><h2>Title</h2></section>`,
    `export let Hero = () => <section><h2>Title</h2></section>`,
    `using Hero = () => <section><h2>Title</h2></section>`,
    `const Hero = () => <h1>x</h1>, Other = () => <p>y</p>`,
  ])("refuses %s as before", (source) => {
    const tree = parseBlockTsx(source)
    expect(tree.roots).toEqual([])
    expect(tree.warnings.some((w) => w.code === "not-yet-supported")).toBe(true)
  })
})
