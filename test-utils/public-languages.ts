import type { MutationCtx } from "@/convex/_generated/server"

/**
 * Opens every enabled language of a fixture to visitors: marks the home page as
 * published in each of them, with any published version and without an address.
 * For tests whose subject is not the home page; the real way is to publish it.
 */
export async function openEveryLanguage(ctx: MutationCtx) {
  const settings = (await ctx.db.query("siteSettings").unique())!
  const pageId = settings.homePageId!
  const snapshot = (await ctx.db.query("pagePublishedSnapshots").first())!
  const open = { hasCurrentSnapshot: true, currentSnapshotId: snapshot._id }
  for (const locale of settings.enabledLocales) {
    const state = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale))
      .unique()
    if (state?.hasCurrentSnapshot) continue
    if (state) await ctx.db.patch("pageLocalePublicationStates", state._id, open)
    else
      await ctx.db.insert("pageLocalePublicationStates", {
        pageId, locale, draftGeneration: 0, publicGeneration: 1, releaseGeneration: 1,
        updatedAt: settings.updatedAt, ...open,
      })
  }
}
