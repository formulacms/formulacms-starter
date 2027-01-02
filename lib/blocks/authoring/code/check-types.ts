import type { PastedIconValue } from "@/convex/lib/blocks/pastedIcon"
import type { FieldSpec } from "../scaffold"

// The answers of the checks for a block that AI writes. All of it is plain JSON.

export type Place = { line: number; start: number; end: number; use?: true } // in the paste, line from 1; it only points. use: in the page that uses the section
export type RowRef = { group: string; row: number }                // row from 0
/** The styled words that a rich text can keep, by one name for the tags of a paste and the marks of the editor. */
export type Mark = "bold" | "italic" | "underline" | "strike" | "highlight" | "sub" | "sup"
export type ContentItem = {
  id: string                                                       // "text-1": counted by kind in reading order
  kind: "text" | "image" | "icon" | "drawing" | "link" | "button"  // drawing = background drawing
  value: string                                                    // text, link, button: words, spaces collapsed; image: alt; else ""
  order: number; place: Place; element: string                     // element: id of its ContentElement
  rows: RowRef[]                                                   // outermost first; [] = in no group
  inLink?: string                                                  // id of the link or button around it
  level?: 1 | 2 | 3 | 4 | 5 | 6                                     // heading in the paste
  heading?: "main" | "row" | "none"                                // the right role; only a hand-written list states it
  parts?: { words: string; mark: Mark | "link" | "button" | "other"; classes: string[]; at?: number; hasIcon?: true }[] // styled words inside one text; at: their place in value; hasIcon: their tag also holds an icon or a picture of a section with its own CSS
  breaks?: { at: number; element: string; may?: true }[]           // the line breaks in the words, before place `at` of value; may: not on every screen
  goesOn?: string                                                  // text after an icon or a picture between two words: id of the text before it
  follows?: string                                                 // text of a paragraph: id of the paragraph before it, when both belong to one text
  screenReaderOnly?: true; sign?: true                             // sign: no letter and no digit, such as an arrow
  spaceBefore?: true                                               // a visible space stands between it and the item before it
  spaceSize?: string                                               // the text size classes that count for this space; absent: none
  sizes?: { at: number; size?: string }[]                          // text: the same for the spaces in its words, from place `at` of value on; no size: that space is not seen
  width?: number; height?: number                                  // image: as written on the picture; each alone is possible
  naturalWidth?: number; naturalHeight?: number                    // image: from a known placeholder address; apart from width and height
  look?: string                                                    // icon, drawing: short hash of its shapes; never the shapes
  drawn?: PastedIconValue | "not-kept"                              // icon whose drawing is in the paste: the value of its field, or why its field stays empty; drawing: "not-kept" when it is gone or lost a part
  linkForm?: "plain" | "in-sentence" | "card"                      // link: inside a text; around several contents or one picture
  cover?: "around" | "stretched" | "title" | "empty"               // link: read as a transparent link, because no block can hold the pasted one; where that one stood
  sentence?: string                                                // link inside a text: id of that text. Places cannot tell it, the rows of a React list share them
  name?: string                                                    // link, button without words in sight: its aria-label or else its title; in a text, its hidden words
  unsure?: "role" | "drawing"
}
export type ContentElement = { id: string; tag: string; classes: string[]; attrs: { name: string; value: string }[]; place: Place; parent?: string; holds: string[]; first?: true; size?: [number, number]; viewBox?: [number, number]; drawing?: { width?: string; height?: string; ratio?: [number, number] }; part?: OpenPart; clicks?: true; after?: number; amid?: string } // after: how many items start before it; amid: id of the text that has words on both sides of it; attrs: style, id, role, aria-*, data-*; clicks: a button with a click of its own, or one that a script of the paste reaches; holds: item ids; first: the one outer tag of the paste; viewBox: its width and height, on an svg that takes one side from it
/** A native part that opens and closes (`details`): open at the start, and the name that its group shares. */
export type OpenPart = { open: boolean; group?: string }
export type RowDifference = { kind: "class" | "decoration" | "hidden-words" | "content"; detail: string; rows: { row: number; element?: string; has: boolean }[] } // rows: every row of the group; element: its element there; detail: the one class, the tag and classes of the decoration, or the item id
export type ContentGroup = {
  id: string; element: string; within?: RowRef; rows: { element: string; items: string[] }[]
  likeness: "same" | "small-difference" | "content-differs"; differences: RowDifference[]
  accepts: "list" | "separate" | "either"; stated?: true           // stated: written by hand, taken as it is
}
export type LeftOut = { code: "form" | "hidden-part" | "no-content" | "unresolved"; detail: string; place: Place; button?: string } // button: the name of a button without visible words that only a script serves, or ""
export type ContentList = { items: ContentItem[]; elements: ContentElement[]; groups: ContentGroup[]; leftOut: LeftOut[]; hasForm: boolean; mainTitle?: "one" | "none" } // mainTitle: hand-written lists only
export type ContentListResult = { ok: true; list: ContentList } | { ok: false; refused: { code: "table" | "syntax" | "react" | "empty" | "several"; place?: Place } | Unread | Asked | PartAsked }
/** The first form of a React paste that cannot be read: ".map", "&&", a component, a package. "#depth", "#rows" and "#tags": more than the reader's limits. */
export type Unread = { code: "unread"; name: string; place: Place }
/** Parts that are imported from the site of the paste. `name`: this site does not have it, and none of `others`. `kept`: it has the part, but a paste cannot keep it as it stands
 * there. `several`: more than one of its files can be meant. */
export type PartAsked = { code: "part"; place: Place } & ({ name: string; others?: { name: string; place: Place }[] } | { kept: string } | { several: string; files: string[] })
/** What the section `name` needs from the page that uses it: each value that it draws and does not have, or which of several uses is meant. No `places`: the page has no use of it that is certain. */
export type Asked = { code: "values"; name: string; values: { name: string; place: Place }[]; place: Place } | { code: "uses"; name: string; places: Place[]; place: Place }

export type AllowedCodeResult = {                                  // 8a
  refused: { code: "syntax" | "form" | "class" | "complex-drawing" | "containment"; what: string; offset: number }[]
}

export type BlockToCheck = { fields: Record<string, FieldSpec>; sample: Record<string, unknown>; body: string } // unit 2; sample: as the AI gave it, or settled by the product (second comparison)
export type Occurrence = {                                         // one drawn place, lists unrolled with the sample
  kind: "text" | "title" | "image" | "icon" | "link" | "drawing" | "typed"
  value: string; order: number; offset: number; element: string
  path?: string; pattern?: string                                  // "primary.plans[1].name", "primary.plans[].name"
  rows: { list: string; row: number }[]; inLink?: string; heading?: { role: "blockTitle" | "itemTitle"; parent?: string; level?: ContentItem["level"] } // level: absent when the field names none
  parts?: ContentItem["parts"]; paragraphs?: string[]; breaks?: { at: number }[]; spaceBefore?: true; spaceSize?: string; width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; look?: string
  // paragraphs: the words of each paragraph of a rich text; another block has its name before them
  filled?: string                                                  // what fills it, such as "icon Star" or "link in rich text"
}
export type BlockReading = {
  occurrences: Occurrence[]; elements: { id: string; tag: string; classes: string[]; attrs: { name: string; value: string }[]; offset: number; parent?: string; holds: string[]; place?: string; part?: OpenPart; after?: number }[] // place: of a KitIcon; after: how many occurrences start before it
  lists: { path: string; element: string; rows: string[] }[]; unread: { what: string; offset: number }[]
}
export type Check = "lost" | "changed" | "doubled" | "moved" | "added" | "wrong-group" | "wrong-kind" | "typed-in-code" | "filled" | "shared-field" | "class-lost" | "class-added" | "space-lost" | "wrong-html"
export type Finding = { check: Check; place?: Place; path?: string; expected: string; found: string }
export type LossId = "page-overlay" | "first-tag-outside" | "link-in-sentence" | "whole-card-link" | "title-format" | "text-format" | "separate-paragraphs" | "row-difference" | "hidden-words" | "hidden-part" | "refused-class" | "style-attribute" | "identifier" | "script-reveal" | "script-button"
export type CompareResult = {
  verdict: "faults" | "not-fully-compared" | "no-fault-found"      // the first that is true; there is no "right"
  faults: Finding[]; allowed: (Finding & { loss: LossId; silent: boolean; name?: string })[] // name: what the site owner may read of it, from the paste
  notCompared: { what: string; reason: string; place?: Place; path?: string }[]
  waiting: { images: number; icons: number; links: number }        // empty fields, each path once
  groups: { id: string; answer: "list" | "separate" }[]            // so that three runs can be compared
  firstTag?: number                                                // where the tag stands in the body that is the one outer tag of the paste
  buttons?: { offset: number; classes: string[] }[]                // links that were a button, that the row of a list took out of a flex or grid box, or that were the row itself, where they stand in the body, with what each lacks of its box and corners, and icons with the size that they lack and what keeps them in their cell; for withButtonBoxes
  ownRatios?: { offset: number; same?: "w" | "h"; first?: readonly [number, number] }[] // icons of a list whose drawings have different ratios, for withButtonBoxes; `same`: the only side that keeps its size
  unnamed?: string[]                                               // links that show only an icon and have no name in the paste, by path; for withUnnamedLinks
  icons?: { path: string; drawn: PastedIconValue }[]               // the drawing of the paste for each icon field, by path; for withPastedIcons
}
