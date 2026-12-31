import { readBlockDefinition } from "@/convex/lib/blocks"
import type { BlockDescriptorStructure, BlockStructure } from "@/convex/lib/blocks/identity"
import { currentValue, isRow } from "@/convex/lib/blocks/keptFields"
import { listAt, rowPlaces, unfillableList, type RowPlace } from "@/convex/lib/blocks/listPlaces"
import { madeRowId, withoutHandRows, type ListPost, type ListPostsPage, type ListSetting } from "@/convex/lib/blocks/listSettings"
import { isEditorialTextPrimitive, type Primitive } from "@/convex/lib/blocks/primitives"
import { buildFieldDoc } from "@/convex/lib/richtext/build"
import type { RichTextContractConfig } from "@/convex/lib/richtext/contracts"
import { formatSiteDate } from "@/lib/i18n/site-date"

/**
 * Posts become ordinary rows just before a page is drawn. The code of a block
 * draws them as rows that the owner wrote and knows nothing about posts. The
 * result is for the drawing only: never give it to an editor or to a save.
 */

type Row = Record<string, unknown>
export type FillWords = {
  /** The title of the one row of a list without posts. */
  noContent: string
  locale: string
  timeZone?: string | null
}

/** Two lists with the same question share one answer. The corrections of the places change the drawing, not the question. */
function listReadKey(setting: ListSetting): string {
  const { list: _list, places: _places, ...asked } = setting
  return JSON.stringify(Object.entries(asked).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** What to ask the server for, before `fillLists`. */
export function listReads(blocks: readonly BlockStructure[]): { key: string; setting: ListSetting }[] {
  const reads = new Map<string, ListSetting>()
  for (const block of blocks) {
    if (block.enabled === false) continue
    for (const { places: _places, ...setting } of block.lists ?? []) reads.set(listReadKey(setting), setting)
  }
  return [...reads].map(([key, setting]) => ({ key, setting }))
}

/** The day of a moment in the time zone of the site, as a date field stores it. */
function dayOf(date: string, { timeZone }: FillWords): string {
  const [month, day, year] = formatSiteDate(date, { locale: "en-US", timeZone }, { year: "numeric", month: "2-digit", day: "2-digit" }).split("/")
  return year ? `${year}-${month}-${day}` : ""
}

const textOf = (def: Primitive, text: string) =>
  def.kind === "richText" ? JSON.stringify(buildFieldDoc(text, def.config as RichTextContractConfig)) : text

/** What a place holds for one post; nothing leaves it empty. */
function placeValue({ def, shows }: RowPlace, post: ListPost, words: FillWords): unknown {
  if (!shows) return undefined
  const isText = def.kind === "text" || def.kind === "richText"
  if (typeof shows === "object") return isText ? textOf(def, shows.fixed) : def.kind === "icon" ? shows.fixed : undefined
  if (shows === "address") return def.kind === "link" ? { type: "internal", pageId: post.pageId } : undefined
  // The empty value of a picture field is the grey picture: a post without a picture keeps its place in the
  // design (owner, 2026-12-30). Every other picture place of a made row holds no picture at all (`makeRow`).
  if (shows === "picture") return def.kind === "image" ? post.picture ?? def.default : undefined
  if (shows === "date" && def.kind === "date") return dayOf(post.date, words)
  if (shows === "date" && def.kind === "datetime") return post.date
  if (!isText) return undefined
  const text = shows === "title" ? post.title
    : shows === "date" ? formatSiteDate(post.date, words, { dateStyle: "long" })
    : shows === "shortText" ? post.shortText
    : shows === "firstTag" ? post.tags[0] : undefined
  return text ? textOf(def, text) : undefined
}

const setAt = (row: Row, [name, ...rest]: string[], value: unknown): Row =>
  ({ ...row, [name!]: rest.length === 0 ? value : setAt(isRow(row[name!]) ? row[name!] as Row : {}, rest, value) })

/** One ordinary row. `values` gives what stands in it; every other field has the empty value of its kind, never an example. */
function makeRow(def: Primitive, places: RowPlace[], id: string, values: (place: RowPlace) => unknown): Row {
  let row: Row = {}
  for (const place of places) {
    const value = values(place) ?? (place.def.kind === "image" && place.def.validator.isOptional !== "optional" ? {} : undefined)
    if (value !== undefined) row = setAt(row, place.path.split("."), value)
    // An icon with a switch shows only while the switch is on.
    if (value && place.def.kind === "icon") {
      const beside = [...place.path.split(".").slice(0, -1), "withIcon"]
      if (places.some(({ path, def: other }) => path === beside.join(".") && other.kind === "boolean")) row = setAt(row, beside, true)
    }
  }
  return { ...currentValue(def, row) as Row, itemId: madeRowId(id) }
}

function madeRows(def: BlockDescriptorStructure, setting: ListSetting, page: ListPostsPage, words: FillWords): Row[] {
  const list = listAt(def, setting.list)
  if (!list || unfillableList(def, setting.list)) return []
  const places = rowPlaces(list.row, setting.places, list.example)
  if (page.posts.length > 0) return page.posts.map((post) => makeRow(list.row, places, post.pageId, (place) => placeValue(place, post, words)))
  // First a title as the owner corrected the places, then one as the design has them, then any other text.
  // The label of a link comes last: visitors may not see it.
  const titles = [...places, ...rowPlaces(list.row, [], list.example)].filter(({ shows }) => shows === "title")
  const title = titles.find(({ isLabel }) => !isLabel) ?? places.find(({ def: field, isLabel }) => !isLabel && isEditorialTextPrimitive(field)) ?? titles[0]
  return title ? [makeRow(list.row, places, "none", ({ path, def: field }) => path === title.path ? textOf(field, words.noContent) : undefined)] : []
}

/**
 * New blocks with the rows of the posts, without `lists`: nothing of the setting,
 * such as the number of a hidden tag, may reach the page. `pages` has the answers
 * by the keys of `listReads`; a list whose answer is not there yet stays empty.
 */
export function fillLists<B extends BlockStructure>(blocks: readonly B[], pages: Readonly<Record<string, ListPostsPage | undefined>>, words: FillWords): B[] {
  return blocks.map((block) => {
    if (!block.lists) return block
    const { lists, ...shown } = withoutHandRows(block)
    const def = readBlockDefinition(block.type)
    const filled = (lists ?? []).reduce<Row>((row, setting) => {
      const page = pages[listReadKey(setting)]
      return def && page && listAt(def, setting.list) ? setAt(row, setting.list.split("."), madeRows(def, setting, page, words)) : row
    }, shown)
    return filled as B
  })
}
