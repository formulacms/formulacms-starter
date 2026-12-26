import type { CompareResult, LossId } from "./check-types"
import { classParts } from "./paint-containment"

type Key = "form" | "table" | "video" | "audio" | "map" | "embedded-page" | "colour" | "font" | "style" |
  Exclude<LossId, "page-overlay" | "first-tag-outside" | "separate-paragraphs" | "identifier" | "hidden-words" | "refused-class" | "style-attribute">
/** What a block could not take over, in the order of the paste: each key with its value once. The screen has the words for a key. */
export type NotCopied = { key: Key; value?: string }[]
/** One such thing, and where it stands in the paste. */
export type Lost = NotCopied[number] & { at: number }

const longest = 40
/** A text on one line, with 40 characters at most. */
export function shortened(text: string) {
  const letters = [...text.trim().replace(/\s+/g, " ")]
  return letters.length > longest ? `${letters.slice(0, longest - 1).join("").trimEnd()}…` : letters.join("")
}
/** A short name to read. Undefined for an address, and for nothing. */
const plainName = (text = "") => /:\/\/|^(?:data|mailto|tel):|\burl\(/i.test(text) ? undefined : shortened(text) || undefined

/** The property that a class or a style sets, without its value: that is CSS. */
const classProperty = (token: string) => {
  const { name } = classParts(token)
  return name.startsWith("[") ? name.slice(1).split(":")[0] : name.split(/-?[[(]/)[0]
}
const styleProperties = (style: string) => [...style.matchAll(/(?:^|;)\s*([a-z-]+)\s*:/gi)].map(([, name]) => name)

function lossesOf({ loss, name = "", place }: CompareResult["allowed"][number]): Lost[] {
  const at = place?.start ?? Infinity
  switch (loss) {
    case "page-overlay": case "first-tag-outside": case "separate-paragraphs": case "identifier": return []
    case "hidden-words": return [{ key: "hidden-part", at }]
    case "refused-class": return [{ key: "style", value: classProperty(name), at }]
    case "style-attribute": return styleProperties(name).map(value => ({ key: "style", value, at }))
    default: return [{ key: loss, value: name, at }]
  }
}

/** The list for the site owner: what was cut from the paste (`lost`), and what the accepted answer could not hold (`allowed`). */
export function notCopied(lost: readonly Lost[], allowed: CompareResult["allowed"]): NotCopied {
  const all = [...lost, ...allowed.filter(({ silent }) => !silent).flatMap(lossesOf)].sort((a, b) => a.at === b.at ? 0 : a.at - b.at)
  const once = new Map(all.map(({ key, value }) => {
    const name = plainName(value)
    return [`${key} ${name ?? ""}`, name ? { key, value: name } : { key }]
  }))
  return [...once.values()]
}
