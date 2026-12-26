// The second look at a site version. It reads both texts again, without the parser and without any code of site-styles.ts.

import { colourProperties } from "./dark-colours"

const classes = /( className="[^"]*")/
const insertion = /^(?:font-public-heading|border-border)$/
const fontFamily = /^(?:.*:)?!?(?:font-(?:sans|serif|mono|\[(?!\d|number:|weight:|var\().*\]|\(family-name:.*\))|\[font-family:.*\])!?$/
const colour = "white|black|transparent|current|inherit|[a-z]+-\\d{2,3}|\\[(?:#|(?:rgb|hsl|hwb|oklch|oklab|lch|lab|color|var)a?\\().*\\]|\\((?:color:)?--.*\\)"

/** A line in a see-through dark grey or black: with the line colour of the site it loses its opacity. */
const darkLine = /^(?:.*:)?!?(?:border(?:-[xytrbles])?|divide|(?:inset-)?ring|outline)-(?:black|(?:gray|slate|zinc|neutral|stone)-(?:[5-9]00|950))\/[^!]+!?$/

/** Whether a class of the site may stand where a pasted one stood: the same conditions and the same property. `beside`: all classes of its tag now. */
function standsFor(before: string, after: string, names: string, beside: string[]) {
  const [, side] = /^((?:.*:)?!?rounded(?:-(?:[trbl]{1,2}|[se]{1,2}))?)(?:-.+?)?!?$/.exec(before) ?? []
  if (side) return after.replace(/!$/, "") === `${side}-lg` && !/-none!?$/.test(before)
  const [, start = "?", name, share = ""] = new RegExp(`^(.*?[a-z]-)(${names})(/[^!]+)?!?$`).exec(after) ?? []
  const [, had = ""] = /^(?:white|black|[a-z]+-\d+|\[.+?\]|\(.+?\))(\/[^!]+)?!?$/.exec(before.slice(start.length)) ?? [undefined, "?"]
  return before.startsWith(start) && before.endsWith("!") === after.endsWith("!") && (share === had || !share && name === "border" && darkLine.test(before) ||
    // Another state of a background: a paler form, or the whole colour when the tag has it without a state.
    /:!?bg-$/.test(start) && (/^\/[6-9]0$/.test(share) || !share && beside.some(one => /^(?:(?:max-)?(?:sm|md|lg|xl|2xl):)*!?bg-([^/!]+)/.exec(one)?.[1] === name)))
}

/** What differs between a copy and its site version, beside the font, the corners and the colours of the site. */
export function siteStyleFaults(copy: string, body: string, css: string): string[] {
  const names = [...css.matchAll(/--color-([\w-]+)\s*:/g)].map(([, name]) => name).join("|")
  const darkColour = new RegExp(`(?:^|:)dark:(?:.*:)?!?(?:${colourProperties})-(?:${colour}|${names})(?:/[^:]+)?!?$`)
  const [old, now] = [copy.split(classes), body.split(classes)]
  const list = (text = "") => text.slice(12, -1).split(" ").filter(Boolean)
  const faults: string[] = []
  let at = 0
  for (let i = 0; i < now.length; i += 2) {
    const [text, after] = [now[i]!, list(now[i + 1])]
    if (old[at] !== text) {
      // A tag that had no className.
      if (!old[at]?.startsWith(text) || !after.length || !after.every(token => insertion.test(token))) return [...faults, `other text at ${JSON.stringify(text.slice(0, 80))}`]
      old[at] = old[at].slice(text.length)
      continue
    }
    let next = 0
    for (const token of list(old[at + 1])) {
      if (after[next] === token || after[next] && standsFor(token, after[next]!, names, after)) next++
      else if (!fontFamily.test(token) && !darkColour.test(token)) faults.push(`${token} is gone or became ${after[next]}`)
    }
    faults.push(...after.slice(next).filter(token => !insertion.test(token)).map(token => `${token} is new`))
    at += 2
  }
  return at === old.length + 1 ? faults : [...faults, "a part is missing"]
}
