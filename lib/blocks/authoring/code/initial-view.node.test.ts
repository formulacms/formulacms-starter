import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import ts from "typescript"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import type { BlockTree, TreeNode } from "./tree"

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}.tsx.txt`, import.meta.url), "utf8")
const all = (roots: TreeNode[]): TreeNode[] =>
  roots.flatMap((n) => (n.kind === "element" ? [n, ...all(n.children)] : [n]))
const copy = (tree: BlockTree) =>
  all(tree.roots)
    .filter((n) => n.kind === "text")
    .map((n) => n.value)
const losses = (source: string, tree: BlockTree, code: string) =>
  tree.warnings
    .filter((w) => w.code === code)
    .map((w) => source.slice(w.range.start, w.range.end))
function inert(tree: BlockTree) {
  for (const n of all(tree.roots))
    if (n.kind === "element") {
      expect(n.tag).not.toMatch(
        /^(form|fieldset|legend|label|button|input|textarea|select|option|script)$/
      )
      for (const a of n.attrs) {
        expect(a.name).not.toMatch(
          /^(on|value|defaultvalue|checked|name|action|method|tabindex|autofocus|aria-checked|aria-expanded|aria-haspopup|type)/i
        )
        expect(a.value).not.toMatch(/^(javascript|data):/i)
      }
    }
}
function located(source: string, tree: BlockTree) {
  const keys = tree.warnings.map(
    (w) => `${w.range.start}:${w.range.end}:${w.code}`
  )
  expect(new Set(keys).size).toBe(keys.length)
  expect(tree.warnings).toEqual(
    [...tree.warnings].sort(
      (a, b) =>
        a.range.start - b.range.start ||
        a.range.end - b.range.end ||
        a.code.localeCompare(b.code)
    )
  )
  for (const w of tree.warnings) {
    expect(w.range.start).toBeGreaterThanOrEqual(0)
    expect(w.range.end).toBeLessThanOrEqual(source.length)
    expect(source.slice(w.range.start, w.range.end).length).toBeGreaterThan(0)
  }
  inert(tree)
}

describe("C03 deterministic initial view", () => {
  // Independent fixture visibility windows, not ranges obtained from the parser.
  const cases = [
    ...[
      ["contact-slice", [[18, 32], [185, 501]]],
      ["cookie-banner", [[7, 14]]],
      ["header", [[98, 117]]],
      ["competing-returns", []],
    ].map(([name, lines]) => ({
      name: `C03 fixture ${name}`,
      source: fixture(name as string),
      lines: lines as number[][],
      expected: undefined as string[] | undefined,
    })),
    {
      name: "C03 review1 finding 1: shadowed state defers with located warnings",
      source: 'import {useState} from "react"; export default function X(){const [open]=useState(false); {const open=true; if(open) return <section>Shown</section>;} return <section>Fallback</section>;}',
      lines: [], expected: [],
    },
    {
      name: "C03 review1 finding 1: shadowed options use the inner declaration",
      source: 'const options=[{label:"Outer"}]; export default function X(){const options=[{label:"Inner"}]; return <section><form>{options.map(({label})=><label>{label}</label>)}</form></section>;}',
      lines: [[1, 1]], expected: ["Inner"],
    },
    {
      name: "C03 review1 finding 2: dead caption branches contribute no copy",
      source: 'const options=[{label:"Hidden"}]; export default function X(){return <section><form>{options.map(({label})=><label>{false && <span>{label}</span>}</label>)}</form></section>;}',
      lines: [], expected: [],
    },
    {
      name: "C03 review1 finding 3: JavaScript string characters stay literal",
      source: '<section>{"\\x26amp;"}</section>',
      lines: [[1, 1]], expected: ["&amp;"],
    },
    {
      name: "C03 fixcheck1 finding 1: textarea defaults never become captions",
      source: 'export default function X(){const options=[{label:"Private"}]; return <section><form>{options.map(({label})=><label><textarea>{label}</textarea></label>)}</form></section>}',
      lines: [], expected: [],
    },
    {
      name: "C03 fixcheck1 finding 2: spread-overridden labels defer",
      source: 'export default function X(){const override={label:"Shown"}; const options=[{label:"Hidden",...override}]; return <section><form>{options.map(({label})=><label>{label}</label>)}</form></section>}',
      lines: [], expected: [],
    },
    {
      name: "C03a review1 finding 1: nested children replace the children attribute",
      source: 'const Card=({children})=><h3>{children}</h3>; export default()=> <section><Card children="Hidden">Visible</Card></section>',
      lines: [[1, 1]], expected: ["Visible"],
    },
    {
      name: "C03a review1 finding 2: key is an unbound prop with a located warning",
      source: 'const Card=({key})=><h3>{key}</h3>; export default()=> <section><Card key="internal-id"/></section>',
      lines: [], expected: [],
    },
    {
      name: "C03a fixcheck1 finding 1: comment-only children preserve the children attribute",
      source: 'const Card=({children})=><h3>{children}</h3>; export default()=> <section><Card children="Visible">{/* note */}</Card></section>',
      lines: [[1, 1]], expected: ["Visible"],
    },
    {
      name: "C03a fixcheck1 finding 1: indentation-only children preserve the children attribute",
      source: 'const Card=({children})=><h3>{children}</h3>; export default()=> <section><Card children="Visible">\n    \n  </Card></section>',
      lines: [[1, 1]], expected: ["Visible"],
    },
    {
      name: "C03a fixcheck1 finding 1: p.children preserves the attribute with comment-only children",
      source: 'const Card=(p)=><h3>{p.children}</h3>; export default()=> <section><Card children="Visible">{/* note */}</Card></section>',
      lines: [[1, 1]], expected: ["Visible"],
    },
  ]
  it.each(cases)("$name — visible source and literal characters, twice", ({ name, source, lines, expected }) => {
    const ast = ts.createSourceFile("guard.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const literals = new Map<string, ts.Node>()
    const collect = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isJsxText(node))
        literals.set(`${ts.isJsxText(node) ? node.pos : node.getStart(ast)}:${node.end}`, node)
      ts.forEachChild(node, collect)
    }
    collect(ast)
    const first = parseBlockTsx(source, "initial")
    for (const tree of [first, parseBlockTsx(source, "initial")]) {
      expect(tree).toEqual(first)
      if (expected) expect(copy(tree)).toEqual(expected)
      for (const hidden of ["Private", "Hidden", "internal-id"])
        expect(copy(tree).join(""), "no suppressed, replaced or reserved prop text in any row").not.toContain(hidden)
      if (name.includes("C03a review1 finding 2"))
        expect(losses(source, tree, "not-yet-supported")).toContain("{key}")
      if (name.includes("C03 fixcheck1"))
        expect(losses(source, tree, "not-yet-supported")).toContainEqual(
          expect.stringContaining("options.map")
        )
      if (name.includes("shadowed state"))
        expect(losses(source, tree, "competing-return")).toEqual([
          "return <section>Shown</section>;", "return <section>Fallback</section>;",
        ])
      if (name.includes("shadowed options")) {
        const leaf = all(tree.roots).find((n) => n.kind === "text")!
        expect(leaf.range.start).toBe(source.indexOf('"Inner"'))
      }
      for (const leaf of all(tree.roots)) {
        if (leaf.kind !== "text") continue
        const node = literals.get(`${leaf.range.start}:${leaf.range.end}`)
        expect(node, "each leaf has an original literal span").toBeDefined()
        const startLine = ast.getLineAndCharacterOfPosition(leaf.range.start).line + 1
        const endLine = ast.getLineAndCharacterOfPosition(leaf.range.end - 1).line + 1
        expect(lines.some(([start, end]) => startLine >= start && endLine <= end)).toBe(true)
        if (node && ts.isStringLiteral(node)) expect(leaf.value).toBe(node.text)
        else {
          const raw = source.slice(leaf.range.start, leaf.range.end)
          // JSX folds multiline indentation; single-line spaces remain significant.
          if (!/[\r\n]/.test(raw)) expect(leaf.value).toBe(raw.replace(/\t/g, " "))
          else expect(leaf.value.trim()).toBe(raw.trim().replace(/\s+/g, " "))
        }
      }
      located(source, tree)
    }
  })

  it("C03-1 retains assessment and proven form captions without live or private state", () => {
    const source = fixture("contact-slice"),
      tree = parseBlockTsx(source, "initial")
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      "a7611834dd0e86365c6225645b6c1c83e72c8db8101310be737d9bdbb4656f3c"
    )
    const labels = [
      "Full name",
      "Email",
      "Phone",
      "Property address",
      "Additional context",
    ]
    const options = [
      "Residential home or apartment",
      "Restaurant or food service",
      "Multi-unit building or condo",
      "School, daycare or institution",
      "Heritage or historic property",
      "Other",
      "Planning ahead",
      "Recent sighting",
      "Active signs",
      "Recurring issue",
    ]
    expect(copy(tree).join(" ")).toContain("assessment")
    for (const label of [...labels, ...options]) {
      expect(copy(tree)).toContain(label)
      const leaf = all(tree.roots).find(
        (n) => n.kind === "text" && n.value === label
      )!
      expect(source.slice(leaf.range.start, leaf.range.end)).toBe(
        JSON.stringify(label)
      )
    }
    expect(copy(tree).filter((s) => options.includes(s))).toEqual(options)
    expect(copy(tree).join(" ")).not.toMatch(
      /Request received|Thank you|Name is required|you@example|1960s triplex/
    )
    expect(losses(source, tree, "static-form")).toEqual([
      '<form onSubmit={handleSubmit} noValidate className="space-y-8">',
    ])
    expect(losses(source, tree, "skipped-return")).toHaveLength(1)
    expect(losses(source, tree, "skipped-return")[0]).toContain("CheckCircle")
    expect(losses(source, tree, "not-yet-supported")).toContainEqual(
      expect.stringContaining("PROPERTY_TYPES.map")
    )
    located(source, tree)
  })

  it("C03-2 keeps the consent dialog and both inert actions without inferred consent", () => {
    const source = fixture("cookie-banner"),
      tree = parseBlockTsx(source, "initial")
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      "10ad46ffdf69212e71ffaa7c760384a43142f14b1a84fcdf89b027d9e3a09bb3"
    )
    expect(copy(tree)).toContain("Accept all")
    expect(copy(tree)).toContain("Essential only")
    expect(
      all(tree.roots).some(
        (n) =>
          n.kind === "element" &&
          n.attrs.some((a) => a.name === "role" && a.value === "dialog")
      )
    ).toBe(true)
    expect(
      all(tree.roots).some(
        (n) => n.kind === "element" && n.attrs.some((a) => a.name === "href")
      )
    ).toBe(false)
    expect(losses(source, tree, "skipped-return")).toEqual(["return null"])
    expect(losses(source, tree, "static-control")).toHaveLength(2)
    expect(losses(source, tree, "removed-attribute")).toEqual([
      "onClick={() => setShown(false)}",
      "onClick={() => setShown(false)}",
    ])
    located(source, tree)
  })

  it("C03-3 keeps visible Header links and locates each closed navigation branch", () => {
    const source = fixture("header"),
      tree = parseBlockTsx(source, "initial")
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      "8217e75cd5a23a006a7ba67f617798aed7d673b94181266af48cda7d1e3b5091"
    )
    expect(copy(tree)).toEqual(
      expect.arrayContaining(["Blog", "Contact", "Start a project "])
    )
    expect(copy(tree).join(" ")).not.toMatch(
      /Discovery workshops|Resources|Book a free call|Not sure what you need/
    )
    expect(copy(tree).filter((s) => s === "Blog")).toHaveLength(1)
    const hidden = losses(source, tree, "hidden-navigation")
    expect(hidden).toHaveLength(3)
    expect(hidden[0]).toMatch(/^\{open === 'services' &&/)
    expect(hidden[1]).toMatch(/^\{open === 'studio' &&/)
    expect(hidden[2]).toMatch(/^\{mobile &&/)
    expect(
      all(tree.roots)
        .filter((n) => n.kind === "element")
        .flatMap((n) => n.attrs)
        .filter((a) => a.name === "href")
        .map((a) => a.value)
    ).toEqual(["#top", "#blog", "#contact", "#contact"])
    located(source, tree)
  })

  it("C03-4 returns EMPTY on unknown competition and keeps only proven independent roots", () => {
    const source = fixture("competing-returns"),
      tree = parseBlockTsx(source, "initial")
    expect(tree.roots).toEqual([])
    expect(tree.stylesheets).toEqual([])
    expect(losses(source, tree, "competing-return")).toEqual([
      "return <section>First</section>",
      "return <section>Second</section>",
    ])
    located(source, tree)
    const branches =
      'import {useState} from "react"; export default function X(){ const [open] = useState(null); if(open === "yes") return <section>Wrong</section>; return <section>Right</section> }'
    expect(copy(parseBlockTsx(branches, "initial"))).toEqual(["Right"])
    const shadowed =
      'import {useState} from "react"; export default function X(useState: unknown){ const [open] = useState(false); if(open) return <section>First</section>; return <section>Second</section> }'
    expect(parseBlockTsx(shadowed, "initial").roots).toEqual([])
    const callbacks =
      "export const X = () => { const helper = () => <section>Wrong</section>; function later(){ return <section>Also wrong</section> }; return <article>Chosen</article> }"
    const chosen = parseBlockTsx(callbacks, "initial")
    expect(copy(chosen)).toEqual(["Chosen"])
    expect(chosen.roots[0]).toMatchObject({ tag: "section", implied: true })
    const damaged =
      "export default function X( { return <section>Damaged</section> }"
    const damagedTree = parseBlockTsx(damaged, "initial")
    expect(damagedTree.roots).toEqual([])
    expect(damagedTree.warnings.some((w) => w.code.startsWith("syntax-"))).toBe(
      true
    )
    const accordion =
      'import {useState} from "react"; export default function X(){const [open] = useState(false); return <section><button aria-controls="answer" aria-expanded={open} onClick={() => setOpen(true)}>Question</button>{open && <div id="answer" role="region">Available answer</div>}</section>}'
    const expanded = parseBlockTsx(accordion, "initial")
    expect(copy(expanded)).toEqual(["Question", "Available answer"])
    expect(losses(accordion, expanded, "static-expansion")).toEqual([
      '{open && <div id="answer" role="region">Available answer</div>}',
    ])
    inert(expanded)
    const unprovenCaptions =
      'const choices = [{label:"Not proven visible"}]; export default function X(){return <section><form>{choices.map(({label}) => {if (unknown) return null; return <label>{label}</label>})}</form></section>}'
    const deferred = parseBlockTsx(unprovenCaptions, "initial")
    expect(copy(deferred)).not.toContain("Not proven visible")
    expect(losses(unprovenCaptions, deferred, "not-yet-supported")).toEqual([
      "{choices.map(({label}) => {if (unknown) return null; return <label>{label}</label>})}",
    ])
    const siblings =
      "<><section>First<style>{bad}</style></section><section>Second<style>bad{}</style></section></>"
    const first = parseBlockTsx(siblings, "initial")
    expect(copy(first)).toEqual(["First"])
    expect(first.stylesheets).toEqual([])
    expect(losses(siblings, first, "extra-section")).toEqual([
      "<section>Second<style>bad{}</style></section>",
    ])
    const html =
      '<form action="/submit" data-token="private"><label>Name<input value="private"></label><textarea>private default</textarea><select><option value="private">Public caption</option></select><button onclick="submit()">Send</button><a href="/real">Link</a><details><summary>More</summary>Answer</details></form><section>Extra<style>extra{}</style></section>'
    const staticTree = parseBlockHtml(html, "initial")
    expect(copy(staticTree).join(" ")).toContain("Public caption")
    expect(copy(staticTree).join(" ")).not.toMatch(/private|Extra/)
    expect(
      all(staticTree.roots)
        .filter((n) => n.kind === "element")
        .map((n) => n.tag)
    ).toEqual(expect.arrayContaining(["details", "summary", "a"]))
    expect(staticTree.stylesheets).toEqual([])
    expect(losses(html, staticTree, "static-form")).toEqual([
      '<form action="/submit" data-token="private">',
    ])
    expect(losses(html, staticTree, "removed-attribute")).toEqual(
      expect.arrayContaining([
        'action="/submit"',
        'data-token="private"',
        'value="private"',
        'onclick="submit()"',
      ])
    )
    located(html, staticTree)
    expect(parseBlockHtml(html, "initial")).toEqual(staticTree)
  })

  it("C03-5 repeats entire fixture results including losses and original UTF-16 locations", () => {
    for (const name of [
      "contact-slice",
      "cookie-banner",
      "header",
      "competing-returns",
    ]) {
      const source = fixture(name),
        first = parseBlockTsx(source, "initial")
      expect(parseBlockTsx(source, "initial")).toEqual(first)
      located(source, first)
    }
    const source = "<><section>😀</section><section>Other</section></>"
    expect(
      losses(source, parseBlockTsx(source, "initial"), "extra-section")
    ).toEqual(["<section>Other</section>"])
    const large = `<section>${"x".repeat(80_001)}</section>`
    for (const parse of [parseBlockTsx, parseBlockHtml]) {
      const tree = parse(large, "initial")
      expect(copy(tree)[0]).toHaveLength(80_001)
      expect(tree.warnings.map(w => w.code)).not.toContain("paste-over-budget")
    }
  })
})
