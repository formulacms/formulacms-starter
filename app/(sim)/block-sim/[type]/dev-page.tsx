import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { blockPaths } from "@/lib/site/paths"
import { readOriginalClassSource } from "@/lib/blocks/visual-tweak/class-operation-files"
import { readSpacingScreenSizes } from "@/lib/blocks/visual-tweak/spacing-theme"
import { PublicSurface } from "@/lib/site/parts.generated"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { notFound, redirect } from "next/navigation"
import { BlockList } from "@/components/blocks/block-list"
import {
  createSampleRelationCards,
  createSampleBlock,
} from "@/lib/blocks/sample"
import {
  ARCHIVED_BLOCK_TYPES,
  INSTALLED_BLOCK_TYPES,
  blockDefs,
  type Block,
} from "@/convex/lib/blocks"
import { createCoverageFixtures } from "@/lib/blocks/authoring/coverage-fixtures"
import { emptyLookBlock, isEmptyLook } from "@/lib/blocks/empty-looks"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import type { BlockType } from "@/lib/blocks/builder"
import { getBlockCatalogItem } from "@/lib/blocks/catalog"
import { guardParts } from "../guard-parts"
import { SiteFonts } from "../site-fonts"
import { SiteLook } from "../site-look"
import { PICK_ONLY_SCRIPT } from "./block-preview-frame"
import { SimSampleFrame } from "./sim-sample-frame"
import { BlockWorkbenchPanel } from "./block-workbench-panel"
import type { BlockSimPageProps } from "./page"
import { tweakTargetsForSource, type TweakTargetMetadata } from "./tweak-target"

/** Makes the body a public surface, before the first paint: the layout is also the
 * one of the editor. So the background of the site stands behind the scrollbar too. */
const sitePage = <script dangerouslySetInnerHTML={{ __html: 'document.body.dataset.publicUi=""' }} />

export async function BlockSimDevPage({
  params,
  searchParams,
}: BlockSimPageProps) {
  const { type } = await params
  if (!(INSTALLED_BLOCK_TYPES as string[]).includes(type)) notFound()

  const {
    bare,
    canvas,
    coverage,
    look,
    locale: requestedLocale,
  } = await searchParams
  const fixture =
    coverage === undefined
      ? undefined
      : createCoverageFixtures(type, blockDefs[type as BlockType]).find(
          (entry) => entry.id === coverage
        )
  if (coverage !== undefined && !fixture) notFound()
  if (look !== undefined && !isEmptyLook(look)) notFound()
  const locale = requestedLocale === "fr" ? "fr" : "en"
  const block = fixture
    ? (fixture.block as Block)
    : look !== undefined
      ? emptyLookBlock(type, look)
      : createSampleBlock(type as BlockType, { locale })
  const ctx = {
    locale,
    defaultLocale: "en",
    // The editor also opens without a backend; dates then show in UTC.
    timeZone: await fetchQuery(api.cms.settings.getSiteConfig, {}).then((site) => site.timezone, () => null),
    pagePaths: {},
    relationCards: createSampleRelationCards([block]),
  }

  const outline = resolvePageOutline({
    blocks: [block],
    locale: ctx.locale,
    mode: "section",
  })
  if (bare === "thumb") {
    const presentationCatalog = await readBlockPresentationCatalog()
    return (
      <SiteFonts>
        <PublicSurface
          data-public-simulator=""
          className="flex min-h-screen flex-col items-center justify-center bg-background"
        >
          <SiteLook />
          {sitePage}
          <div className="mx-auto w-full max-w-[960px]">
            <BlockList
              blocks={[block]}
              ctx={{ ...ctx, presentationCatalog, previewKitBlock: guardParts }}
              outline={outline}
            />
          </div>
        </PublicSurface>
      </SiteFonts>
    )
  }
  if (bare) {
    const [tweakTargets, screenSizes] = await Promise.all([
      getTweakTargets(type),
      readSpacingScreenSizes(process.cwd()),
    ])
    // Live preview target for the responsive iframe (?bare=1). Wrapper is not
    // min-h-screen: the block's intrinsic height drives the parent iframe size.
    return (
      <div className={canvas === "1" ? "bg-gray-600" : "bg-background"}>
        <SiteLook />
        {canvas !== "1" && sitePage}
        {canvas === "1" && (
          <style data-block-editor-canvas="">{`
            html { scrollbar-gutter: auto; }
            @layer base {
              html, body { background-color: var(--color-gray-600); }
              /* Below renderer utilities and inline styles: an explicit block
                 background keeps its public appearance. */
              :where([data-block-preview-root] > div > *) {
                background-color: var(--background);
              }
            }
          `}</style>
        )}
        {/* Belt to the target layer's suspenders: block link/button navigation
            (and the opening or closing of a `details` part)
            at capture phase from the moment the document parses — BEFORE React
            hydrates and attaches the picker's own click handler. Without this,
            a click landing in the post-reload/pre-hydration window would follow
            an href and navigate the preview away (P0 click-through). Only
            `preventDefault` (never `stopPropagation`), so the target layer's own
            capture listener still runs to drive selection. Dev-only route. */}
        <script dangerouslySetInnerHTML={{ __html: PICK_ONLY_SCRIPT }} />
        {/* Anchor for the target layer's whole-block (`""`) path. `BlockList`
            wraps each block in a class-less keyed <div>, so this host's first
            element child is that wrapper and *its* child is the renderer's own
            root element (hero-agency's `<section>`) — the element
            `resolveClassNameSpan(source, "")` patches. Without a marker the
            layer could only derive the root as the leaves' lowest common
            ancestor, which lands on the inner content div and leaves the
            renderer root unselectable. */}
        <SimSampleFrame
          seed={block}
          context={ctx}
          outline={outline}
          targets={tweakTargets}
          screenSizes={screenSizes}
        />
      </div>
    )
  }

  // Only the bare previews of an archived block stay: its editor is gone.
  if (ARCHIVED_BLOCK_TYPES.includes(type)) redirect("/admin/blocks?tab=archived")
  const catalogItem = getBlockCatalogItem(type)
  const label = catalogItem?.label ?? type
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="min-w-0">
        <h1 className="sr-only">{label} Block Editor</h1>
        <BlockWorkbenchPanel type={type as BlockType} label={label} />
      </div>
    </main>
  )
}

async function getTweakTargets(type: string): Promise<TweakTargetMetadata[]> {
  const file = blockPaths(type).renderer
  const source = await readFile(join(/* turbopackIgnore: true */ process.cwd(), file), "utf8")
  return tweakTargetsForSource(source, file, await readOriginalClassSource(process.cwd(), type, source))
}
