export const displayClasses = new Set([
  "block", "inline-block", "inline", "flex", "inline-flex", "grid", "inline-grid", "hidden", "contents",
  "flow-root", "list-item", "table", "inline-table", "table-caption", "table-cell", "table-column",
  "table-column-group", "table-footer-group", "table-header-group", "table-row-group", "table-row",
])

// Paint containment has no effect on a non-atomic inline box or an internal table box
// (CSS Containment), and a `contents` box does not exist. A pasted section root keeps
// only these displays, under any variant; `hidden` paints nothing to contain.
const paintBoxes = new Set([
  "block", "flex", "grid", "flow-root", "inline-block", "inline-flex", "inline-grid",
  "list-item", "table", "table-cell", "table-caption", "hidden",
])
// Each of these sets a `contain` value that keeps paint containment.
const paintContainment = new Set(["contain-paint", "contain-content", "contain-strict"])
export const pseudoElements = "before|after|backdrop|placeholder|file|marker|selection|first-letter|first-line"
const pseudoElement = new RegExp(`^(?:${pseudoElements})$`)

/** One class: its conditions (`before` holds them, and a `!`), its name, and a `!` after it. */
export function classParts(token: string) {
  const conditions: string[] = []
  let [depth, start] = [0, 0]
  for (let i = 0; i < token.length; i++) {
    if (/[[(]/.test(token[i]!)) depth++
    else if (/[\])]/.test(token[i]!)) depth--
    else if (token[i] === ":" && depth === 0) {
      conditions.push(token.slice(start, i))
      start = i + 1
    }
  }
  const [, sign, name, after] = /^(!?)(.*?)(!?)$/.exec(token.slice(start))!
  return { conditions, before: token.slice(0, start) + sign, name: name!, after: after! }
}

// `*:`, a decoration, or a bracket that goes on after its last `&` to something else, such as `[&_img]:`.
// What stands in brackets of its own, such as `[&:has(>img)]:`, only says when. Tailwind writes a space for
// `_`, so `[&_]:` is the element itself. So is every form that is not clear.
function pointsElsewhere(condition: string) {
  if (/^\*\*?$/.test(condition) || pseudoElement.test(condition)) return true
  if (!condition.startsWith("[")) return false
  let selector = condition.slice(1, condition.lastIndexOf("]")).replace(/\\./g, "x").replace(/"[^"]*"|'[^']*'/g, "")
  let inner = ""
  // Brackets go, from the inside out. An attribute can be a target, so a name stands in for it; an `&` stays.
  while (inner !== selector) [inner, selector] = [selector, selector.replace(/\([^()]*\)|\[[^[\]]*\]/g,
    group => group.includes("&") ? "&" : group.startsWith("[") ? "#x" : "")]
  return /^[\w&,>+~*.#:-]*$/.test(selector) && selector.split(",").every(part =>
    /&[^&]*(?:[_>+~](?:\*|[.#:]?[a-z-])|::[a-z-])[^&]*$/i.test(part))
}

/** The name of a class that speaks of the element itself. Undefined: one of its conditions points at something else. */
export function ownName(token: string): string | undefined {
  const { conditions, name } = classParts(token)
  return conditions.some(pointsElsewhere) ? undefined : name
}

// Judge the classes the emitter writes on the root, not the pasted text. A utility behind
// a pseudo-element variant (`before:inline`) styles the decoration, not the section.
export function holdsPaintContainment(className: string) {
  return className.split(/\s+/).filter(Boolean).every(token => {
    const utility = ownName(token)
    if (utility === undefined) return true
    if (displayClasses.has(utility)) return paintBoxes.has(utility)
    return !utility.startsWith("contain-") || paintContainment.has(utility)
  })
}
