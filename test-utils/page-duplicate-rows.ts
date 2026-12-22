import type { convexTest } from "../convexTestWithExplicitAdmin"

type App = ReturnType<typeof convexTest>

/** Tables a refused duplicate must leave untouched; shared by the duplicate tests. */
export const duplicateForbiddenTables = [
  "pagePublishedSnapshots", "pageLocalePublicationCandidates", "pageLocalePublicationReleases",
  "pageHistoricalLocaleRoutes", "redirects", "pageRevisions", "menus", "menuReferences",
  "pageEditorLocks", "pagePresence", "pagePublicationPreviewSessions", "pagePurges",
] as const

export const duplicateRefusalTables = [
  "pages", "pagePublicationPageStates", "pageSharedDrafts", "pageLocaleDrafts", "pageLocalePublicationStates",
  "pagePublicationDocumentReferences", "pagePublicationMediaReferences", "pagePublicationBlockReferences",
  "blockOccurrenceUsage", "blockOccurrenceSources", "blockOccurrenceSourceMembers", "blockOccurrenceCounts", "pilotEnvelope",
  ...duplicateForbiddenTables,
] as const

/** Every row of every refusal table, to prove a refused duplicate wrote nothing. */
export function allDuplicateRows(t: App) {
  return t.run(async (ctx) => Object.fromEntries(await Promise.all(
    duplicateRefusalTables.map(async (table) => [table, await ctx.db.query(table).collect()])
  )))
}
