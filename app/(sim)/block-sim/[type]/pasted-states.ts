import type { ColourUse } from "./colour-rows"

/** Whether the element stands in a pasted section with its own CSS (lib/blocks/authoring/code/keep-css.ts). A class wins over that CSS. */
export const isPasted = (element: Element | undefined) => !!element?.closest(".tag-body")

/** What is true for some rows only, under the pointer, or when a script says so. */
const states = /:(?:hover|focus(?:-visible|-within)?|active|visited|checked|target|(?:first|last|only)-(?:child|of-type)|nth-[\w-]+\([^)]*\))|\[(?:aria|data)-(?!block\b|icon)[^\]]*\]/g
/** A class that no element has comes from the script of the paste: `keepCss` leaves out every other one. */
const classes = /\.((?:[\w-]|[^\0-\x7f]|\\.)+)/g
const always = ":not(x)", never = ":is(x)"
const properties = { color: /^color$/, background: /^background(?:-color)?$/, border: /^border(?:-\w+)*-color$/ }

/** Whether the pasted CSS gives the element another colour in such a state. A picked colour stands over that one too. */
export function hasPastedStates(element: Element, use: ColourUse): boolean {
  const block = element.closest("[data-block]"), property = properties[use.includes("background") ? "background" : use.includes("border") ? "border" : "color"]
  if (!block || !isPasted(element)) return false
  const matches = (selector: string, state: string) => {
    try {
      return element.matches(selector.replace(states, state).replace(classes, (text, name: string) =>
        /^(?:dark|prose|(?:tag|with|id)-.*)$/.test(name) || block.getElementsByClassName(name.replace(/\\(.)/g, "$1")).length ? text : state))
    } catch {
      return false
    }
  }
  const search = (rules: Iterable<CSSRule>, isIn: boolean, around = ":root"): boolean => [...rules].some((rule) => {
    const { selectorText, style, name, cssRules = [] } = rule as CSSStyleRule & CSSLayerBlockRule
    if (!isIn) return !selectorText && search(cssRules, /^site-pasted\b/.test(name ?? ""))
    // What the text colour on a pasted background is, where the paste gives none: not a rule of the paste.
    if (name === "ground") return false
    // A rule in a rule: `&` is the one around it.
    const selector = selectorText?.replaceAll("&", `:is(${around})`)
    return (!!selector && [...style].some((one) => property.test(one)) && matches(selector, always) !== matches(selector, never)) || search(cssRules, true, selector ?? around)
  })
  return [...element.ownerDocument.styleSheets].some((sheet) => {
    // The browser does not show the rules of another host, such as a web font.
    try { return search(sheet.cssRules, false) } catch { return false }
  })
}
