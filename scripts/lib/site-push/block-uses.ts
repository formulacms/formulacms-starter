import { humanize } from "../../../lib/humanize"
import { listEntries } from "../../../lib/site/list-source"
import type { BackupRow, BackupTables } from "./zip"

/** Every word of the stop, in one place. */
const PLACES = {
  erasing: "being erased",
  trash: "in Trash",
  off: "language is off",
  ai: "open AI suggestion",
}
const WORDS = {
  push: {
    start: "Push stopped.",
    uses: (count: number, block: string, pages: string) => count === 1
      ? `1 page uses this block: ${block}. Remove it from this page on the live site, then push again: ${pages}.`
      : `${count} pages use this block: ${block}. Remove it from these pages on the live site, then push again: ${pages}.`,
    unreadable: "A published version on the live site cannot be read:",
    unchanged: "The live site was not changed.",
    end: [],
  },
  restore: {
    start: "Restore stopped.",
    uses: (count: number, block: string) => count === 1
      ? `1 page in this backup uses a block that its code does not have: ${block}.`
      : `${count} pages in this backup use a block that its code does not have: ${block}.`,
    unreadable: "A published version in this backup cannot be read:",
    unchanged: "The site was not changed.",
    end: ["Choose another backup."],
  },
}

export class SiteStoppedError extends Error {}

/** The line that a command prints when it ends early. A stop has its own words. */
export function failureLine(command: "Push" | "Restore", error: unknown): string {
  if (error instanceof SiteStoppedError) return error.message
  return `${command} failed: ${error instanceof Error ? error.message : "The command did not finish."}`
}

/** `selected` is what the schema accepts for the output of an AI job; every other place accepts `installed`. */
export type CodeBlocks = { installed: ReadonlySet<string>; selected: ReadonlySet<string> }
/** `type: null` is a published version that is missing or cannot be read. */
export type BlockUse = { type: string | null; page: string; language: string; place?: string }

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

/** Every use, in a backup, of a block type that the code does not have. Old versions in history do not count. */
export function unknownBlockUses(tables: BackupTables, code: CodeBlocks): BlockUse[] {
  const rows = (table: string) => [...(tables.get(table)?.values() ?? [])]
  const row = (table: string, id: unknown) => tables.get(table)?.get(String(id))
  const states = rows("pageLocalePublicationStates")
  const purges = new Map(rows("pagePurges").map((purge) => [purge.pageId, purge]))
  const trashed = new Set(rows("pagePublicationPageStates")
    .filter((state) => state.lifecycleState === "trashed").map((state) => state.pageId))
  const enabled = rows("siteSettings")[0]?.enabledLocales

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

  const found = new Map<string, BlockUse>()
  const add = (type: string | null, pageId: unknown, locale: string, ai?: { title: unknown }) => {
    const place = ai ? PLACES.ai : placeOf(pageId, locale)
    const key = JSON.stringify([type, pageId, locale, place])
    if (!found.has(key)) {
      found.set(key, { type, page: pageName(pageId, locale, ai?.title), language: languageName(locale), ...(place ? { place } : {}) })
    }
  }
  const scan = (blocks: unknown, pageId: unknown, locale: unknown, ai?: { title: unknown }, accepted = code.installed) => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      const { type } = fields(block)
      if (typeof type === "string" && !accepted.has(type)) add(type, pageId, String(locale), ai)
    }
  }

  for (const [table, idField] of [["pages", "_id"], ["pageStaging", "pageId"]] as const) {
    for (const item of rows(table)) {
      for (const [locale, content] of Object.entries(fields(item.content))) scan(fields(content).blocks, item[idField], locale)
    }
  }
  for (const draft of rows("pageLocaleDrafts")) scan(fields(draft.content).blocks, draft.pageId, draft.locale)
  for (const state of states) {
    // A withdrawn page keeps its last version as the base of its draft.
    const snapshotId = state.currentSnapshotId ?? state.draftBaseSnapshotId
    if (!snapshotId) continue
    const blocks = publishedBlocks(row("pageLocalePublicationCandidates", row("pagePublishedSnapshots", snapshotId)?.candidateId))
    if (blocks) scan(blocks, state.pageId, state.locale)
    // The permanent delete of a page removes its versions before this row.
    else if (!purges.has(state.pageId)) add(null, state.pageId, String(state.locale))
  }
  // Accept, Dismiss and expiry clear these copies, so each one here is open.
  for (const job of rows("aiJobs")) {
    for (const copy of [fields(job.sourcePage), fields(job.suggestion)]) {
      for (const blocks of [copy.blocks, fields(copy.draft).blocks]) scan(blocks, job.pageId, job.locale, { title: job.title })
    }
  }
  for (const unit of rows("aiJobUnits")) {
    const job = row("aiJobs", unit.jobId)
    scan([unit.output], job?.pageId, job?.locale ?? "", { title: job?.title }, code.selected)
  }
  return [...found.values()]
}

const names = (uses: BlockUse[]) =>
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
      return words.uses(own.length, humanize(type), names(own))
    }),
    ...(unreadable.length ? [`${words.unreadable} ${names(unreadable)}.`, words.unchanged] : []),
    ...words.end,
  ].join(" ")
  // Titles are editor input: do not allow terminal control codes.
  throw new SiteStoppedError(message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "))
}
