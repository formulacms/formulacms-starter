const comment = /\/\*[\s\S]*?\*\//.source
const quoted = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/.source
const gap = String.raw`(?:[ \t\n\r\f]|${comment})*`
const escape = /\\(?:(?:[\da-f]{6}|[\da-f]{1,5}(?![\da-f]))(?:\r\n|[ \t\n\r\f])?|[^\da-f])/gi
const ident = String.raw`(?:[-\w\u0080-\uFFFF]|${escape.source})+`
// Stop at the first argument so the same pass visits nested fallbacks.
const reference = String.raw`(${ident})\(${gap}(${ident})(?=${gap}[,)])`
const mapping = new RegExp(`^${gap}${reference}`, "i")
const url = String.raw`url\((?:${quoted}|\\[\s\S]|[^"'\\)])*\)`
// Consume other identifiers whole so --my-var() cannot match at its suffix.
const values = new RegExp(`${comment}|${quoted}|${url}|${reference}|${ident}`, "gi")

function cssName(name) {
  return name.replace(escape, raw => {
    const code = parseInt(raw.slice(1), 16)
    if (Number.isNaN(code)) return raw.slice(1)
    return String.fromCodePoint(code <= 0x10ffff ? code : 0xfffd)
  })
}

function variable(fn, prop) {
  if (fn && cssName(fn).toLowerCase() === "var") return cssName(prop)
}

// Run before Tailwind expands @theme. On html.dark, var(--card) would
// already resolve to the dark value, so alias the light declaration itself.
module.exports = () => ({
  postcssPlugin: "pasted-light-colours",
  Once(root) {
    const colours = new Set()
    root.walkAtRules("theme", theme => {
      if (theme.params !== "inline") return
      theme.walkDecls(/^--color-/, decl => {
        const match = mapping.exec(decl.raws.value?.raw ?? decl.value)
        const name = match && variable(match[1], match[2])
        if (name?.startsWith("--")) colours.add(name)
      })
    })
    if (!colours.size) return
    root.walkRules(rule => {
      if (!rule.selectors.some(selector => selector === ":root" || selector === "[data-public-ui]")) return
      for (const decl of [...rule.nodes]) {
        const token = decl.type === "decl" && cssName(decl.prop)
        if (!colours.has(token)) continue
        // Public primary and mark foreground refer to other colour roles.
        decl.cloneAfter({
          prop: "--fc-light-" + token.slice(2),
          value: (decl.raws.value?.raw ?? decl.value).replace(values, (text, fn, prop) => {
            const name = variable(fn, prop)
            return colours.has(name) ? text.slice(0, -prop.length) + "--fc-light-" + name.slice(2) : text
          }),
        })
      }
    })
  },
})
module.exports.postcss = true
