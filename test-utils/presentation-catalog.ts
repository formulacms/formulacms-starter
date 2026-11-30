import type {
  BlockPresentationCatalog,
  BlockPresentationEntry,
} from "../convex/lib/blocks/presentationResolution"

type PresentationModule = typeof import("../convex/lib/blocks/presentations")
type Ctx =
  | import("../convex/_generated/server").QueryCtx
  | import("../convex/_generated/server").MutationCtx

/** A second choice for generic policy tests, independent of shipped styles. */
export function testPresentationReaders(
  actual: PresentationModule,
  type: string,
  state: () => BlockPresentationEntry["state"] = () => "active"
) {
  async function readBlockPresentationCatalog(): Promise<BlockPresentationCatalog> {
    const base = await actual.readBlockPresentationCatalog()
    const entry = base.entries.find(
      (entry) => entry.type === type && entry.id === "default"
    )
    if (!entry) throw new Error(`Test presentation requires Default for ${type}`)
    const catalog = {
      ...base,
      entries: [
        ...base.entries,
        { ...entry, id: "centered", label: "Test style", state: state() },
      ],
    }
    return {
      ...catalog,
      revision: await actual.blockPresentationCatalogRevision(catalog),
    }
  }
  return {
    ...actual,
    readBlockPresentationCatalog,
    async readEffectiveBlockPresentationCatalog(ctx: Ctx) {
      // Keep the real reader's settings validation before applying the fixture.
      await actual.readEffectiveBlockPresentationCatalog(ctx)
      const settings = await ctx.db.query("siteSettings").take(2)
      return actual.blockPresentationCatalogWithArchives(
        await readBlockPresentationCatalog(),
        settings[0]?.archivedBlockPresentationsV1 ?? []
      )
    },
  }
}
