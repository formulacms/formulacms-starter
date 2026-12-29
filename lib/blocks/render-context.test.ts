import { beforeEach, describe, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import type { Block } from "@/convex/lib/blocks"
import type { Id } from "@/convex/_generated/dataModel"

const reads = vi.hoisted(() => ({
  publicQuery: vi.fn(),
  previewQuery: vi.fn(),
  cacheEntries: [] as { key: string[]; tags: readonly string[] }[],
}))
vi.mock("convex/nextjs", () => ({ fetchQuery: reads.publicQuery }))
vi.mock("@/lib/auth/server", () => ({ fetchAuthQuery: reads.previewQuery }))
vi.mock("@/lib/cms/cache", () => ({
  cachedCmsRead: (
    run: () => unknown,
    key: string[],
    _fallback: unknown,
    tags: readonly string[]
  ) => {
    reads.cacheEntries.push({ key, tags })
    return run()
  },
  CMS_TAGS: { pages: "pages" },
}))
vi.mock("@/convex/lib/blocks/presentations", () => ({
  readBlockPresentationCatalog: async () => undefined,
}))
// No shipped block has a relation field, so the relation-id collector is
// stubbed: the test proves the caller's grouping, not block collection.
const relations = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock("@/convex/lib/blocks/resolve", () => ({
  collectRelationIds: () => relations.ids,
}))

import { FIXTURE_FORM_TYPE, fixtureAsBlock } from "@/test-utils/fixture-blocks"
import { buildBlockRenderContext } from "./render-context"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

/** A section that needs the Forms module. */
const formBlock = fixtureAsBlock({ id: "contact", type: FIXTURE_FORM_TYPE, enabled: true, primary: { heading: "Contact" } })

// Link collection walks any block value, so no shipped block type is needed.
const linkedBlock = (index: number) =>
  ({
    id: `block-${index}`,
    type: "example-links",
    enabled: true,
    items: [
      {
        id: `link-${index}`,
        label: "Go",
        variant: "primary",
        withIcon: false,
        enabled: true,
        link: { type: "internal", pageId: `page_${index}` as Id<"pages"> },
      },
    ],
  }) as unknown as Block

/** Answers like the link-path batch read, refusing more than 50 ids. */
async function cappedPathRead(_reference: unknown, args: { ids: string[] }) {
  if (args.ids.length > 50) throw new Error("TOO_MANY_IDS")
  return Object.fromEntries(args.ids.map((id) => [id, `/path/${id}`]))
}

beforeEach(() => {
  relations.ids = []
  reads.cacheEntries.length = 0
  reads.publicQuery.mockReset().mockImplementation(cappedPathRead)
  reads.previewQuery.mockReset().mockImplementation(cappedPathRead)
})

it.each(["en", "fr"])("reads Form visibility under the existing page cache tag (%s)", async (locale) => {
  reads.publicQuery.mockResolvedValue({ form: false })
  const result = await buildBlockRenderContext({
    blocks: [formBlock],
    renderLocale: locale, defaultLocale: "en", isPreview: false, languageVersion: 1, publicPath: "/contact",
  })
  expect(result.moduleAvailability).toEqual({ form: false })
  expect(getFunctionName(reads.publicQuery.mock.calls[0]![0])).toBe("cms/modules:publicBlockAvailability")
  expect(reads.cacheEntries).toContainEqual({ key: ["cms-block-module-availability"], tags: ["pages"] })
})

it.each([false, true])("gives the blocks the time zone of the site (preview: %s)", async (isPreview) => {
  const options = { blocks: [], renderLocale: "en", defaultLocale: "en", isPreview, languageVersion: 1, publicPath: "/en" }
  expect((await buildBlockRenderContext({ ...options, timeZone: "America/Montreal" })).timeZone).toBe("America/Montreal")
  expect((await buildBlockRenderContext({ ...options, timeZone: null })).timeZone).toBeNull()
})

it("private draft preview carries the non-submitting signal and fresh module visibility", async () => {
  reads.publicQuery.mockResolvedValue({ form: false })
  const result = await buildBlockRenderContext({ blocks: [formBlock], renderLocale: "en", defaultLocale: "en", isPreview: true, languageVersion: 1 })
  expect(result.isPreview).toBe(true)
  expect(result.moduleAvailability).toEqual({ form: false })
  expect(getFunctionName(reads.publicQuery.mock.calls[0]![0])).toBe("cms/modules:publicBlockAvailability")
  expect(reads.cacheEntries).toEqual([])
})

/** Answers like the relation-card batch reads, refusing more than 50 ids. */
async function cappedCardRead(_reference: unknown, args: { ids: string[] }) {
  if (args.ids.length > 50) throw new Error("TOO_MANY_IDS")
  return Object.fromEntries(args.ids.map((id) => [id, { title: `Card ${id}` }]))
}

describe("buildBlockRenderContext relation cards (VISITOR-LIMITS)", () => {
  it.each([
    [false, "cms/pages:getPublicRelationCardsByIds"],
    [true, "cms/pages:getRelationCardsByIds"],
  ])(
    "reads 120 relation ids in three groups and keeps every card (preview %s)",
    async (isPreview, functionName) => {
      relations.ids = Array.from({ length: 120 }, (_, i) => `page_${i}`)
      reads.publicQuery.mockImplementation(cappedCardRead)
      reads.previewQuery.mockImplementation(cappedCardRead)
      const ctx = await buildBlockRenderContext({
        blocks: [],
        renderLocale: "fr",
        defaultLocale: "en",
        languageVersion: 4,
        publicPath: "/fr/contact",
        isPreview,
      })
      const query = isPreview ? reads.previewQuery : reads.publicQuery
      expect(
        query.mock.calls.map(([reference, args]) => [
          getFunctionName(reference),
          args.ids.length,
          args.locale,
        ])
      ).toEqual([
        [functionName, 50, "fr"],
        [functionName, 50, "fr"],
        [functionName, 20, "fr"],
      ])
      const cards = ctx.relationCards ?? {}
      expect(Object.keys(cards)).toHaveLength(120)
      expect(cards.page_0).toEqual({ title: "Card page_0" })
      expect(cards.page_119).toEqual({ title: "Card page_119" })
      if (!isPreview) {
        // One cache entry for the whole page's cards.
        expect(reads.cacheEntries).toHaveLength(1)
        expect(reads.cacheEntries[0].key[0]).toBe("cms-relation-cards")
      }
    }
  )
})

describe("buildBlockRenderContext link paths (VISITOR-LIMITS)", () => {
  const blocks = Array.from({ length: 60 }, (_, i) => linkedBlock(i))
  const options = {
    blocks,
    renderLocale: "en",
    defaultLocale: "en",
    languageVersion: 3,
    publicPath: "/contact",
  }

  it.each([false, true])(
    "reads 60 link ids in two groups and merges them (preview %s)",
    async (isPreview) => {
      const ctx = await buildBlockRenderContext({ ...options, isPreview })
      const query = isPreview ? reads.previewQuery : reads.publicQuery
      const groups = query.mock.calls.map(([reference, args]) => [
        getFunctionName(reference),
        args.ids.length,
        args.locale,
        args.languageVersion,
      ])
      expect(groups).toEqual([
        ["cms/pages:getLocalizedPathsByIds", 50, "en", 3],
        ["cms/pages:getLocalizedPathsByIds", 10, "en", 3],
      ])
      expect(Object.keys(ctx.pagePaths)).toHaveLength(60)
      expect(ctx.pagePaths.page_0).toBe("/path/page_0")
      expect(ctx.pagePaths.page_59).toBe("/path/page_59")
      if (isPreview) {
        expect(reads.publicQuery).not.toHaveBeenCalled()
        expect(reads.cacheEntries).toEqual([])
      } else {
        // One cache entry for the whole page, keyed by every id.
        expect(reads.cacheEntries).toHaveLength(1)
        expect(reads.cacheEntries[0].key.slice(0, 3)).toEqual([
          "cms-link-paths",
          "en",
          "3",
        ])
        expect(reads.cacheEntries[0].key).toHaveLength(63)
        expect(reads.cacheEntries[0].tags).toEqual(["pages"])
      }
    }
  )
})

it.each([false, true])("sets public-only link resolution exactly outside preview (%s)", async (isPreview) => {
  const ctx = await buildBlockRenderContext({ blocks: [], renderLocale: "fr", defaultLocale: "en", isPreview, languageVersion: 1, publicPath: "/fr/contact" })
  expect(ctx.publicLinksOnly).toBe(!isPreview)
})

describe("public render address contract", () => {
  const options = { blocks: [], renderLocale: "fr", defaultLocale: "en", languageVersion: 1 }

  it("carries the route's public address, including in Draft Mode", async () => {
    for (const isPreview of [false, true]) {
      const ctx = await buildBlockRenderContext({ ...options, isPreview, publicPath: "/fr/a-propos" })
      expect(ctx.publicPath).toBe("/fr/a-propos")
    }
  })

  it("rejects a public context without publicPath before reading anything", async () => {
    // @ts-expect-error A non-preview caller must supply publicPath.
    await expect(buildBlockRenderContext({ ...options, blocks: [linkedBlock(0)], isPreview: false })).rejects.toThrow("publicPath")
    expect(reads.publicQuery).not.toHaveBeenCalled()
    expect(reads.previewQuery).not.toHaveBeenCalled()
    expect(reads.cacheEntries).toEqual([])
  })

  it("rejects an empty publicPath", async () => {
    await expect(buildBlockRenderContext({ ...options, isPreview: false, publicPath: "" })).rejects.toThrow("publicPath")
    expect(reads.publicQuery).not.toHaveBeenCalled()
    expect(reads.cacheEntries).toEqual([])
  })

  it("allows previews to omit the public address", async () => {
    expect(await buildBlockRenderContext({ ...options, isPreview: true })).not.toHaveProperty("publicPath")
  })
})
