import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import type { HeroWithImageBlock } from "@/convex/lib/blocks/heroWithImage"
import { heroWithImageDef } from "@/convex/lib/blocks/heroWithImage"
import type { BlockRenderContext } from "@/lib/blocks/links"
import {
  PageHeading,
  bindBlockFields,
  Buttons,
  KitImage,
  RichText,
  Text,
} from "@/components/block-kit"
import { blockLinkAttrs } from "./render-helpers"

export function HeroWithImage({
  block,
  ctx,
}: {
  block: HeroWithImageBlock
  ctx: BlockRenderContext
}) {
  const { primary } = block
  const fields = bindBlockFields(heroWithImageDef, block)
  const hasTitle = isOutlineFieldVisible(ctx.outline?.pageHeading)
  const headingId = `${block.id}-heading`
  const eyebrowLink = blockLinkAttrs(primary.eyebrowLink, ctx)
  const hasEyebrow = !fields.isEmpty("primary.eyebrow")
  const announcement = hasEyebrow ? (
    <>
      <span className="max-w-full min-w-0 rounded-xl border border-brand/25 bg-surface px-2.5 py-0.5 [overflow-wrap:anywhere]">
        <Text fields={fields} fieldPath="primary.eyebrow" as="span" ctx={ctx} />
      </span>
      {eyebrowLink && !fields.isEmpty("primary.eyebrowLinkLabel") && (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <Text
            fields={fields}
            fieldPath="primary.eyebrowLinkLabel"
            as="span"
            ctx={ctx}
          />
        </span>
      )}
      {eyebrowLink && <ArrowRight aria-hidden className="size-4" />}
    </>
  ) : null

  const content = (
    <section
      aria-label={ctx.regionLabel}
      aria-labelledby={hasTitle && !ctx.regionLabel ? headingId : undefined}
      className="bg-background p-2"
    >
      <div className="relative overflow-hidden rounded-2xl border bg-surface lg:flex lg:min-h-180 lg:items-center">
        <div className="w-full px-4 py-16 md:px-8 lg:py-24">
          <div className="flex flex-col items-start md:max-w-3xl lg:w-1/2 lg:pr-8">
            {announcement &&
              (eyebrowLink ? (
                <Link
                  href={eyebrowLink.href}
                  download={eyebrowLink.download}
                  target={eyebrowLink.target}
                  rel={eyebrowLink.rel}
                  className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-brand/25 bg-brand/5 py-1 pr-2 pl-1 text-caption font-medium text-brand transition-colors hover:bg-brand/10 focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  {announcement}
                </Link>
              ) : (
                <div className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-brand/25 bg-brand/5 py-1 pr-2 pl-1 text-caption font-medium text-brand">
                  {announcement}
                </div>
              ))}

            {hasTitle && (
              <PageHeading
                id={headingId}
                className="mt-6 w-full max-w-sm min-w-0 font-public-heading text-display font-semibold tracking-tight [overflow-wrap:anywhere] text-on-surface"
                ctx={ctx}
              />
            )}

            {!fields.isEmpty("primary.description") && (
              <RichText
                fields={fields}
                fieldPath="primary.description"
                className="mt-6 max-w-xl text-lead text-on-surface-muted [&>.prose]:[font-size:inherit] [&>.prose]:[line-height:inherit] [&>.prose]:[color:inherit]"
                ctx={ctx}
              />
            )}

            <Buttons
              fields={fields}
              fieldPath="items"
              ctx={ctx}
              className="mt-12 [&>a]:h-12 [&>a]:px-5 [&>a]:text-base [&>span]:h-12 [&>span]:px-5 [&>span]:text-base"
            />
          </div>
        </div>

        <div className="relative mt-16 h-70 w-full md:h-96 lg:absolute lg:inset-y-0 lg:end-0 lg:mt-0 lg:h-full lg:w-1/2">
          <KitImage
            fields={fields}
            fieldPath="primary.image"
            altFallback=""
            className="size-full object-cover"
            frame="cover"
            priority
            sizes="(min-width: 1024px) 50vw, 100vw"
            ctx={ctx}
          />
        </div>
      </div>
    </section>
  )
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
