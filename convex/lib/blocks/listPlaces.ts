import { button } from "./fields"
import type { ListPlace, ListSetting, PostValue } from "./listSettings"
import { childrenOf, isRow, type Definition } from "./keptFields"
import { isEditorialTextPrimitive, type Primitive } from "./primitives"
import { walkDef } from "./walk"

/**
 * Which place of a row shows which value of a post. It is worked out from the
 * definition of today at each drawing and at each Publish, so a changed design
 * gets a new match by itself. Nothing here knows a block by its name.
 */

export type RowPlace = {
  /** The path of the field in the row: "heading", or "price.amount" in a group. */
  path: string
  def: Primitive
  /** What it shows; without it, nobody chose anything and it stays empty. */
  shows?: PostValue | { fixed: string }
  /** The label of a link: the design can keep it for screen readers only. */
  isLabel?: true
}

/** The list at a path such as "items" or "primary.cards", with the example of its first row. */
export function listAt(def: Definition & { preview?: unknown }, path: string): { row: Primitive; example?: unknown } | undefined {
  const names = path.split(".")
  const [first, ...rest] = names
  const list = rest.reduce<Primitive | undefined>(
    (field, name) => field?.kind === "group" ? childrenOf(field)[name] : undefined,
    first === "primary" ? def.primary : first === "items" ? def.items : undefined
  )
  if (list?.kind !== "list") return undefined
  const rows = names.reduce<unknown>((value, name) => isRow(value) ? value[name] : undefined, def.preview)
  return { row: list.config.item as Primitive, example: Array.isArray(rows) ? rows[0] : undefined }
}

const isButton = (def: Primitive) =>
  def.kind === "group" && ["label", "link", "variant"].every((name) => childrenOf(def)[name]?.kind === childrenOf(button)[name]!.kind)

/** Why posts cannot fill a list, or nothing when they can. */
export type UnfillableList = "gone" | "buttons" | "list_inside" | "no_text"
export function unfillableList(def: Definition, path: string): UnfillableList | undefined {
  const row = listAt(def, path)?.row
  if (!row) return "gone"
  let buttons = false, inside = false, text = false
  walkDef(row, ({ def: field }) => {
    if (isButton(field)) { buttons = true; return "skip" }
    if (field.kind === "list") {
      if (isButton(field.config.item as Primitive)) buttons = true
      else inside = true
      return "skip"
    }
    if (isEditorialTextPrimitive(field)) text = true
  })
  if (buttons) return "buttons"
  if (inside) return "list_inside"
  return row.kind === "group" && text ? undefined : "no_text"
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
/** "publishedOn2" is published, on, 2. */
const wordsOf = (name: string) => plain(name.replace(/[\p{Ll}\d](?=\p{Lu})|\p{Ll}(?=\d)/gu, "$& ")).split(/[^a-z0-9]+/)
const TITLE = ["title", "heading", "headline", "titre"]
const DATE = ["date", "published", "posted"]
const TAG = ["category", "categories", "categorie", "tag", "tags", "label", "topic", "badge", "eyebrow", "etiquette"]
const SHORT_TEXT = ["excerpt", "description", "summary", "intro", "teaser", "body", "extrait", "resume"]
const ACTION = ["button", "link", "cta", "action"]

const MONTH = "(?:jan(?:uary|v(?:ier)?)?|feb(?:ruary)?|fev(?:r(?:ier)?)?|mar(?:ch|s)?|apr(?:il)?|avr(?:il)?|may|mai|june?|juin|july?|juil(?:let)?|" +
  "aug(?:ust)?|aout|sept?(?:ember|embre)?|oct(?:ober|obre)?|nov(?:ember|embre)?|dec(?:ember|embre)?)\\b\\.?"
const A_DATE = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}\\b|\\b\\d{1,2}(?:st|nd|rd|th|er)?\\s+(?:of\\s+)?${MONTH}|\\b${MONTH}\\s+\\d{1,4}\\b`)
const looksLikeDate = (text: string) => text.length <= 40 && A_DATE.test(plain(text))

/** The words of a stored text, also of a rich text. */
function readText(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith('{"type":"doc"')) return typeof value === "string" ? value.trim() : ""
  try {
    const read = (node: { text?: string; content?: never[] }): string => (node.text ?? "") + (node.content ?? []).map(read).join("")
    return read(JSON.parse(value)).trim()
  } catch {
    return ""
  }
}

/** Every place of a row, in the order of the definition, with what it shows. */
export function rowPlaces(row: Primitive, corrections: readonly ListPlace[] = [], example?: unknown): RowPlace[] {
  const places: RowPlace[] = []
  walkDef(row, ({ def, path }) => {
    if (def.kind === "list") return "skip"
    if (def.kind !== "group") places.push({ path, def })
  })
  const at = (path: string) => places.find((place) => place.path === path)
  const name = ({ path }: RowPlace) => path.slice(path.lastIndexOf(".") + 1)
  const called = (words: string[]) => (place: RowPlace) => wordsOf(name(place)).some((word) => words.includes(word))
  const words = ({ path, def }: RowPlace) =>
    readText(path.split(".").reduce<unknown>((value, key) => isRow(value) ? value[key] : undefined, example)) || readText(def.config.placeholder)
  const labelOf = ({ path, def }: RowPlace) => def.kind === "link" && typeof def.config.pairsWith === "string"
    ? at(path.slice(0, path.lastIndexOf(".") + 1) + def.config.pairsWith) : undefined
  const isTitleField = ({ def }: RowPlace) => def.kind === "richText" && def.config.contract === "title"

  const links = places.filter(({ def }) => def.kind === "link")
  const labels = new Set(links.map(labelOf))
  for (const label of labels) if (label) label.isLabel = true
  const texts = places.filter(({ def }) => isEditorialTextPrimitive(def))
  const free = () => texts.filter((place) => !place.shows && !labels.has(place))
  const give = (shows: PostValue, ...choices: (RowPlace | undefined)[]) => {
    const place = choices.find((choice) => choice && !choice.shows)
    if (place) place.shows = shows
    return place
  }

  const title = give("title", texts.find(isTitleField), free().find(called(TITLE)), free().find((place) => name(place) === "name"))
  const byKind = places.find(({ def }) => def.kind === "date" || def.kind === "datetime")
  give("date", byKind, free().find(called(DATE)), free().find((place) => looksLikeDate(words(place))))
  // A row with one text shows the title in it, whatever its name is.
  if (title || free().length > 1) give("firstTag", free().filter((place) => !called(ACTION)(place)).find(called(TAG)))
  give("picture", places.find(({ def }) => def.kind === "image"))
  const last = title ?? give("title", ...free().filter(({ def }) => def.config.multiline !== true), ...free(), ...texts)
  give("shortText", free().find(({ def }) => def.kind === "richText" || def.config.multiline === true), free().find(called(SHORT_TEXT)))
  // The address goes to the link that is named like the title, else to the first one: a card can have a second link of its own.
  const opens = links.find((link) => { const label = labelOf(link); return label && last && words(label) !== "" && words(label) === words(last) }) ?? links[0]
  if (opens) {
    opens.shows = "address"
    give("title", labelOf(opens))
  }

  for (const correction of corrections) {
    const place = at(correction.place)
    if (place) place.shows = correction.shows === "fixed" ? { fixed: correction.value } : correction.shows
  }
  return places
}

export type ListGap = { code: "list_not_fillable" | "list_without_title" | "list_place_empty"; path: string; kind: string }

/**
 * What the cards of the posts miss in the design of today, with the place: the
 * owner reads it before Publish. A place that the owner set to nothing is no
 * gap, and a post without a picture is none either: its place is taken.
 */
export function listGaps(def: Definition & { preview?: unknown }, setting: ListSetting): ListGap[] {
  const list = listAt(def, setting.list)
  const reason = unfillableList(def, setting.list)
  // A list that is gone from the design is nowhere on the page.
  if (!list || reason === "gone") return []
  if (reason === "buttons" || reason === "list_inside") return [{ code: "list_not_fillable", path: setting.list, kind: "list" }]
  const places = rowPlaces(list.row, setting.places, list.example)
  return [
    ...(places.some(({ shows }) => shows === "title") ? [] : [{ code: "list_without_title" as const, path: setting.list, kind: "list" }]),
    ...places.filter(({ def: field, shows }) => !shows && !["boolean", "select"].includes(field.kind) && field.config.editorial !== false)
      .map(({ path, def: field }) => ({ code: "list_place_empty" as const, path: `${setting.list}.${path}`, kind: field.kind })),
  ]
}
