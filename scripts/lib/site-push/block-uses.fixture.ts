import type { BackupTables } from "./zip"

type Rows = Record<string, Record<string, unknown>[]>

/** One backup from its parts. A row without an id gets one. */
export function backupOf(...parts: Rows[]): BackupTables {
  const tables: BackupTables = new Map()
  for (const [name, rows] of parts.flatMap((part) => Object.entries(part))) {
    const table = tables.get(name) ?? new Map()
    for (const row of rows) {
      const _id = String(row._id ?? `${name}-${table.size}`)
      table.set(_id, { _creationTime: 1000, ...row, _id })
    }
    tables.set(name, table)
  }
  return tables
}

export const blocksOf = (...types: string[]) => types.map((type) => ({ id: type, type, enabled: true, primary: {} }))

/** One page in one language. The versions run from old to new; the last one is live. */
export function livePage(pageId: string, locale: string, adminTitle: string, ...versions: string[][]): Rows {
  const id = (version: number) => `${pageId}-${locale}-${version}`
  return {
    pages: [{ _id: pageId, slug: pageId }],
    pageLocalePublicationStates: [{ _id: `${pageId}-${locale}`, pageId, locale, adminTitle, currentSnapshotId: id(versions.length - 1) }],
    pagePublishedSnapshots: versions.map((_, version) => ({ _id: id(version), pageId, locale, candidateId: `text-${id(version)}` })),
    pageLocalePublicationCandidates: versions.map((types, version) => ({
      _id: `text-${id(version)}`, pageId, locale,
      payloadJson: JSON.stringify({ localized: { slug: pageId, content: { title: adminTitle, blocks: blocksOf(...types) } } }),
    })),
  }
}
