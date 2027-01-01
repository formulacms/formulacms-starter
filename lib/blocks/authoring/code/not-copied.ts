import type { CompareResult, LossId, Place } from "./check-types"
import { classParts } from "./paint-containment"

type Key = "form" | "input" | "input-rule" | "input-required" | "input-emails" | "input-no-email" | "input-unreachable" | "input-apart" | "input-consent" | "input-link" | "input-tick" | "table" | "video" | "audio" | "map" | "embedded-page" | "script-file" | "script-error" | "script-part" | "script-package" | "colour" | "font" | "style" | "picture-part" | "movement" |
  "picture-file" | "font-file" | "style-file" | "fixed-part" | "icon-drawing" | "background-drawing" |
  Exclude<LossId, "page-overlay" | "first-tag-outside" | "separate-paragraphs" | "identifier" | "hidden-words" | "refused-class" | "style-attribute">
/** What a block could not take over, in the order of the paste: each key with its value once. The screen has the words for a key.
 * Of a form that stays, `input`: one that a block cannot have yet. `input-rule`: what the paste asks of an input and a block cannot. `input-required`: the only
 * email, which must now be filled in. `input-emails`: several emails, where the code must name one. `input-no-email`: none.
 * `input-unreachable`: one that only a program can fill in. `input-consent` and `input-tick`: as which of the two a single box was read.
 * `input-link`: words in a consent that were a link; its address is the site owner's to give.
 * `input-apart`: a question whose boxes became questions of their own, because a visitor must tick each one.
 * `picture-part`: a part of a React paste whose code is not in the paste, taken as a picture.
 * `movement`: how tags of the library Motion move.
 * `icon-drawing`: the field of an icon stays empty, because its drawing cannot be kept whole. `background-drawing`: one behind the content that is gone or lost a part.
 * `script-file`: a script that is not in the paste, or of a kind that no block can run. `script-error`: one that cannot be read.
 * Of the paste's own CSS, `picture-file`, `font-file`, `style-file`: a file that is not in the paste. `fixed-part`: what stays in place while scrolling.
 * `script-part`: what the script looks for and the block does not have. `script-package`: what it needs from npm and is not installed. */
export type NotCopied = { key: Key; value?: string }[]
/** One such thing, and where it stands in the paste. */
export type Lost = NotCopied[number] & { at: number }
/** The same for what the reader of React left out. `click`: what a click does on a tag that is no button. */
export type ReactLost = { key: Key | "click"; value?: string; at: number; place: Place }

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
