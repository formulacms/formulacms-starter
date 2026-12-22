import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { occurrenceUsageWrites } from "./staging"
import {
  readFrozenSnapshotProjection,
  resolveAdminLocaleSource,
  titleFromPublicPage,
  type SnapshotPayload,
} from "./snapshots"

export type LocaleStateSummary = Pick<
  Doc<"pageLocalePublicationStates">,
  | "adminTitle"
  | "adminSlug"
  | "adminUpdatedAt"
  | "adminSource"
  | "currentTitle"
  | "currentSlug"
  | "currentParentId"
  | "currentParentPath"
>

/** Refresh after the caller's writes, in the same transaction. Never owns childMove. */
export async function refreshLocaleStateSummary(
  ctx: MutationCtx,
  localeStateId: Id<"pageLocalePublicationStates">,
  hints?: { current?: SnapshotPayload }
): Promise<LocaleStateSummary | null> {
  const state = await ctx.db.get("pageLocalePublicationStates", localeStateId)
  if (!state) return null
  // The row, not a caller's stale selector, decides whether the hint is usable.
  const hint =
    hints?.current && hints.current.snapshotId === state.currentSnapshotId
      ? hints.current
      : undefined
  const source = await resolveAdminLocaleSource(ctx, state.pageId, state, hint)
  const current = state.currentSnapshotId
    ? (hint ??
      (source.kind === "snapshot" &&
      source.projection.snapshotId === state.currentSnapshotId
        ? source.projection
        : await readFrozenSnapshotProjection(
            ctx,
            state.currentSnapshotId,
            state.pageId,
            state.locale
          )))
    : null
  // Frozen ancestry is root-first; the final item is the immediate parent.
  const parent =
    current?.payload.route.kind === "routable"
      ? current.payload.route.ancestry.at(-1)
      : undefined
  const summary: LocaleStateSummary = {
    adminSource: source.kind === "duplicate_drafts" ? undefined : source.kind,
    adminTitle:
      source.kind === "draft" || source.kind === "snapshot"
        ? source.title
        : undefined,
    adminSlug:
      source.kind === "draft"
        ? source.draft.slug
        : source.kind === "snapshot"
          ? source.projection.payload.localized.slug
          : undefined,
    adminUpdatedAt:
      source.kind === "draft" ? source.draft.updatedAt : undefined,
    currentTitle: current
      ? titleFromPublicPage(current.publicPage, state.locale).trim()
      : undefined,
    currentSlug: current?.payload.localized.slug,
    currentParentId: parent?.pageId as Id<"pages"> | undefined,
    currentParentPath: parent?.canonicalPath,
  }
  if (
    (Object.keys(summary) as Array<keyof LocaleStateSummary>).some(
      (key) => state[key] !== summary[key]
    )
  ) {
    await occurrenceUsageWrites(ctx).patch("pageLocalePublicationStates", localeStateId, summary)
  }
  return summary
}
