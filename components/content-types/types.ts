import type { Doc } from "@/convex/_generated/dataModel"
import type { PublicPage } from "@/convex/lib/contentTypes/publicProjection"
import type { Block } from "@/convex/lib/blocks"
import type {
  RenderableBlockBodyContent,
  RenderableBlockBodyPage,
} from "@/convex/lib/pages/blockBodyContent"
import type { BlockRenderContext } from "@/lib/blocks/links"

/**
 * Common props passed to a block-body content-type renderer. The wiring
 * point (`app/(public)/[locale]/[[...path]]/page.tsx`) has already
 * resolved `content`, `blocks` (with fresh image URLs) and `ctx` (relation +
 * link cards).
 */
export type BlockBodyRendererProps = {
  page: RenderableBlockBodyPage
  content: RenderableBlockBodyContent
  blocks: Block[]
  ctx: BlockRenderContext
  locale: string
  renderLocale: string
  defaultLocale: string
  isHomePage?: boolean
}

/**
 * Props for a pure-form renderer — a type whose descriptor sets
 * `blockBody: false`, so there is no block canvas and no pre-resolved
 * `content`. The images in the fields of `page` have fresh addresses, and
 * `ctx` holds the addresses of the pages that its links go to.
 *
 * `page` is the whole `Doc<"pages">` union rather than one arm, and the
 * renderer narrows it with `if (page.pageType !== "<type>") return null` the
 * way every block-body renderer already does. Pinning it to a single arm
 * (as this did while `testimonial` was the only pure-form type) makes the
 * registry's `pureForm` entry unassignable for the second one — the props are
 * checked contravariantly, so a component accepting a narrower `page` is not a
 * valid `Component`. That made the arm testimonial-only by construction.
 */
export type PureFormRendererProps = {
  page: Doc<"pages"> | PublicPage
  ctx: BlockRenderContext
  locale: string
  renderLocale: string
  defaultLocale: string
}

/**
 * Discriminated per-arm renderer entry. `kind` mirrors the descriptor's
 * `capabilities.blockBody` — the catch-all route consumes `blockBody`
 * only (non-routable types 404 upstream via `isRoutableContentType`), but
 * the `pureForm` arm lives in the registry so future non-catch-all
 * consumers (relation-card renderers) can call it uniformly.
 */
export type ContentTypeRenderer =
  | {
      kind: "blockBody"
      Component: (props: BlockBodyRendererProps) => React.ReactElement | null
    }
  | {
      kind: "pureForm"
      Component: (props: PureFormRendererProps) => React.ReactElement | null
    }
