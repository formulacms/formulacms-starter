import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { blockProfile } from "@/test-utils/block-profile"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import type { HeroBlock } from "@/convex/lib/blocks/hero"
import {
  readBlockPresentationCatalog,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentations"
import {
  createSampleRelationCards,
  createSampleBlock,
} from "@/lib/blocks/sample"
import { Hero } from "@/components/blocks/hero"
import { BlockSimDevPage } from "@/app/(sim)/block-sim/[type]/dev-page"

const site = vi.hoisted(() => ({ defaults: {} }))
vi.mock("@/components/blocks/presentations/site-defaults", () => ({
  SITE_PRESENTATION_DEFAULTS: site.defaults,
}))
vi.mock("@/lib/blocks/sample", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blocks/sample")>()
  return {
    ...actual,
    createSampleBlock: (
      type: Parameters<typeof actual.createSampleBlock>[0]
    ) => ({
      ...actual.createSampleBlock(type),
      id: "thumbnail-test-block",
    }),
  }
})
vi.mock("@/convex/lib/blocks/presentations", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/convex/lib/blocks/presentations")>()
  return {
    ...actual,
    readBlockPresentationCatalog: vi.fn(actual.readBlockPresentationCatalog),
  }
})
// The workbench owns a separate caller registry. Keep that dispatch observable
// without importing its build-time tweak-loc instrumentation into this test.
const simRendered = vi.hoisted(() => ({ blocks: [] as unknown[] }))
vi.mock("@/components/blocks/block-sim-registry", () => ({
  BLOCK_SIM_COMPONENTS: {
    "hero": (block: unknown) => {
      simRendered.blocks.push(block)
      return <section data-workbench-legacy="" />
    },
  },
}))
vi.mock("@/app/(sim)/block-sim/[type]/sim-size-reporter", () => ({ SimSizeReporter: () => null }))
vi.mock("@/lib/blocks/visual-tweak/spacing-theme", () => ({ readSpacingScreenSizes: async () => ({ sm: 40, md: 48, lg: 64 }) }))
vi.mock("@/app/(sim)/block-sim/[type]/block-target-layer", () => ({ BlockTargetLayer: () => null }))
vi.mock("@/app/(sim)/block-sim/[type]/block-workbench-panel", () => ({ BlockWorkbenchPanel: () => null }))

let catalog: BlockPresentationCatalog
beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
})
beforeEach(() => {
  vi.mocked(readBlockPresentationCatalog).mockClear()
  for (const key of Object.keys(site.defaults))
    Reflect.deleteProperty(site.defaults, key)
})

function configure(id = "default", stale = false) {
  Object.assign(site.defaults, {
    "hero": {
      id,
      typeContractSha256: stale
        ? "sha256:stale-contract"
        : catalog.contractDigests["hero"],
      presentationContractSha256: catalog.entries.find(
        (entry) => entry.type === "hero" && entry.id === "default"
      )!.contractSha256,
    },
  })
}

async function renderRoute(bare: string) {
  return renderToStaticMarkup(
    await BlockSimDevPage({
      params: Promise.resolve({ type: "hero" }),
      searchParams: Promise.resolve({ bare }),
    })
  )
}

function renderedSection(markup: string) {
  return new DOMParser()
    .parseFromString(markup, "text/html")
    .querySelector("section")?.outerHTML
}

function expectedSection() {
  const block = createSampleBlock("hero") as HeroBlock
  const ctx = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
    relationCards: createSampleRelationCards([block]),
    presentationCatalog: catalog,
    outline: resolvePageOutline({ blocks: [block], locale: "en", mode: "section" }).fieldsByBlockId[block.id],
  }
  return renderedSection(
    renderToStaticMarkup(
      <Hero block={block} ctx={ctx} />
    )
  )
}

describe("new: simulator thumbnail presentation resolution", () => {
  test("configured Default renders the owned Default presentation", blockProfile(["hero"]), async () => {
    configure()
    const section = renderedSection(await renderRoute("thumb"))
    expect(section).toBe(expectedSection())
    expect(readBlockPresentationCatalog).toHaveBeenCalledOnce()
  })

  test("empty configuration preserves the exact legacy sample render", blockProfile(["hero"]), async () => {
    expect(renderedSection(await renderRoute("thumb"))).toBe(expectedSection())
  })

  test("unavailable configured presentation falls back to legacy", blockProfile(["hero"]), async () => {
    configure("missing-design")
    expect(renderedSection(await renderRoute("thumb"))).toBe(expectedSection())
  })

  test("stale configured contract falls back to legacy", blockProfile(["hero"]), async () => {
    configure("default", true)
    expect(renderedSection(await renderRoute("thumb"))).toBe(expectedSection())
  })

  test("an unavailable Type is omitted from the public thumbnail", blockProfile(["hero"]), async () => {
    configure()
    vi.mocked(readBlockPresentationCatalog).mockResolvedValueOnce({
      ...catalog,
      installedTypes: catalog.installedTypes.filter(
        (type) => type !== "hero"
      ),
    })
    expect(renderedSection(await renderRoute("thumb"))).toBeUndefined()
  })

  test("ordinary bare workbench keeps its own legacy dispatch", blockProfile(["hero"]), async () => {
    configure()
    const section = renderedSection(await renderRoute("1"))
    expect(section).toBe('<section data-workbench-legacy=""></section>')
    expect(readBlockPresentationCatalog).not.toHaveBeenCalled()
  })
})

describe("empty looks on the block preview page", () => {
  async function renderLook(look: string) {
    simRendered.blocks.length = 0
    renderToStaticMarkup(
      await BlockSimDevPage({
        params: Promise.resolve({ type: "hero" }),
        searchParams: Promise.resolve({ bare: "1", look }),
      })
    )
    return (simRendered.blocks.at(-1) as HeroBlock).primary
  }
  test("Optional parts empty seeds the block without its optional parts", blockProfile(["hero"]), async () => {
    const primary = await renderLook("sparse")
    expect(primary.eyebrow).toBeUndefined()
    expect(primary.description).toBe(createSampleBlock("hero").primary.description)
  })
  test("As the assistant writes it keeps the written text", blockProfile(["hero"]), async () => {
    expect((await renderLook("assistant")).eyebrow).toBe(
      (createSampleBlock("hero") as HeroBlock).primary.eyebrow
    )
  })
  test("an unknown look is not found", async () => {
    await expect(renderLook("bogus")).rejects.toThrow()
  })
})
