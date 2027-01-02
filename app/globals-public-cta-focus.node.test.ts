import { readFileSync } from "node:fs"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { scanCss, walkCss } from "@/lib/design-system/css-scan"
import { parseScript, walkScript } from "@/lib/design-system/source-scan"
import { buttonVariants as adminButton } from "@/components/ui/button"
import { buttonVariants as siteButton } from "@/lib/site/parts.generated"
import { compileStylesheet, stylesheetText, type CssRoot } from "@/test-utils/stylesheets"

const CTA_SELECTOR = "[data-public-ui] .public-cta-focus:focus-visible"
const classTokens = (value: string) => value.split(/\s+/).filter(Boolean)

// Real class strings, read from the source so a later edit is checked too.
function literalsIn(path: string, pick: (node: ts.Node) => boolean): string[] {
  const source = parseScript({ path, content: readFileSync(path, "utf8") })
  const tokens: string[] = []
  walkScript(source, (node) => {
    if (!pick(node)) return
    walkScript(node, (inner) => {
      if (ts.isStringLiteralLike(inner)) tokens.push(...classTokens(inner.text))
    })
  })
  return tokens
}
// The button of formulacms that the public blocks use. A site owner can have a button of their own.
const siteButtonFile = "lib/site/templates/ui/button.tsx"
const onBrandClasses = () =>
  literalsIn("components/blocks/render-helpers.tsx", (node) =>
    ts.isVariableDeclaration(node) && node.name.getText() === "ON_BRAND_VARIANT")

type Rule = Parameters<Parameters<CssRoot["walkRules"]>[0]>[0]
const unescape = (value: string) => value.replace(/\\(.)/g, "$1")
function layerOf(node: Rule): string {
  for (let parent = node.parent as { type: string; name?: string; params?: string; parent?: unknown } | undefined; parent; parent = parent.parent as typeof parent) {
    if (parent.type === "atrule" && parent.name === "layer") return parent.params ?? ""
  }
  return ""
}
// The bodiless @layer statement that lists site-blocks names every layer in cascade order.
function layerOrder(root: CssRoot): string[] {
  const statement = root.nodes.find((node) => node.type === "atrule" && (node as { name: string }).name === "layer" && !(node as { nodes?: unknown }).nodes && (node as { params: string }).params.includes("site-blocks")) as { params: string }
  return statement.params.split(",").map((name) => name.trim())
}
// Specificity of one selector as a number: (ids, classes/attributes/pseudo-classes, types).
function specificity(selector: string): number {
  let rest = selector
  // :where() counts for nothing, with all the brackets inside it: the rule for `dark:` has some.
  for (let at = rest.indexOf(":where("); at >= 0; at = rest.indexOf(":where(")) {
    let end = at + ":where".length
    for (let open = 0; end === at + ":where".length || open > 0; end += 1) open += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0
    rest = rest.slice(0, at) + rest.slice(end)
  }
  // :is() and :not() take the specificity of the heaviest selector in their list, from the inside out.
  const list = /:(?:is|not)\(([^()]*)\)/g
  while (rest.search(list) >= 0) rest = rest.replace(list, (_m, one: string) => ` ${one.split(",").toSorted((a, b) => specificity(b) - specificity(a))[0]} `)
  const ids = (rest.match(/#[\w-]+/g) ?? []).length
  const classes = (rest.match(/\.(?:\\.|[\w-])+|\[[^\]]*\]|(?<!:):[\w-]+/g) ?? []).length
  return ids * 10000 + classes * 100
}

describe.each([
  { path: "app/globals.css", button: "components/ui/button.tsx", variants: adminButton },
  { path: "app/site.css", button: siteButtonFile, variants: siteButton },
])(
  "public CTA focus in $path, with $button",
  ({ path, button, variants }) => {
    const source = stylesheetText(path)
    const scan = scanCss(source)

    it("defines one opaque focus token in the shared public scope", () => {
      const tokens: { value: string; scoped: boolean }[] = []
      walkCss(scan.nodes, (node, ancestors) => {
        if (
          node.kind !== "declaration" ||
          node.property !== "--public-cta-focus"
        ) {
          return
        }
        tokens.push({
          value: node.value.trim(),
          scoped:
            ancestors.some(
              (parent) =>
                parent.kind === "rule" && parent.selector === "[data-public-ui]"
            ) &&
            ancestors.some(
              (parent) =>
                parent.kind === "at-block" &&
                parent.name === "layer" &&
                parent.params === "public-tokens"
            ),
        })
      })
      expect(tokens).toEqual([{ value: "#737373", scoped: true }])
    })

    it("replaces the ring with a scoped solid offset outline in utilities", () => {
      const rules: string[][] = []
      walkCss(scan.nodes, (node, ancestors) => {
        if (
          node.kind !== "rule" ||
          node.selector !==
            "[data-public-ui] .public-cta-focus:focus-visible" ||
          !ancestors.some(
            (parent) =>
              parent.kind === "at-block" &&
              parent.name === "layer" &&
              parent.params === "utilities"
          )
        )
          return
        rules.push(
          node.children.flatMap((child) =>
            child.kind === "at-statement" && child.name === "apply"
              ? child.params.trim().split(/\s+/)
              : []
          )
        )
      })
      expect(rules).toEqual([
        [
          "ring-0",
          "outline-solid",
          "outline-2",
          "outline-offset-2",
          "outline-(--public-cta-focus)",
        ],
      ])
    })

    it("compiles the CTA outline in utilities", async () => {
      const compiled = await compileStylesheet(source)

      const outlines: { layer: string; declarations: Record<string, string> }[] = []
      compiled.walkRules((rule) => {
        if (rule.selector !== "[data-public-ui] .public-cta-focus:focus-visible") {
          return
        }

        let layer = ""
        for (
          let parent: typeof rule.parent | CssRoot["parent"] = rule.parent;
          parent;
          parent = parent.parent
        ) {
          if (parent.type === "atrule" && parent.name === "layer") {
            layer = parent.params
            break
          }
        }
        const declarations: Record<string, string> = {}
        rule.walkDecls((decl) => {
          declarations[decl.prop] = decl.value.trim()
        })
        outlines.push({ layer, declarations })
      })

      expect(outlines).toHaveLength(1)
      expect(outlines[0].layer).toBe("utilities")
      expect(outlines[0].declarations).toMatchObject({
        "outline-color": "var(--public-cta-focus)",
        "outline-style": "solid",
        "outline-width": "2px",
        "outline-offset": "2px",
      })
    })

    it("keeps the CTA outline over every button focus utility (guard for finding 1: keyboard focus, every variant, plain and on brand, light and dark)", async () => {
      const buttonClasses = literalsIn(button, ts.isSourceFile)
      expect(buttonClasses).toEqual(expect.arrayContaining(classTokens(variants())))
      const known = ["outline-none", "focus-visible:ring-3"]
      const candidates = [...new Set([...buttonClasses, ...onBrandClasses(), ...known, "public-cta-focus"])]
      expect(candidates).toContain("bg-brand-foreground")
      const inline = candidates.map((name) => name.replace(/(["\\])/g, "\\$1")).join(" ")
      const root = await compileStylesheet(`${source}\n@source inline("${inline}");`)
      const layers = layerOrder(root)
      const ranked: { selector: string; layer: number; spec: number; order: number }[] = []
      let order = 0
      root.walkRules((rule) => {
        order += 1
        const names = [...rule.selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map((match) => unescape(match[1]))
        const own = rule.selector === CTA_SELECTOR || names.some((name) => candidates.includes(name))
        let touches = false
        rule.walkDecls((decl) => {
          if (/^(outline|box-shadow$|--tw-ring-|--tw-shadow)/.test(decl.prop)) touches = true
        })
        if (own && touches) ranked.push({ selector: rule.selector, layer: layers.indexOf(layerOf(rule)), spec: specificity(rule.selector), order })
      })
      const cta = ranked.filter((rule) => rule.selector === CTA_SELECTOR)
      expect(cta).toHaveLength(1)
      const key = (rule: { layer: number; spec: number; order: number }) => [rule.layer, rule.spec, rule.order]
      const beats = (a: number[], b: number[]) => a.find((value, index) => value !== b[index]) === undefined ? false : a[a.findIndex((value, index) => value !== b[index])] > b[a.findIndex((value, index) => value !== b[index])]
      const competing = ranked.filter((rule) => rule.selector !== CTA_SELECTOR)
      for (const name of known) expect(competing.some((rule) => unescape(rule.selector).includes(`.${name}`)), name).toBe(true)
      expect(competing.filter((rule) => !beats(key(cta[0]), key(rule))).map((rule) => rule.selector)).toEqual([])
    })

    it("lets a site owner's block-layer focus outline beat the CTA rule (guard for the owner cascade rule)", async () => {
      const owner = "@layer site-blocks { [data-public-ui] .owner-cta:focus-visible { outline-color: rgb(255, 0, 0); outline-width: 4px; } }"
      const root = await compileStylesheet(`${source}\n@source inline("owner-cta public-cta-focus");\n${owner}`)
      const names = layerOrder(root)
      expect(names.at(-1)).toBe("site-blocks")
      expect(names.indexOf("site-blocks")).toBeGreaterThan(names.indexOf("utilities"))
      let ownerLayer = ""
      root.walkRules((rule) => { if (rule.selector === "[data-public-ui] .owner-cta:focus-visible") ownerLayer = layerOf(rule) })
      expect(ownerLayer).toBe("site-blocks")
    })
  }
)
