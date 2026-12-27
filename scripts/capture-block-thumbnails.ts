/**
 * Capture the catalog thumbnail and full-page comparison snapshots for every
 * installed block type by driving the block simulator with Playwright.
 *
 * Run with the dev server already up:
 *   pnpm dev                      # in one terminal
 *   pnpm thumbnails               # in another
 *
 * Prereqs: `pnpm add -D playwright` and `pnpm exec playwright install chromium`.
 */

import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type BrowserContext } from "playwright"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { assertSiteBlockWritable, isSiteBlockWritable } from "@/lib/site/paths"
import { comparisonSnapshotFilename } from "@/lib/blocks/thumbnails"
import {
  writeBlockFileAtomically,
  withBlockWrite,
} from "../lib/blocks/authoring/write-lock"
import { loadBlockSimBaseUrl } from "./lib/block-sim-base"

// Catalog thumbnails are deliberate 16:9 crops. Comparison snapshots must
// match the simulator's own viewport widths or they capture a different
// responsive breakpoint from the live render they are compared against.
const THUMBNAIL_VIEWPORTS = {
  desktop: { width: 1280, height: 720 },
  mobile: { width: 390, height: 844 },
} as const
const COMPARISON_VIEWPORTS = {
  desktop: { width: 1280, height: 900 },
  mobile: { width: 390, height: 844 },
} as const
type ViewportName = keyof typeof THUMBNAIL_VIEWPORTS
const HIDE_DEV_OVERLAY =
  "#next-logo,[data-nextjs-dev-tools-button],nextjs-portal{display:none!important}"

function thumbnailFilename(type: string, viewport: ViewportName): string {
  return viewport === "desktop" ? `${type}.png` : `${type}.${viewport}.png`
}

async function captureForViewport(
  context: BrowserContext,
  baseUrl: string,
  type: string,
  { fullPage }: { fullPage: boolean }
): Promise<Buffer> {
  const page = await context.newPage()
  try {
    await page.goto(
      `${baseUrl}/block-sim/${type}?bare=${fullPage ? "1" : "thumb"}`,
      {
        waitUntil: "networkidle",
      }
    )
    // A lazy picture without a box, such as one that phones do not show, never loads.
    await page
      .waitForFunction(
        () =>
          Array.from(document.images).every(
            (img) =>
              (img.complete && img.naturalWidth > 0) ||
              (img.loading === "lazy" && !img.getClientRects().length)
          ),
        undefined,
        { timeout: 30_000 }
      )
      .catch(() => undefined)
    await page.addStyleTag({ content: HIDE_DEV_OVERLAY })
    return await page.screenshot({ type: "png", fullPage })
  } finally {
    await page.close()
  }
}

export async function captureMany(
  types: readonly string[],
  {
    viewports = ["desktop"] as readonly ViewportName[],
  }: {
    viewports?: readonly ViewportName[]
  } = {}
): Promise<void> {
  const root = process.cwd()
  for (const type of types) assertSiteBlockWritable(type, root)
  return withBlockWrite(
    root,
    { block: types.join(","), source: "thumbnails" },
    async () => {
      const baseUrl = loadBlockSimBaseUrl(root)
      const outDir = join(root, "public", "block-sim")
      await mkdir(outDir, { recursive: true })
      const browser = await chromium.launch()
      try {
        for (const viewport of viewports) {
          for (const artifact of ["thumbnail", "comparison"] as const) {
            const fullPage = artifact === "comparison"
            const context = await browser.newContext({
              viewport: fullPage
                ? COMPARISON_VIEWPORTS[viewport]
                : THUMBNAIL_VIEWPORTS[viewport],
              deviceScaleFactor: 2,
              colorScheme: "light",
            })
            try {
              for (const type of types) {
                const buf = await captureForViewport(context, baseUrl, type, {
                  fullPage,
                })
                const filename = fullPage
                  ? comparisonSnapshotFilename(type, viewport)
                  : thumbnailFilename(type, viewport)
                writeBlockFileAtomically(
                  root,
                  join("public", "block-sim", filename),
                  buf
                )
              }
            } finally {
              await context.close()
            }
          }
        }
      } finally {
        await browser.close()
      }
    }
  )
}

/** Capture-all skips blocks whose files belong to formulacms in a site child. */
export function capturableBlockTypes(
  types: readonly string[] = INSTALLED_BLOCK_TYPES,
  root = process.cwd()
): string[] {
  return types.filter((type) => isSiteBlockWritable(type, root))
}

async function main() {
  const types = capturableBlockTypes()
  console.log(`Capturing ${types.length} block thumbnails…`)
  await captureMany(types, { viewports: ["desktop", "mobile"] })
}

// Run main() only when executed as a script (pnpm thumbnails), not when the
// module is imported by a server action for on-demand single-block captures.
import { pathToFileURL } from "node:url"
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
