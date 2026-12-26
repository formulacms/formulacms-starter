import { fixedSiteMode } from "@/lib/site-mode"
import type { BlockToCheck } from "./check-types"
import { above, colourOf, readTags, siteColoursOf, type Contrast, type Tag } from "./dark-version"
import { shortened } from "./not-copied"
import { classParts } from "./paint-containment"
import { readBlock } from "./read-block"
import type { OpenPlace } from "./site-styles"

/** A place of a block as a site owner knows it: by its own words, or else by its colour. */
export type PlaceName = { text: string } | { colour?: string }
/** `kept`: what stays as pasted. `check`: what can be hard to read on this site, also when it already was in the paste. */
export type PlaceNames = { kept: PlaceName[]; check: PlaceName[] }

const once = (names: PlaceName[]) => [...new Map(names.map(name => [JSON.stringify(name), name])).values()]

export function placeNames(block: BlockToCheck, css: string, open: readonly OpenPlace[], contrasts: readonly Contrast[]): PlaceNames {
  const { elements, occurrences } = readBlock(block)
  const tags = readTags(block.body)
  const site = siteColoursOf(css).light
  const colour = (token = "") => ({ colour: colourOf(classParts(token).name, site, true)?.value.replace(/^\[|\]$/g, "") })
  // A link has two forms with one number, and `readBlock` reads the first.
  const tagOf = (n: number) => tags.find(tag => tag.n === n)!
  /** The words of a tag in each row of its list. Undefined for a row without a text, or with more than one. */
  const wordsOf = (tag: Tag) => elements.filter(({ offset }) => offset === tag.nameEnd - tag.name.length - 1).map(({ holds }) => {
    const [text, ...more] = occurrences.filter(({ kind, value, order }) => value && /^(?:text|title|typed)$/.test(kind) && holds.includes(String(order)))
    return text && !more.length ? { text: shortened(text.value) } : undefined
  })
  const paints = (token: string) => /^(?:text|fill|stroke)-(?!current$)/.test(token) && !!colour(token).colour
  return {
    kept: once(open.flatMap(({ tag, pasted }) => {
      const words = wordsOf(tagOf(tag))
      return words.length ? words.map(name => name ?? colour(pasted)) : [colour(pasted)]
    })),
    check: once(contrasts.filter(({ says, asPasted, mode }) => (says !== "good" || asPasted) && mode === (fixedSiteMode() ?? mode)).flatMap(({ tag }): PlaceName[] => {
      const leaf = tagOf(tag)
      // An empty text has nothing to read.
      return leaf.name === "KitIcon" ? [colour(above(leaf, ({ tokens }) => tokens.some(paints))?.tokens.find(paints))] : wordsOf(leaf).flatMap(name => name ?? [])
    })),
  }
}
