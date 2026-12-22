import { isOutlineFieldVisible } from "@/lib/blocks/page-outline"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import type { HeroBlock } from "@/convex/lib/blocks/hero"
import { heroDef } from "@/convex/lib/blocks/hero"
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

export function Hero({
  block,
  ctx,
}: {
  block: HeroBlock
  ctx: BlockRenderContext
}) {
  const { primary } = block
  const fields = bindBlockFields(heroDef, block)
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
      className="@container bg-background"
    >
      <div className="relative mx-auto max-w-content overflow-hidden rounded-2xl border bg-surface @min-[60.0625rem]:flex @min-[60.0625rem]:min-h-180 @min-[60.0625rem]:items-center">
        <div className="w-full px-4 py-16 @min-[44.0625rem]:px-8 @min-[60.0625rem]:py-24">
          <header className="flex flex-col items-start @min-[44.0625rem]:max-w-3xl @min-[60.0625rem]:w-1/2 @min-[60.0625rem]:pr-8">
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
                <p className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-brand/25 bg-brand/5 py-1 pr-2 pl-1 text-caption font-medium text-brand">
                  {announcement}
                </p>
              ))}

            {hasTitle && (
              <PageHeading
                id={headingId}
                className="mt-6 w-full max-w-sm min-w-0 font-public-heading text-display min-[25rem]:[font-size:min(var(--text-display),11.25cqi)] font-semibold tracking-tight [overflow-wrap:anywhere] text-on-surface first:mt-0"
                ctx={ctx}
              />
            )}

            <RichText
              fields={fields}
              fieldPath="primary.description"
              as="p"
              className="mt-6 max-w-xl text-lead text-on-surface-muted first:mt-0"
              ctx={ctx}
            />

            <Buttons
              fields={fields}
              fieldPath="items"
              ctx={ctx}
              className="mt-12 [&>a]:h-12 [&>a]:px-5 [&>a]:text-base [&>span]:h-12 [&>span]:px-5 [&>span]:text-base"
            />
          </header>
        </div>

        <figure className="relative mt-16 h-70 w-full @min-[44.0625rem]:h-96 @min-[60.0625rem]:absolute @min-[60.0625rem]:inset-y-0 @min-[60.0625rem]:end-0 @min-[60.0625rem]:mt-0 @min-[60.0625rem]:h-full @min-[60.0625rem]:w-1/2">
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
        </figure>
      </div>
    </section>
  )
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
