import Link from "next/link"
import { getImageProps } from "next/image"
import { imagePresentation, type ImageFrame } from "@/lib/media/image-presentation"
import {
  AlertCircle,
  CheckCircle,
  HelpCircle,
  Home,
  Music,
  Unlock,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { buttonVariants } from "@/lib/site/parts.generated"
import type { ImageField, ButtonField, CMSLinkField } from "@/convex/lib/blocks"
import { isUploadedIconValue } from "@/convex/lib/blocks/primitives"
import type { BlockIconName } from "@/lib/blocks/icon-names"
import { isSystemIconName, type SystemIconName } from "@/convex/lib/blocks/iconNames"
import { SYSTEM_ICON_COMPONENTS } from "@/components/blocks/system-icon-map"
import {
  composeRel,
  linkToHref,
  type BlockRenderContext,
} from "@/lib/blocks/links"
export { RichTextContent } from "./rich-text-content"

/**
 * The 12 names today's custom blocks store in a `select` icon field
 * (`lib/blocks/icon-names.ts`; the scaffolder and both authoring prompts read
 * that list too). The type below makes `tsc` fail if one of them ever stops
 * being a system icon name, which the map covers.
 */
type EveryBlockIconIsASystemIcon<T extends SystemIconName> = T
export type BlockIconNamesCovered = EveryBlockIconIsASystemIcon<BlockIconName>

/**
 * Lucide names that menus have always stored but that are not system icon
 * names (they were renamed upstream). Kept so those stored values still draw.
 */
const MENU_ALIAS_ICONS = {
  Music,
  HelpCircle,
  AlertCircle,
  CheckCircle,
  Home,
  Unlock,
} satisfies Record<string, LucideIcon>

/**
 * C2 drawing primitive only; callers must supply the live ctx.storage.getUrl result.
 * DIRECT transport was pixel-proven on Oracle. No existing renderer switches yet.
 * A legacy/pending/no result or an unsafe value always leaves the original image.
 */
export { iconMaskStyle } from "@/lib/media/icon-mask"
import { textColourMask } from "@/lib/media/icon-mask"
import { pastedIconFile } from "@/convex/lib/blocks/pastedIcon"

/**
 * Render a system icon by stored name: first the 311 system names, then the 6
 * menu alias names. An empty or unknown value (a hand-edited name, a kebab-case
 * name, "constructor") renders nothing and never throws. Server-renderable:
 * the icons are static imports, there is no "use client". System icons use
 * `currentColor`, so they follow the surrounding text colour. A file with
 * `textColour` does too: its shape is a mask over that colour. A browser prints
 * no backgrounds, so paper gets the file as an image, and with forced colours
 * the shape has the text colour of the system.
 */
export function BlockIcon({
  name,
  className,
}: {
  name: unknown
  className?: string
}) {
  if (isUploadedIconValue(name) || pastedIconFile(name) !== undefined) {
    const { url } = name as { url?: unknown }
    const mask = textColourMask(name)
    if (mask) return (
      <span aria-hidden className={cn("block size-6", className)}>
        <span className="block size-full bg-current forced-color-adjust-none forced-colors:bg-[CanvasText] print:hidden" style={mask} />
        <img alt="" src={url as string} width={24} height={24} className="hidden size-full object-contain print:block" />
      </span>
    )
    return typeof url === "string" && url ? <img alt="" src={url} width={24} height={24} className={cn("object-contain", className)} /> : null
  }
  if (typeof name !== "string") return null
  const Icon = isSystemIconName(name)
    ? SYSTEM_ICON_COMPONENTS[name]
    : name && Object.hasOwn(MENU_ALIAS_ICONS, name)
      ? MENU_ALIAS_ICONS[name as keyof typeof MENU_ALIAS_ICONS]
      : undefined
  if (!Icon) return null
  return <Icon aria-hidden className={className} />
}

/** Map a block button variant to a shadcn Button variant. */
const VARIANT_MAP: Record<
  NonNullable<ButtonField["variant"]>,
  "default" | "secondary" | "outline" | "ghost" | "link"
> = {
  primary: "default",
  secondary: "secondary",
  outline: "outline",
  ghost: "ghost",
  link: "link",
}

/**
 * The reusable "bleed" preset for product-screenshot layouts (an image that
 * sits in a grid cell but renders wider than it, overflowing toward the edge).
 * Encapsulates the non-arbitrary parts so renderers stop re-inventing them with
 * raw values: `max-w-none` frees the image from the cell width, the ring uses
 * the `foreground` token (not a hardcoded `ring-white/10`) so it adapts to the
 * surface. Renderers should prefer the `bleed` preset plus standard width
 * utilities instead of reintroducing one-off responsive widths.
 */
const BLOCK_IMAGE_BLEED =
  "max-w-none rounded-xl shadow-xl ring-1 ring-foreground/10"

/** Render an imageField to a plain <img>, or nothing when absent/disabled. */
export function BlockImage({
  image,
  className,
  altFallback,
  decorative = false,
  fill = false,
  frame = "aspect",
  bleed = false,
  priority = false,
  sizes,
  fieldPath,
  ctx,
  placeholder = false,
  placeholderAttributes,
}: {
  image: ImageField | undefined
  /** Admin preview of an unreplaced placeholder image (kit only). */
  placeholder?: boolean
  placeholderAttributes?: { width: number | undefined; height: number | undefined }
  className?: string
  /** Meaningful fallback for content images when the stored alt is blank. */
  altFallback?: string
  /** Use empty alt for decorative/redundant images such as button icons. */
  decorative?: boolean
  fill?: boolean
  /** Cover a definite renderer-owned box without changing its dimensions. */
  frame?: ImageFrame
  /** Apply the wide product-screenshot bleed preset ({@link BLOCK_IMAGE_BLEED}). */
  bleed?: boolean
  priority?: boolean
  /** Responsive source-size hint forwarded to every Next Image branch. */
  sizes?: string
  /** Descriptor path supplied by the kit for exact authenticated preview selection. */
  fieldPath?: string
  /** Absent from public rendering; only the authenticated canvas stamps field identity. */
  ctx?: BlockRenderContext
}) {
  if (!image?.url) return null
  const alt = decorative ? "" : image.alt?.trim() || altFallback?.trim() || ""
  const presentation = imagePresentation(image, fill, frame)
  const imageLoading = priority ? "eager" : undefined
  const fetchPriority = priority ? "high" : undefined
  const optimized =
    presentation.intrinsic || presentation.optimizedFill
      ? getImageProps({
          src: image.url,
          alt,
          ...(presentation.optimizedFill
            ? { fill: true }
            : presentation.intrinsic!),
          sizes: presentation.optimizedFill ? (sizes ?? "100vw") : sizes,
          loading: imageLoading,
          fetchPriority,
        }).props
      : null
  // Next supplies inline fill/transparent-alt styles even without a style prop.
  // Keep its documented optimizer attributes; geometry belongs to our classes.
  const { style: omittedStyle, ...imageProps } = optimized ?? {
    src: image.url,
    alt,
    loading: imageLoading,
    fetchPriority,
    style: undefined,
  }
  void omittedStyle
  const imageElement = (
    // getImageProps retains Next optimization without an Image browser island.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...imageProps}
      {...(placeholder ? placeholderAttributes : undefined)}
      alt={alt}
      data-placeholder-image={placeholder ? "true" : undefined}
      className={cn(
        !optimized && !presentation.wrapped && "h-auto max-w-full",
        presentation.optimizedFill && "absolute inset-0 size-full",
        !presentation.wrapped && bleed && BLOCK_IMAGE_BLEED,
        !presentation.wrapped && className,
        !presentation.wrapped && frame === "cover" && "size-full object-cover",
        presentation.imageClass
      )}
    />
  )
  const imageHost = presentation.wrapped ? (
    <span
      className={cn(
        "relative inline-block overflow-hidden align-middle",
        (fill || frame === "cover") && "block",
        bleed && BLOCK_IMAGE_BLEED,
        className,
        presentation.wrapperClass
      )}
    >
      {presentation.cropWindowClass ? (
        <span className={presentation.cropWindowClass}>{imageElement}</span>
      ) : (
        imageElement
      )}
    </span>
  ) : (
    imageElement
  )
  const markedImageHost =
    fieldPath && ctx?.previewField
      ? ctx.previewField({ fieldPath, kind: "image", rendered: imageHost })
      : imageHost
  return presentation.css ? (
    <>
      <style>{presentation.css}</style>
      {markedImageHost}
    </>
  ) : (
    markedImageHost
  )
}

/**
 * On-brand color overrides per shadcn variant, for buttons that sit on an
 * inverted `bg-brand` surface (e.g. the CTA band). Appended after the base
 * variant classes so `cn`/tailwind-merge drops the conflicting `bg-*`/`text-*`
 * utilities and keeps these. Binds only to ADR-0020 brand tokens — the exact
 * hue still comes from the per-site design system.
 */
const ON_BRAND_VARIANT: Record<
  "default" | "secondary" | "outline" | "ghost" | "link",
  string
> = {
  default: "bg-brand-foreground text-brand hover:bg-brand-foreground/90",
  secondary:
    "bg-brand-foreground/15 text-brand-foreground hover:bg-brand-foreground/25",
  outline:
    "border-brand-foreground/40 bg-transparent text-brand-foreground hover:bg-brand-foreground/10",
  ghost: "text-brand-foreground hover:bg-brand-foreground/10",
  link: "text-brand-foreground",
}

function buttonRenderEntries(
  items: ButtonField[] | undefined,
  ctx: BlockRenderContext
) {
  const buttons = items ?? []
  const idCounts = new Map<string, number>()
  for (const button of buttons) {
    const id = button.id?.trim()
    if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1)
  }

  return buttons.flatMap((button, sourceIndex) => {
    if (button.enabled === false) return []
    const linkAttrs = blockLinkAttrs(button.link, ctx)
    if (!linkAttrs && !ctx.previewLinklessButtons) return []
    const id = button.id?.trim()
    const key = !id
      ? JSON.stringify(["missing-id", sourceIndex])
      : idCounts.get(id) === 1
        ? JSON.stringify(["id", id])
        : JSON.stringify(["duplicate-id", id, sourceIndex])
    return [{ button, key, linkAttrs, sourceIndex }]
  })
}

/**
 * Every attribute a block `link()` field contributes to an anchor: the resolved
 * href plus the `download` / `target` / `rel` trio the primitive's contract
 * implies (`openInNewTab` implies `rel="noopener noreferrer"`; the SEO/trust
 * flags compose on top; `type: "media"` downloads rather than navigates).
 *
 * Returns `null` when the field resolves to no href, so callers can omit the
 * action instead of presenting a styled non-interactive control. Spread the
 * rest straight onto `<Link>`:
 *
 *   const cta = blockLinkAttrs(tier.ctaLink, ctx)
 *   cta && <Link {...cta} className={…}>…</Link>
 *
 * One implementation because three renderers had hand-copied the sequence and
 * had already drifted — the pricing CTA dropped `download`, so a media-file CTA
 * navigated instead of downloading, unlike the same link on every other block.
 */
export function blockLinkAttrs(
  link: CMSLinkField | undefined,
  ctx: BlockRenderContext
): {
  href: string
  download?: true
  target?: "_blank"
  rel?: string
} | null {
  const href = linkToHref(link, ctx)
  if (!href) return null
  const rel = composeRel({
    openInNewTab: link?.openInNewTab,
    noFollow: link?.noFollow,
    sponsored: link?.sponsored,
    ugc: link?.ugc,
  })
  return {
    href,
    ...(link?.type === "media" ? { download: true as const } : {}),
    ...(link?.openInNewTab ? { target: "_blank" as const } : {}),
    ...(rel ? { rel } : {}),
  }
}

/** Render a block's button items, skipping disabled items and, outside the block editor, unresolved links. */
export function BlockButtons({
  items,
  ctx,
  className,
  buttonClassName,
  buttonStamp,
  onBrand = false,
  fieldPath,
}: {
  items: ButtonField[] | undefined
  ctx: BlockRenderContext
  className?: string
  /** Classes on every button; `className` stands on their group. */
  buttonClassName?: string
  /** The block editor's mark on every button. */
  buttonStamp?: { "data-tweak-loc": string; "data-tweak-source"?: string }
  /** Descriptor list path supplied by the typed kit; absent for legacy callers. */
  fieldPath?: string
  /** Style buttons for an inverted `bg-brand` surface (see {@link ON_BRAND_VARIANT}). */
  onBrand?: boolean
}) {
  const entries = buttonRenderEntries(items, ctx)
  if (entries.length === 0) return null

  return (
    <div className={cn("flex flex-wrap gap-3", className)}>
      {entries.map(({ button, key, linkAttrs, sourceIndex }) => {
        const variant = VARIANT_MAP[button.variant ?? "primary"]
        const classes = cn(
          buttonVariants({ variant }),
          onBrand && ON_BRAND_VARIANT[variant],
          "public-cta-focus",
          buttonClassName
        )
        const icon = button.withIcon === true ? button.icon : undefined
        const label = <span>{button.label}</span>
        const renderedLabel = fieldPath && ctx.previewField
          ? ctx.previewField({
              fieldPath: `${fieldPath}.${sourceIndex}.label`,
              kind: "text",
              rendered: label,
            })
          : label
        const renderedIcon = (typeof icon === "string" && isSystemIconName(icon)) || textColourMask(icon)
          ? <BlockIcon name={icon} className="size-[1em] shrink-0" />
          : icon && typeof icon === "object"
            ? <BlockImage image={icon} className="size-4 shrink-0 object-contain" decorative />
            : null
        const hiddenIcon = renderedIcon ? <span aria-hidden={true} className="contents">{renderedIcon}</span> : null
        const content = (
          <>
            {button.iconPlacement !== "right" && hiddenIcon}
            {renderedLabel}
            {button.iconPlacement === "right" && hiddenIcon}
          </>
        )
        // Intentional HTML placeholder in the block editor, with no navigation or tab stop.
        if (!linkAttrs) return <a key={key} {...buttonStamp} className={classes}>{content}</a>
        return (
          <Link key={key} {...linkAttrs} {...buttonStamp} className={classes}>
            {content}
          </Link>
        )
      })}
    </div>
  )
}
