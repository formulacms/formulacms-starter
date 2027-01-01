import { humanize } from "../../../lib/humanize"
import { listEntries } from "../../../lib/site/list-source"
import type { BackupRow, BackupTables } from "./zip"

export const NOT_ONLINE = "Your site was not put online."
export const NOT_BACK = "The earlier code was not put online."
export const STAY_OR_CHOOSE = "The live site was not changed. Go back to another version with its number, or correct the code in your folder and run pnpm site:prod."

/** Where the block is: a page, a menu, or places when it is in both. */
export type Kind = "page" | "menu" | "place"
export const kindOf = (uses: Iterable<{ from: BlockPlace["from"] }>): Kind => {
  const menus = [...uses].map(({ from }) => from === "menu")
  return menus.every(Boolean) ? "menu" : menus.some(Boolean) ? "place" : "page"
}

/** Every word of the stop, in one place. */
const PLACES = {
  erasing: "being erased",
  trash: "in Trash",
  off: "language is off",
  ai: "open AI suggestion",
}
const WORDS = {
  push: {
    start: NOT_ONLINE,
    uses: (count: number, block: string, pages: string, kind: Kind) => count === 1
      ? `1 ${kind} uses this block: ${block}. Remove it from this ${kind} on the live site, then run pnpm site:prod again: ${pages}.`
      : `${count} ${kind}s use this block: ${block}. Remove it from these ${kind}s on the live site, then run pnpm site:prod again: ${pages}.`,
    unreadable: "A published page on the live site cannot be read:",
    unchanged: ["The live site was not changed."],
    end: [],
  },
  restore: {
    start: "Restore stopped.",
    uses: (count: number, block: string, _pages: string, kind: Kind) => count === 1
      ? `1 ${kind} in this backup uses a block that its code does not have: ${block}.`
      : `${count} ${kind}s in this backup use a block that its code does not have: ${block}.`,
    unreadable: "A published page in this backup cannot be read:",
    unchanged: ["The site was not changed."],
    end: ["Choose another version."],
  },
  rollback: {
    start: NOT_BACK,
    uses: (count: number, block: string, pages: string, kind: Kind) =>
      `That code has no block "${block}", but ${count === 1 ? `1 ${kind} uses` : `${count} ${kind}s use`} this block: ${pages}.`,
    unreadable: "A published page on the live site cannot be read:",
    unchanged: [],
    end: [STAY_OR_CHOOSE],
  },
}

export class SiteStoppedError extends Error {}

/** The line that a command prints when it ends early. A stop has its own words. */
export function failureLine(command: "Push" | "Restore" | "Rollback", error: unknown): string {
  if (error instanceof SiteStoppedError) return error.message
  return `${{ Push: NOT_ONLINE, Restore: "Restore failed:", Rollback: NOT_BACK }[command]} ${error instanceof Error ? error.message : "The command did not finish."}`
}

/** `selected` is what the schema accepts for the output of an AI job; every other place accepts `installed`. */
export type CodeBlocks = { installed: ReadonlySet<string>; selected: ReadonlySet<string> }
/** `type: null` is a published version that is missing or cannot be read. */
export type BlockUse = { type: string | null; from: BlockPlace["from"]; page: string; language: string; place?: string }

export function codeBlocks(entries: unknown): CodeBlocks {
  if (!Array.isArray(entries) || !entries.every((entry) => typeof fields(entry).type === "string")) {
    throw new Error("The block list of the code cannot be read. The site was not changed.")
  }
  const list = entries as { type: string; selected?: boolean }[]
  return {
    installed: new Set(list.map((entry) => entry.type)),
    selected: new Set(list.filter((entry) => entry.selected !== false).map((entry) => entry.type)),
  }
}

/** The list of an older commit can break today's other manifest rules, so only type and selection are read. */
export function parseBlockList(text: string): CodeBlocks {
  let list: unknown
  try { list = listEntries(JSON.parse(text), "blocks") } catch { /* codeBlocks stops below. */ }
  return codeBlocks(list)
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function languageName(locale: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? locale } catch { return locale }
}

/** The blocks of a published version, or undefined when its text cannot be read. */
function publishedBlocks(candidate: BackupRow | undefined): unknown[] | undefined {
  try {
    const { content } = fields(fields(JSON.parse(String(candidate?.payloadJson))).localized)
    const blocks = content && typeof content === "object" ? (fields(content).blocks ?? []) : undefined
    return Array.isArray(blocks) && blocks.every((block) => typeof fields(block).type === "string") ? blocks : undefined
  } catch { return undefined }
}

/** One stored block and its page, or its menu item. `block: null` is a published version that is missing or cannot be read. */
export type BlockPlace = { block: Record<string, unknown> | null; from: "page" | "menu" | "ai" | "unit"; pageId: unknown; page: string; language: string; place?: string }

/** Every block in a backup, of drafts, live versions, menus and open AI work. Old versions in history do not count. */
export function* blockPlaces(tables: BackupTables): Generator<BlockPlace> {
  const rows = (table: string) => [...(tables.get(table)?.values() ?? [])]
  const row = (table: string, id: unknown) => tables.get(table)?.get(String(id))
  const states = rows("pageLocalePublicationStates")
  const purges = new Map(rows("pagePurges").map((purge) => [purge.pageId, purge]))
  const trashed = new Set(rows("pagePublicationPageStates")
    .filter((state) => state.lifecycleState === "trashed").map((state) => state.pageId))
  const { enabledLocales: enabled, defaultLocale: main } = rows("siteSettings")[0] ?? {}

  const pageName = (pageId: unknown, locale: string, fallback: unknown): string => {
    const own = states.filter((state) => state.pageId === pageId)
    const state = own.find((item) => item.locale === locale)
    const page = row("pages", pageId)
    const purge = purges.get(pageId)
    const titles = fields(purge?.localizedTitles)
    const slug = state?.adminSlug ?? page?.slug ?? purge?.slug
    return [
      state?.adminTitle, titles[locale], fields(fields(page?.content)[locale]).title,
      ...own.map((item) => item.adminTitle), ...Object.values(titles),
      ...Object.values(fields(page?.content)).map((content) => fields(content).title),
      state?.currentPath ?? (slug ? `/${slug}` : undefined), fallback,
    ].find((name): name is string => typeof name === "string" && name.trim() !== "") ?? "Untitled page"
  }
  const placeOf = (pageId: unknown, locale: string): string | undefined => {
    if (purges.has(pageId)) return PLACES.erasing
    if (trashed.has(pageId)) return PLACES.trash
    return Array.isArray(enabled) && !enabled.includes(locale) ? PLACES.off : undefined
  }
  function* scan(blocks: unknown, from: BlockPlace["from"], pageId: unknown, locale: string, title?: unknown): Generator<BlockPlace> {
    if (!Array.isArray(blocks) || blocks.length === 0) return
    const place = from === "page" ? placeOf(pageId, locale) : PLACES.ai
    const at = { from, pageId, page: pageName(pageId, locale, title), language: languageName(locale), ...(place ? { place } : {}) }
    for (const block of blocks) yield { block: block === null ? null : fields(block), ...at }
  }

  for (const [table, idField] of [["pages", "_id"], ["pageStaging", "pageId"]] as const) {
    for (const item of rows(table)) {
      for (const [locale, content] of Object.entries(fields(item.content))) yield* scan(fields(content).blocks, "page", item[idField], locale)
    }
  }
  for (const draft of rows("pageLocaleDrafts")) yield* scan(fields(draft.content).blocks, "page", draft.pageId, String(draft.locale))
  for (const state of states) {
    // A withdrawn page keeps its last version as the base of its draft.
    const snapshotId = state.currentSnapshotId ?? state.draftBaseSnapshotId
    if (!snapshotId) continue
    const blocks = publishedBlocks(row("pageLocalePublicationCandidates", row("pagePublishedSnapshots", snapshotId)?.candidateId))
    // The permanent delete of a page removes its versions before this row.
    if (blocks || !purges.has(state.pageId)) yield* scan(blocks ?? [null], "page", state.pageId, String(state.locale))
  }
  for (const menu of rows("menus")) {
    const place = menu.deletedAt === undefined ? undefined : PLACES.trash
    for (const item of Array.isArray(menu.nav) ? menu.nav.map(fields) : []) {
      const label = Object.values({ [String(main)]: fields(item.label)[String(main)], ...fields(item.label) }).find(Boolean)
      const page = [menu.slug === "primary" ? "Main navigation" : menu.slug, label].filter(Boolean).join(", ")
      for (const [locale, blocks] of Object.entries(fields(fields(item.panel).blocks))) {
        const off = Array.isArray(enabled) && !enabled.includes(locale) ? PLACES.off : undefined
        for (const block of Array.isArray(blocks) ? blocks : [])
          yield { block: fields(block), from: "menu", pageId: `${menu._id} ${item.id}`, page, language: languageName(locale), ...(place ?? off ? { place: place ?? off } : {}) }
      }
    }
  }
  // Accept, Dismiss and expiry clear these copies, so each one here is open.
  for (const job of rows("aiJobs")) {
    for (const copy of [fields(job.sourcePage), fields(job.suggestion)]) {
      for (const blocks of [copy.blocks, fields(copy.draft).blocks]) yield* scan(blocks, "ai", job.pageId, String(job.locale), job.title)
    }
  }
  for (const unit of rows("aiJobUnits")) {
    const job = row("aiJobs", unit.jobId)
    yield* scan([unit.output], "unit", job?.pageId, String(job?.locale ?? ""), job?.title)
  }
}

/** Every use, in a backup, of a block type that the code does not have. */
export function unknownBlockUses(tables: BackupTables, code: CodeBlocks): BlockUse[] {
  const found = new Map<string, BlockUse>()
  for (const { block, from, pageId, page, language, place } of blockPlaces(tables)) {
    const type = block ? block.type : null
    if (type !== null && (typeof type !== "string" || (from === "unit" ? code.selected : code.installed).has(type))) continue
    const key = JSON.stringify([type, pageId, language, place])
    if (!found.has(key)) found.set(key, { type, from, page, language, ...(place ? { place } : {}) })
  }
  return [...found.values()]
}

/** Titles are editor input: do not allow terminal control codes. */
export const printable = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
export const pageNames = (uses: Pick<BlockUse, "page" | "language" | "place">[]) =>
  uses.map(({ page, language, place }) => `${page} (${language}${place ? `, ${place}` : ""})`).join(", ")

/** Stop before the first change when the data uses a block that the code does not have. */
export function assertBlocksInstalled(command: keyof typeof WORDS, tables: BackupTables, code: CodeBlocks): void {
  const uses = unknownBlockUses(tables, code)
  if (!uses.length) return
  const words = WORDS[command]
  const unreadable = uses.filter((use) => use.type === null)
  const types = [...new Set(uses.flatMap((use) => use.type ?? []))]
  const message = [
    words.start,
    // A page in two languages stands in the list twice, so it counts twice.
    ...types.map((type) => {
      const own = uses.filter((use) => use.type === type)
      return words.uses(own.length, humanize(type), pageNames(own), kindOf(own))
    }),
    ...(unreadable.length ? [`${words.unreadable} ${pageNames(unreadable)}.`, ...words.unchanged] : []),
    ...words.end,
  ].join(" ")
  throw new SiteStoppedError(printable(message))
}
