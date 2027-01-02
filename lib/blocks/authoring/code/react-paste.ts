import { parseFragment } from "parse5"

import { fromCodeCannotAdapt } from "../renderer-expression-rule"
import type { ContentList } from "./check-types"
import { isReactPaste } from "./is-react-paste"
import type { Lost } from "./not-copied"
import { pasteRefusals, type Reason } from "./paste-feedback"
import { readReactContentList, type ReactReading } from "./react-content-list"
import { splitUse } from "./react-use"

/** What the reader saw in a React paste: `list` judges the HTML that was written from it, and `lost` is not in that HTML. */
export type FromReact = { list: ContentList; lost: Lost[] }
type Unreadable = { ok: false; reason: string; reasonInfo: Reason; details: string[] }

/**
 * The one way in for a paste. A React paste is read here, once, and written as HTML: for AI and for every later check it is an
 * HTML paste. A paste that came as HTML stays as it is but for `withSpaces`, without `react`. `paste` is the whole text of the field, not trimmed: a refusal
 * names its line there.
 */
export function pastedHtml(paste: string, root?: string): { ok: true; html: string; react?: FromReact } | Unreadable {
  if (!isReactPaste(paste)) return { ok: true, html: withSpaces(paste) }
  const { code, use } = splitUse(paste)
  const read = readReactContentList(code, use, root)
  if (!read.ok) return unreadable(code, read.refused, root)
  // The reader gives a list without content only for a form. Its HTML would be empty and could not say so.
  if (!read.list.items.length) return because(pasteRefusals["code.mostlyForm"], { key: "code.mostlyForm" })
  return { ok: true, html: read.code, react: { list: read.list, lost: lossesOf(read) } }
}

/** HTML with a space between two attributes that stand without one, `class="h-5"viewBox="0 0 9 9"`. A browser reads both there, and the
 * space changes nothing. Where a quote is wrong, the parser says more than this, so such a paste is still refused. */
function withSpaces(html: string) {
  const gaps: number[] = []
  parseFragment(html, { sourceCodeLocationInfo: true, onParseError: ({ code, startOffset }) => { if (code === "missing-whitespace-between-attributes") gaps.push(startOffset) } })
  return gaps.reduceRight((code, at) => `${code.slice(0, at)} ${code.slice(at)}`, html)
}
const because = (reason: string, reasonInfo: Reason, details = [reason]): Unreadable => ({ ok: false, reason, reasonInfo, details })

/** What the reader left out, in the order of the paste. Their places are none of the HTML, so they stand before what the HTML loses. */
const lossesOf = ({ list, lost }: Extract<ReactReading, { ok: true }>): Lost[] => [
  ...lost.map(({ key, value, place }) => ({ place, loss: key === "click" ? { key: "script-reveal" as const } : { key, value } })),
  // Of what is left out, only this has no other sign: the comparison with the HTML cannot see it.
  ...list.leftOut.filter(({ code }) => code === "hidden-part").map(({ place, button }) =>
    ({ place, loss: button === undefined ? { key: "hidden-part" as const } : { key: "script-button" as const, value: button } })),
].sort((a, b) => Number(a.place.use ?? 0) - Number(b.place.use ?? 0) || a.place.start - b.place.start).map(({ loss }) => ({ ...loss, at: -1 }))

/** Why the paste cannot be read, for the screen: with names and a line, and with nothing else of the paste. */
function unreadable(section: string, refused: Extract<ReactReading, { ok: false }>["refused"], root?: string): Unreadable {
  if (refused.code === "several") return because(pasteRefusals["code.severalBlocks"], { key: "code.severalBlocks" })
  if (refused.code === "empty") return because(fromCodeCannotAdapt, { key: "code.cannotAdapt" }, ["the paste: empty"])
  // Lines without a certain use of the section give it no values: the site owner needs the same names as without these lines.
  const alone = refused.code === "uses" ? readReactContentList(section, "", root) : undefined
  const asked = alone && !alone.ok ? alone.refused : refused
  if (asked.code === "values") {
    const { name: section } = asked, names = asked.values.map(({ name }) => name).join(", "), tag = `<${section} … />`
    return because(`The following values of ${section} come from another file: ${names}. Copy the lines ${tag} from that file, then press Paste to add them below.`,
      { key: "code.valuesElsewhere", values: { section, names, tag } })
  }
  const line = refused.place?.line ?? 1
  if (asked.code === "part") {
    if ("kept" in asked) return because(`FormulaCMS can't keep the part ${asked.kept} as it is used on line ${line}. Take it out of the section, or write the block by hand.`, { key: "code.partNotKept", values: { name: asked.kept, line } })
    if ("several" in asked) {
      const files = asked.files.join(", ")
      return because(`Your site has the part ${asked.several} in several files: ${files}. Write the one you want in the import of ${asked.several}, then paste again.`, { key: "code.partInSeveral", values: { name: asked.several, files } })
    }
    const missing = [asked, ...(asked.others ?? [])], count = missing.length
    const names = missing.map(({ name }) => name).join(", "), lines = missing.map(({ place }) => place.line).join(", ")
    return because(count === 1 ? `Your site does not have the part ${names} (line ${lines}). Add it to your site, then paste again.` : `Your site does not have the parts ${names} (lines ${lines}). Add them to your site, then paste again.`,
      { key: "code.missingParts", values: { count, names, lines } })
  }
  return because(`FormulaCMS can't read the code on line ${line}. Paste the HTML version of this section instead.`, { key: "code.unreadLine", values: { line } })
}

/** What a visitor gets of a list, and what each difference in it is called. Places, and how an icon is drawn, do not count. */
function contentOf({ items, elements, groups }: ContentList) {
  const names = [...new Set(elements.flatMap(({ part }) => part?.group ?? []))]
  return {
    words: items.map(({ kind, value, name }) => /^(?:text|link|button)$/.test(kind) ? value || name : ""),
    // An id says its kind and which one of that kind it is.
    media: items.map(({ id, kind, value }) => [id, kind === "image" && value]),
    links: items.map(({ inLink, sentence }) => [inLink, sentence]),
    rows: groups.map(({ rows }) => rows.map(({ items }) => items)),
    // Answers with one name close each other. The name itself is no content.
    answers: elements.flatMap(({ part }) => part ? [[part.open, part.group === undefined ? -1 : names.indexOf(part.group)]] : []),
  }
}
/** What differs between two lists of one section. Empty: nothing that a visitor sees. */
export function differences(one: ContentList, other: ContentList): string[] {
  const [first, second] = [contentOf(one), contentOf(other)]
  return (Object.keys(first) as (keyof typeof first)[]).filter(key => JSON.stringify(first[key]) !== JSON.stringify(second[key]))
}
