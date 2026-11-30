import { PageHeading } from "@/components/block-kit"
import type { BlockFieldOutline } from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"

/** Public wrapper classes for the standalone page Heading (design tokens). */
export const PAGE_HEADING_HOST_CLASS = "mx-auto max-w-content px-gutter pt-gutter"

/**
 * The standalone page Heading host used by the public page and the admin
 * preview, so a token reskin changes both at once.
 */
export function PageHeadingHost({
  ctx,
  pageHeading,
}: {
  ctx: BlockRenderContext
  pageHeading: BlockFieldOutline["pageHeading"]
}) {
  return (
    <div className={PAGE_HEADING_HOST_CLASS}>
      <PageHeading
        ctx={ctx}
        outline={{ base: 1, pageHeading }}
        className="text-3xl font-semibold"
      />
    </div>
  )
}
