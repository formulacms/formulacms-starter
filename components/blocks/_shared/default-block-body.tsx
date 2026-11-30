import {
  resolvePageOutline,
  pageHeadingModeFor,
} from "@/lib/blocks/page-outline"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { PageHeadingHost } from "./page-heading-host"
import { BlockList, blocksForOutline } from "@/components/blocks/block-list"
import type { BlockBodyRendererProps } from "@/components/content-types/types"

/** Shared block-body renderer used by the starter's page adapters. */
export function DefaultBlockBodyRenderer({
  content,
  blocks,
  ctx,
  isHomePage,
}: BlockBodyRendererProps) {
  return (
    <div>
      <DefaultBlockBodyContent
        content={content}
        blocks={blocks}
        ctx={ctx}
        isHomePage={isHomePage}
      />
    </div>
  )
}

export function DefaultBlockBodyContent({
  content,
  blocks,
  ctx,
  isHomePage,
}: Pick<BlockBodyRendererProps, "content" | "blocks" | "ctx" | "isHomePage">) {
  const outline = resolvePageOutline({
    blocks: blocksForOutline(blocks, ctx),
    pageHeading: "heading" in content ? content.heading : undefined,
    locale: ctx.locale,
    mode: pageHeadingModeFor("page"),
  })
  return (
    <>
      {outline.hostRendersHeading && (
        <PageHeadingHost ctx={ctx} pageHeading={outline.pageHeading} />
      )}
      {blocks.length === 0 ? (
        <p className="mx-auto mt-2 max-w-content px-gutter pb-gutter text-muted-foreground">
          {
            getPublicMessages(ctx.presentationLocale ?? ctx.locale).chrome[
              isHomePage ? "homeNoBlocks" : "noContent"
            ]
          }
        </p>
      ) : (
        <BlockList blocks={blocks} ctx={ctx} outline={outline} />
      )}
    </>
  )
}
