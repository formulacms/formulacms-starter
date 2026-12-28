import { blockPaths } from "@/lib/site/paths"
import { getCachedSiteConfig } from "@/lib/i18n/site-config"
import { readSimulatorTypography, readSiteColours } from "./read-typography"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { createSampleBlock } from "@/lib/blocks/sample"
import type { BlockType } from "@/lib/blocks/builder"
import { flattenBlockContent } from "@/lib/blocks/flatten-content"
import { getBlockReference } from "@/lib/blocks/authoring/reference"
import {
  comparisonSnapshotFile,
  comparisonSnapshotUrl,
  type ThumbnailSlot,
  type ThumbnailVariant,
} from "@/lib/blocks/thumbnails"
import { isComparisonSnapshotStale } from "./snapshot-freshness"
import { siteLookFiles } from "@/lib/site/generated-outputs"
import { readSpacingScreenSizes } from "@/lib/blocks/visual-tweak/spacing-theme"
import { spacingPreviewWidths } from "@/lib/blocks/visual-tweak/responsive-spacing"
import type { DuplicateResult } from "@/lib/blocks/authoring/duplicate"
import { BlockWorkbench } from "./block-workbench"

/** The admin Block Editor and simulator use one sample/selection/write surface. */
export async function BlockWorkbenchPanel({
  type,
  label,
  duplicateAction,
}: {
  duplicateAction?: (type: string, revision: string, name: string) => Promise<DuplicateResult>
  type: BlockType
  label: string
}) {
  const [sourceImages, snapshots, typographyTokens, siteColours, screenSizes] = await Promise.all([
    getSourceReferences(type),
    getCapturedSnapshots(type),
    readSimulatorTypography(),
    readSiteColours(),
    readSpacingScreenSizes(process.cwd()),
  ])
  const revision = duplicateAction
    ? await (await import("@/lib/blocks/authoring/duplicate")).duplicateRevision(type)
    : null
  const site = await getCachedSiteConfig()
  return (
    <BlockWorkbench
      key={type}
      duplicate={duplicateAction && revision ? {
        type, revision, action: duplicateAction.bind(null, type, revision),
      } : undefined}
      type={type}
      label={label}
      enabledLocales={site.enabledLocales}
      defaultLocale={site.defaultLocale}
      initialSourceUrls={sourceImages}
      typographyTokens={typographyTokens}
      siteColours={siteColours}
      previewWidths={spacingPreviewWidths(screenSizes)}
      initialSnapshot={snapshots}
      outline={flattenBlockContent(createSampleBlock(type))}
    />
  )
}

async function getSourceReferences(type: string): Promise<{
  desktop: string | null
  mobile: string | null
}> {
  const [desktop, mobile] = await Promise.all([
    getBlockReference(type, "desktop"),
    getBlockReference(type, "mobile"),
  ])
  return {
    desktop: desktop?.url ?? null,
    mobile: mobile?.url ?? null,
  }
}

async function getCapturedSnapshots(type: string): Promise<{
  current: { desktop: string | null; mobile: string | null }
  before: { desktop: string | null; mobile: string | null }
  stale: { desktop: boolean; mobile: boolean }
}> {
  const desktopFile = comparisonSnapshotFile(type, "desktop", "current")
  const mobileFile = comparisonSnapshotFile(type, "mobile", "current")
  const sourceFiles = [
    join(/* turbopackIgnore: true */ process.cwd(), blockPaths(type).renderer),
    join(process.cwd(), "app", "globals.css"),
    ...siteLookFiles(process.cwd()),
  ]
  const [
    currentDesktop,
    currentMobile,
    beforeDesktop,
    beforeMobile,
    staleDesktop,
    staleMobile,
  ] = await Promise.all([
    snapshotUrl(type, "desktop", "current"),
    snapshotUrl(type, "mobile", "current"),
    snapshotUrl(type, "desktop", "before"),
    snapshotUrl(type, "mobile", "before"),
    isComparisonSnapshotStale(sourceFiles, desktopFile),
    isComparisonSnapshotStale(sourceFiles, mobileFile),
  ])
  return {
    current: { desktop: currentDesktop, mobile: currentMobile },
    before: { desktop: beforeDesktop, mobile: beforeMobile },
    stale: { desktop: staleDesktop, mobile: staleMobile },
  }
}

async function snapshotUrl(
  type: string,
  variant: ThumbnailVariant,
  slot: ThumbnailSlot
): Promise<string | null> {
  const snapshotFile = comparisonSnapshotFile(type, variant, slot)
  return (await fileExists(snapshotFile))
    ? comparisonSnapshotUrl(type, variant, slot)
    : null
}

async function fileExists(absolutePath: string): Promise<boolean> {
  try {
    const info = await stat(absolutePath)
    return info.isFile()
  } catch {
    return false
  }
}
