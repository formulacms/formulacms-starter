import { siteColours } from "../style-values"
import { colourOf, insert, isTable, readTags, siteColoursOf, written } from "./dark-version"
import { classParts } from "./paint-containment"
import { repairFault, type RepairFault } from "./repair"
import type { OpenPlace, SiteVersion } from "./site-styles"

// The open places of a site version as a question for AI, and its answer: a table, row -> pasted class -> new class.

/** The colour names of the site that an answer may use, with their values in light and in dark. One name for each colour: the main one is `brand`. */
function namesOf(css: string) {
  const site = siteColoursOf(css)
  const names = siteColours(css).filter(({ name, second }) => /^brand/.test(name) || !second && !/^(?:primary|chart-|mark-|input)/.test(name))
  return new Map(names.flatMap(({ name }) => {
    const [light, dark] = [site.light, site.dark].map(tokens => {
      const paint = colourOf(`bg-${name}`, tokens, true)?.paint
      return paint && written(paint.rgb) + (paint.alpha < 1 ? ` at ${Math.round(100 * paint.alpha)} %` : "")
    })
    return light && dark ? [[name, `${light} | ${dark}`]] : []
  }))
}

/** The open classes of each row. */
const rowsOf = (asked: OpenPlace[]) =>
  new Map([...Map.groupBy(asked, ({ row }) => String(row))].map(([row, places]) => [row, [...new Set(places.map(({ pasted }) => pasted))]]))

/** What AI must know: the body with what is decided and a `row` at each open tag, the open classes of each row, and the colours of the site. */
export function siteQuestion({ asked, decided }: Pick<SiteVersion, "asked" | "decided">, css: string) {
  const rowAt = new Map(asked.map(({ tag, row }) => [tag, row]))
  return {
    code: insert(decided, readTags(decided).flatMap(({ n, nameEnd }) => rowAt.has(n) ? [{ at: nameEnd, text: ` row="${rowAt.get(n)}"` }] : [])),
    rows: [...rowsOf(asked)].map(([row, classes]) => `${row}: ${classes.join(" ")}`),
    colours: [...namesOf(css)].map(([name, values]) => `${name}: ${values}`),
  }
}

/** The names that a table gives, `row class` -> name. A row with a fault gives none, so its places stay as pasted together. */
export function readSiteTable(table: Record<string, unknown>, asked: OpenPlace[], css: string) {
  const [names, rows, chosen] = [namesOf(css), rowsOf(asked), new Map<string, string>()]
  const faults: RepairFault[] = []
  const wrong = (place: string, expected: string, found: unknown) =>
    faults.push(repairFault(["table", place, expected, typeof found === "string" ? found : JSON.stringify(found) ?? "nothing"]))
  for (const row of new Set([...rows.keys(), ...Object.keys(table)])) {
    const [classes, given, before] = [rows.get(row), table[row], faults.length]
    if (!classes) { wrong(`row ${row}`, `a row from 1 to ${rows.size}`, "a row that no tag has"); continue }
    if (!isTable(given)) { wrong(`row ${row}`, "an object, each open class of this row to its new class", given); continue }
    for (const key of Object.keys(given)) if (!classes.includes(key)) wrong(`row ${row}`, `only ${classes.join(" ")}`, key)
    const read = classes.flatMap(pasted => {
      const { before: start, name, after } = classParts(pasted)
      const [lead, answer] = [`${start}${colourOf(name, undefined, true)!.property}-`, given[pasted]]
      const next = typeof answer === "string" && answer.startsWith(lead) && answer.endsWith(after) ? answer.slice(lead.length, answer.length - after.length) : ""
      if (names.has(next)) return [[`${row} ${pasted}`, next] as const]
      if (answer !== "keep") wrong(`row ${row}, ${pasted}`, `${lead}NAME${after} with a NAME of the site and no opacity, or keep`, answer)
      return []
    })
    if (faults.length === before) for (const [place, name] of read) chosen.set(place, name)
  }
  return { faults, names: chosen }
}
