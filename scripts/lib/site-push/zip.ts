import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { isDeepStrictEqual } from "node:util"

export type BackupRow = Record<string, unknown> & { _id: string; _creationTime: number }
export type BackupTables = Map<string, Map<string, BackupRow>>
export type TableDiff = { added: number; changed: number; removed: number }
export type RestoreDiff = {
  tables: Record<string, TableDiff>
  pagesAdded: string[]
  pagesChanged: string[]
  messages: number
  newestMessage: number | null
  images: string[]
  hasChanges: boolean
}

/** Info-ZIP is also used in the rehearsal. No extraction, shell or data log.
 * Consume documents.jsonl one line at a time, including nested components.
 */
async function lines(args: string[], consume: (line: string) => void): Promise<void> {
  const child = spawn("unzip", args, { stdio: ["ignore", "pipe", "ignore"] })
  const finished = new Promise<void>((resolve, reject) => {
    child.once("error", () => reject(new Error("Restore needs unzip installed to read backup ZIP files.")))
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error("Could not read the backup ZIP file.")))
  })
  // Attach rejection handling before asynchronously consuming the stream.
  void finished.catch(() => {})
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity })
  try {
    for await (const line of reader) consume(line)
    await finished
  } catch (error) {
    child.kill()
    await finished.catch(() => {})
    throw error
  } finally { reader.close() }
}

export async function readBackup(path: string): Promise<BackupTables> {
  const entries: string[] = []
  await lines(["-Z1", path], (line) => entries.push(line))
  const seen = new Set<string>()
  const documents: { name: string; table: string }[] = []
  for (const name of entries) {
    if (seen.has(name) || /[\\\x00-\x1f\x7f*?\[\]]/.test(name) ||
      name.startsWith("/") || name.split("/").some((part) => part === "." || part === "..")) {
      throw new Error("Unexpected backup ZIP layout. Restore stopped before changing the site.")
    }
    seen.add(name)
    if (name === "README.md") continue
    const match = /^(?:(?:_components\/[A-Za-z0-9_-]+)\/)*([A-Za-z0-9_]+)\/(.+)$/.exec(name)
    const directory = /^(?:_components\/[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9_]+\/)?$/.test(name)
    if (name.endsWith("/") && directory) continue
    if (!match) throw new Error("Unexpected backup ZIP layout. Restore stopped before changing the site.")
    const [, table, leaf] = match
    if (table === "_tables" && leaf === "documents.jsonl") continue
    if (leaf === "documents.jsonl") documents.push({ name, table: name.slice(0, -"/documents.jsonl".length) })
    else if (leaf === "generated_schema.jsonl") continue
    else if (table === "_storage" && !leaf.includes("/") && leaf.length > 0) continue
    else throw new Error("Unexpected backup ZIP layout. Restore stopped before changing the site.")
  }
  if (!documents.length) throw new Error("The backup contains no document tables.")
  const result: BackupTables = new Map()
  for (const entry of documents) {
    const rows = new Map<string, BackupRow>()
    await lines(["-p", path, entry.name], (line) => {
      if (!line.trim()) return
      let row: BackupRow
      try { row = JSON.parse(line) as BackupRow } catch { throw new Error("Invalid backup document. No contents were printed.") }
      if (!row || typeof row !== "object" || Array.isArray(row) || typeof row._id !== "string" ||
        !row._id || typeof row._creationTime !== "number" || !Number.isFinite(row._creationTime) || rows.has(row._id)) {
        throw new Error("Invalid or duplicate backup document. No contents were printed.")
      }
      rows.set(row._id, row)
    })
    result.set(entry.table, rows)
  }
  return result
}

function title(tables: BackupTables, row: BackupRow): string {
  for (const state of tables.get("pageLocalePublicationStates")?.values() ?? []) {
    if (state.pageId === row._id && typeof state.adminTitle === "string" && state.adminTitle.trim()) return state.adminTitle
  }
  if (row.content && typeof row.content === "object") {
    for (const content of Object.values(row.content)) {
      if (content && typeof content === "object" && "title" in content && typeof content.title === "string") return content.title
    }
  }
  return "Untitled page"
}

export function diffBackups(chosen: BackupTables, fresh: BackupTables): RestoreDiff {
  const tables: Record<string, TableDiff> = {}
  for (const name of new Set([...chosen.keys(), ...fresh.keys()])) {
    const before = chosen.get(name) ?? new Map<string, BackupRow>()
    const after = fresh.get(name) ?? new Map<string, BackupRow>()
    tables[name] = {
      added: [...after.keys()].filter((id) => !before.has(id)).length,
      removed: [...before.keys()].filter((id) => !after.has(id)).length,
      changed: [...after].filter(([id, row]) => before.has(id) && !isDeepStrictEqual(before.get(id), row)).length,
    }
  }
  const oldPages = chosen.get("pages") ?? new Map<string, BackupRow>()
  const newPages = fresh.get("pages") ?? new Map<string, BackupRow>()
  const changed = new Set<string>()
  for (const name of ["pages", "pageLocaleDrafts", "pageLocalePublicationStates"]) {
    const before = chosen.get(name) ?? new Map<string, BackupRow>()
    const after = fresh.get(name) ?? new Map<string, BackupRow>()
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(id), b = after.get(id)
      if (!isDeepStrictEqual(a, b)) {
        const pageId = name === "pages" ? id : (b ?? a)?.pageId
        if (typeof pageId === "string" && oldPages.has(pageId) && newPages.has(pageId)) changed.add(pageId)
      }
    }
  }
  const messages = [...(fresh.get("formSubmissions")?.values() ?? [])].filter((row) =>
    !chosen.get("formSubmissions")?.has(row._id) || !isDeepStrictEqual(chosen.get("formSubmissions")?.get(row._id), row))
  const images = [...(fresh.get("_storage")?.values() ?? [])].filter((row) =>
    !chosen.get("_storage")?.has(row._id) || !isDeepStrictEqual(chosen.get("_storage")?.get(row._id), row))
  return {
    tables,
    pagesAdded: [...newPages.values()].filter((row) => !oldPages.has(row._id)).map((row) => title(fresh, row)),
    pagesChanged: [...changed].map((id) => title(fresh, newPages.get(id)!)),
    messages: messages.length,
    newestMessage: messages.length ? Math.max(...messages.map((row) => row._creationTime)) : null,
    images: images.map((row) => {
      const media = [...(fresh.get("media")?.values() ?? [])].find((item) => item.storageId === row._id)
      return typeof media?.filename === "string" ? media.filename : typeof row.filename === "string" ? row.filename : "Image"
    }),
    hasChanges: Object.values(tables).some((diff) => diff.added > 0 || diff.changed > 0 || diff.removed > 0),
  }
}

// Titles and filenames may be editor input: do not allow terminal control codes.
const label = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 160)
const summary = (items: string[]) => `${items.length}${items.length ? ` (${items.slice(0, 2).map(label).join(", ")}${items.length > 2 ? ", …" : ""})` : ""}`
const localTime = (value: string | number) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(new Date(value))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)!.value
  return `${part("weekday")} ${part("month")} ${part("day")}, ${part("hour")}:${part("minute")} ${part("dayPeriod")}`
}
export function restoreWarning(record: { number: number; utcTime: string; commitSha: string }, diff: RestoreDiff): string {
  const content = diff.hasChanges ? [
    "Restoring will remove or undo this content, which is newer than that push:",
    `  Pages added: ${summary(diff.pagesAdded)}`,
    `  Pages changed since then (their changes will be lost): ${summary(diff.pagesChanged)}`,
    `  Contact messages: ${diff.messages}${diff.newestMessage === null ? "" : ` (newest ${localTime(diff.newestMessage)})`}`,
    `  Images: ${summary(diff.images)}`,
  ].join("\n") : "Nothing was added or changed since that push."
  return [
    `Restore code and data to push ${record.number} (${localTime(record.utcTime)}, commit ${record.commitSha.slice(0, 7)})?`,
    "", content, "",
    "Sign-in: the password from that push comes back. If you changed it since then, sign in with the old one.", "",
    ...(diff.hasChanges ? ["  d  Download them first: save a full backup now, show where it is, then stop"] : []),
    "  r  Restore anyway", "  c  Cancel", "",
  ].join("\n")
}
