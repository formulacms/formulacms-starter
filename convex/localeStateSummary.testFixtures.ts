import { expect } from "vitest"
import type { convexTest } from "../convexTestWithExplicitAdmin"
import type { Id } from "./_generated/dataModel"
import {
  readAdminLocaleSource,
  readFrozenSnapshotProjection,
  titleFromPublicPage,
} from "./lib/publishing/snapshots"

/** Independent read-only oracle: never calls the summary writer. */
export async function assertStoredLocaleSummaries(
  t: ReturnType<typeof convexTest>,
  pageId?: Id<"pages">
) {
  await t.run(async (ctx) => {
    const states = await ctx.db.query("pageLocalePublicationStates").collect()
    for (const state of states.filter(
      (state) => !pageId || state.pageId === pageId
    )) {
      const source = await readAdminLocaleSource(ctx, state.pageId, state)
      const current = state.currentSnapshotId
        ? await readFrozenSnapshotProjection(
            ctx,
            state.currentSnapshotId,
            state.pageId,
            state.locale
          )
        : null
      const parent =
        current?.payload.route.kind === "routable"
          ? current.payload.route.ancestry.at(-1)
          : undefined
      expect(
        {
          adminSource: state.adminSource,
          adminTitle: state.adminTitle,
          adminSlug: state.adminSlug,
          adminUpdatedAt: state.adminUpdatedAt,
          currentTitle: state.currentTitle,
          currentSlug: state.currentSlug,
          currentParentId: state.currentParentId,
          currentParentPath: state.currentParentPath,
        },
        `${state.pageId}/${state.locale}`
      ).toEqual({
        adminSource:
          source.kind === "duplicate_drafts" ? undefined : source.kind,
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
        currentParentId: parent?.pageId,
        currentParentPath: parent?.canonicalPath,
      })
    }
  })
}
