import ts from "typescript"

// Only a retained dark: variant scoped the original light styles. Other
// authored dark markers suppress additions but preserve that original CSS.
export function darkDesign() {
  let authored = false
  let variant = false

  function observe(name: string, value: string, retained = true) {
    if (name === "class") {
      if (retained && value.split(":").slice(0, -1).includes("dark")) variant = true
      if (retained && value === "dark") authored = true
      // Arbitrary selectors may be filtered from JSX. Respect their intent
      // without allowing unsupported classes through the safety filter.
      if (/\[[^[\]]*\.dark(?![a-zA-Z0-9-]|\\)/.test(value)) authored = true
    } else if ((name === "data-theme" || name === "data-mode") && value.trim().toLowerCase() === "dark") {
      authored = true
    }
  }

  function apply(original: string) {
    const rendererBody = variant || authored ? original : addDarkTwins(original)
    return { rendererBody, scopeLight: variant || rendererBody !== original }
  }
  return { observe, apply }
}

/** The class of the site for a grey one, in light and in dark. */
export const greyTwins = new Map([
  ["bg-white", "bg-background"],
  ["text-black", "text-foreground"],
])
for (const family of ["gray", "slate", "zinc", "neutral", "stone"]) {
  for (const shade of [50, 100, 200, 300]) greyTwins.set(`bg-${family}-${shade}`, "bg-muted")
  for (const shade of [400, 500, 600]) greyTwins.set(`text-${family}-${shade}`, "text-muted-foreground")
  for (const shade of [700, 800, 900, 950]) greyTwins.set(`text-${family}-${shade}`, "text-foreground")
}

const layout = /^bg-(cover|contain|auto|center|top|bottom|left|right|left-top|left-bottom|right-top|right-bottom|no-repeat|repeat|repeat-x|repeat-y|repeat-round|repeat-space|fixed|local|scroll|clip-\w+|origin-\w+|blend-[\w-]+|none|size-.*|position-.*)$/

/** Whether a tag has a background of its own that is not one white or pale grey. */
export function isPanel(tokens: string[]) {
  const backgrounds = new Set<string>()
  for (const token of tokens) {
    const base = token.replace(/^!|!$/g, "")
    if (!base.startsWith("bg-") || layout.test(base)) continue
    const colour = base.split("/")[0]
    if (colour === "bg-transparent") continue
    // Only white and pale neutrals (including translucent ones) are safe.
    if (!greyTwins.has(colour)) return true
    backgrounds.add(base)
  }
  return backgrounds.size > 1
}

function twins(tokens: string[]) {
  const additions = new Set<string>()
  for (const token of tokens) {
    const state = token.startsWith("hover:") ? "hover:" : ""
    const utility = greyTwins.get(token.slice(state.length))
    if (utility) additions.add(`dark:${state}${utility}`)
  }
  for (const state of ["dark:", "dark:hover:"]) {
    const foreground = state + "text-foreground"
    const muted = state + "text-muted-foreground"
    if (additions.has(foreground) && additions.has(muted)) {
      additions.delete(foreground)
      additions.delete(muted)
    }
  }
  return [...additions]
}

// Walk only retained JSX, including both branches of generated button links.
// Insert at literal boundaries so no other part of the renderer is reprinted.
function addDarkTwins(body: string) {
  if (!body.includes("className=")) return body
  const file = ts.createSourceFile("renderer.tsx", body, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const parts: string[] = []
  let start = 0
  function visit(node: ts.Node) {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
    if (opening) {
      for (const attr of opening.attributes.properties) {
        if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== "className" ||
            !attr.initializer || !ts.isStringLiteral(attr.initializer)) continue
        const tokens = attr.initializer.text.split(" ")
        if (isPanel(tokens)) return
        const additions = twins(tokens)
        if (!additions.length) continue
        const end = attr.initializer.end - 1
        parts.push(body.slice(start, end), " ", additions.join(" "))
        start = end
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (!start) return body
  parts.push(body.slice(start))
  const result = parts.join("")
  return result
}
