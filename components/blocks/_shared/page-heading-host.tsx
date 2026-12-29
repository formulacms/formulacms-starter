import { PageHeading } from "@/components/block-kit"
import type { BlockRenderContext } from "@/lib/blocks/links"

/** Public wrapper classes for the standalone page Heading (design tokens). */
export const PAGE_HEADING_HOST_CLASS = "mx-auto max-w-content px-6 pt-6"

type PageHeadingProps = {
  ctx: BlockRenderContext
  pageHeading: string | undefined
}

/** The page Heading alone, for a renderer that has its own frame. */
export function PageHeadingText({ ctx, pageHeading }: PageHeadingProps) {
  return (
    <PageHeading
      ctx={ctx}
      outline={{ base: 1, pageHeading }}
      className="font-public-heading text-3xl font-semibold"
    />
  )
}

/**
 * The standalone page Heading host used by the public page and the admin
 * preview, so a token reskin changes both at once.
 */
export function PageHeadingHost(props: PageHeadingProps) {
  return (
    <div className={PAGE_HEADING_HOST_CLASS}>
      <PageHeadingText {...props} />
    </div>
  )
}
