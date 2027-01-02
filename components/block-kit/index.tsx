import type { ComponentProps, ReactElement, ReactNode } from "react"
import { cloneElement, createElement, isValidElement } from "react"
import type { GenericValidator, Infer } from "convex/values"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import {
  isPrimitiveValueEmpty,
  isRemovedValue,
  isUploadedIconValue,
  PLACEHOLDER_IMAGE_URL,
} from "@/convex/lib/blocks/primitives"
import type { Block, ButtonField, ImageField } from "@/convex/lib/blocks"
import { MAX_IMAGE_DIMENSION, type ImageFrame } from "@/lib/media/image-presentation"
import type { RichTextProfile } from "@/convex/lib/richtext/profiles"
import {
  resolveFieldContract,
  type RichTextContractConfig,
  type FieldAddress,
} from "@/convex/lib/richtext/contracts"
import {
  convertTransitionTitle,
  transitionForField,
} from "@/convex/lib/richtext/transitions"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { richTextToDocument } from "@/lib/rich-text/render"
import { RichTextContent } from "@/components/blocks/rich-text-content"
import {
  BlockButtons,
  BlockIcon,
  BlockImage,
} from "@/components/blocks/render-helpers"
import { cn } from "@/lib/utils"
import { parseFieldPath } from "./field-path"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { deriveOutlineDescriptor } from "@/lib/blocks/outline-descriptor"
import {
  fieldHeadingLevel,
  isOutlineFieldVisible,
  validateOutlineDescriptor,
  type BlockFieldOutline,
  type OutlineField,
} from "@/lib/blocks/page-outline"
import { inMadeRow, isOptionalField, isRequiredField } from "@/convex/lib/blocks/requiredFields"
import { isTick, maxLengthOf, optionsOf, optionText, questionsOf, type FormInputs, type INPUT_TEXTS } from "@/convex/lib/blocks/formInputs"
import { drawInput } from "@/lib/forms/form-input"
import { FormField, FormOption, FormOptions, FormProblem, FormSender } from "@/lib/forms/form-sender"
import { formPlace, sendsForms } from "@/lib/forms/form-place"
import { isSystemIconName } from "@/convex/lib/blocks/iconNames"
import { pastedIconFile } from "@/convex/lib/blocks/pastedIcon"
import { HeadingSlot, TITLE_STYLE } from "./heading-slot"
export { HeadingSlot } from "./heading-slot"
export { Accordion, type AccordionRow } from "./accordion"
export { formatSiteDate } from "@/lib/i18n/site-date"

type StampProps = {
  "data-tweak-loc"?: string
  "data-tweak-source"?: string
  "data-tweak-path"?: string
}

export type BlockDescriptor = {
  type?: string
  primary: Primitive<
    GenericValidator,
    "group",
    { fields: Record<string, Primitive> }
  >
  items?: Primitive
  formId?: string
  inputs?: FormInputs
}

type ConfigOf<P> =
  P extends Primitive<GenericValidator, string, infer C> ? C : never
type ChildrenOf<P> =
  ConfigOf<P> extends { fields: infer F extends Record<string, Primitive> }
    ? F
    : never
type ItemOf<P> =
  ConfigOf<P> extends { item: infer I extends Primitive } ? I : never

type AtPath<P, Prefix extends string, Wanted extends string> =
  P extends Primitive<GenericValidator, infer K, Record<string, unknown>>
    ? K extends "group"
      ? {
          [N in keyof ChildrenOf<P> & string]: AtPath<
            ChildrenOf<P>[N],
            `${Prefix}.${N}`,
            Wanted
          >
        }[keyof ChildrenOf<P> & string]
      : K extends "list"
        ? | (K extends Wanted ? Prefix : never)
          | AtPath<ItemOf<P>, `${Prefix}[${number}]`, Wanted>
        : K extends Wanted
          ? Prefix
          : never
    : never

export type BlockFieldPath<D, Kind extends string = string> = D extends {
  primary: infer P extends Primitive
  items?: infer I extends Primitive
}
  ? AtPath<P, "primary", Kind> | AtPath<I, "items", Kind>
  : D extends { primary: infer P extends Primitive }
    ? AtPath<P, "primary", Kind>
    : never

export type RichTextPath<D> = BlockFieldPath<D, "richText">
export type TextPath<D> = BlockFieldPath<D, "text">
export type ImagePath<D> = BlockFieldPath<D, "image">
export type IconPath<D> = BlockFieldPath<D, "icon">
type RichTextProfilePath<
  P,
  Prefix extends string,
  Profile extends RichTextProfile,
> =
  P extends Primitive<GenericValidator, infer K, Record<string, unknown>>
    ? K extends "group"
      ? {
          [N in keyof ChildrenOf<P> & string]: RichTextProfilePath<
            ChildrenOf<P>[N],
            `${Prefix}.${N}`,
            Profile
          >
        }[keyof ChildrenOf<P> & string]
      : K extends "list"
        ? RichTextProfilePath<ItemOf<P>, `${Prefix}[${number}]`, Profile>
        : K extends "richText"
          ? ConfigOf<P> extends { profile: Profile } | { contract: Profile }
            ? Prefix
            : never
          : never
    : never
type RichTextPathsFor<D, Profile extends RichTextProfile> = D extends {
  primary: infer P extends Primitive
  items?: infer I extends Primitive
}
  ? | RichTextProfilePath<P, "primary", Profile>
    | RichTextProfilePath<I, "items", Profile>
  : D extends { primary: infer P extends Primitive }
    ? RichTextProfilePath<P, "primary", Profile>
    : never
type InlineRichTextPath<D> = RichTextPathsFor<D, "inline">
type NonInlineRichTextPath<D> = Exclude<RichTextPath<D>, InlineRichTextPath<D>>
export type NonHeadingSemanticHost = Exclude<
  SemanticHost,
  `h${1 | 2 | 3 | 4 | 5 | 6}`
>
type ButtonPathsFor<P, Prefix extends string> = P extends {
  readonly kind: "group"
  readonly config: { fields: infer F extends Record<string, unknown> }
}
  ? {
      [N in keyof F & string]: ButtonPathsFor<F[N], `${Prefix}.${N}`>
    }[keyof F & string]
  : P extends {
        readonly kind: "list"
        readonly validator: infer V extends GenericValidator
      }
    ? Infer<V> extends ButtonField[]
      ? Prefix
      : never
    : never

type ButtonListPath<D> = D extends { primary: infer P }
  ? | ButtonPathsFor<P, "primary">
    | (D extends { items?: infer I }
        ? ButtonPathsFor<NonNullable<I>, "items">
        : never)
  : never

export type SemanticHost =
  "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "span" | "div"

type ResolvedField = {
  descriptor: Primitive
  value: unknown
  fieldPath: string
}

export type BoundBlockFields<D extends BlockDescriptor, S> = {
  readonly descriptor: D
  readonly block: S
  resolve(path: NoInfer<BlockFieldPath<D>>): ResolvedField | null
  isEmpty(path: NoInfer<BlockFieldPath<D>>): boolean
}

const forbidden = new Set(["__proto__", "constructor", "prototype"])
const STRICT_PATH =
  /^[A-Za-z_$][\w$]*(?:(?:\.[A-Za-z_$][\w$]*)|(?:\[(?:0|[1-9]\d*)\]))*$/

function parseStrictPath(path: string): string[] | null {
  if (!STRICT_PATH.test(path)) return null
  const parts = parseFieldPath(path)
  if (parts.length === 0 || parts.some((part) => !part || forbidden.has(part)))
    return null
  return parts
}

function descriptorAt(
  descriptor: BlockDescriptor,
  parts: string[]
): Primitive | null {
  const [root, ...tail] = parts
  let current: Primitive | undefined =
    root === "primary"
      ? descriptor.primary
      : root === "items"
        ? descriptor.items
        : undefined
  if (!current) return null
  for (const part of tail) {
    if (current.kind === "group") {
      const groupFields: Record<string, Primitive> | undefined = (
        current.config as { fields?: Record<string, Primitive> }
      ).fields
      current = groupFields?.[part]
    } else if (current.kind === "list") {
      if (!/^(0|[1-9]\d*)$/.test(part)) return null
      current = (current.config as { item?: Primitive }).item
    } else {
      return null
    }
    if (!current) return null
  }
  return current
}

function valueAt(block: unknown, parts: string[]): unknown {
  let value = block
  for (const part of parts) {
    if (value === null || typeof value !== "object") return undefined
    if (Array.isArray(value)) {
      const index = Number(part)
      if (!Number.isInteger(index) || index < 0 || index >= value.length)
        return undefined
      value = value[index]
    } else {
      value = (value as Record<string, unknown>)[part]
    }
  }
  return value
}

function pathHasPresentListRows(block: unknown, parts: string[]): boolean {
  let value = block
  for (const part of parts) {
    if (value === null || typeof value !== "object") return false
    if (Array.isArray(value)) {
      const index = Number(part)
      if (
        !/^(0|[1-9]\d*)$/.test(part) ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= value.length
      )
        return false
      value = value[index]
    } else {
      value = (value as Record<string, unknown>)[part]
    }
  }
  return true
}

function isKitFieldEmpty(
  field: Primitive,
  value: unknown,
  address?: FieldAddress
): boolean {
  if (field.kind === "richText") {
    if (typeof value !== "string") return true
    const resolved = resolveFieldContract(
      field.config as RichTextContractConfig
    )
    const profile = resolved.profile ?? "inline"
    // Reuse the renderer's profile validation and legacy sanitization so this
    // visibility test cannot disagree with the content that actually renders.
    const displayValue = kitDisplayValue(value, resolved, address)
    return profile === "inline"
      ? !isOutlineFieldVisible(displayValue)
      : !isOutlineFieldVisible(displayValue, { kind: "body", profile })
  }
  return isPrimitiveValueEmpty(field, value)
}

function kitDisplayValue(
  value: string,
  resolved: ReturnType<typeof resolveFieldContract>,
  address?: FieldAddress
): string {
  if (resolved.contract !== "title") return value
  const transitioned = convertTransitionTitle(address, value)
  if (transitioned) return transitioned.value
  // Use the existing tolerant reader and D1 shape adapter on a render-only copy.
  // This also strips legacy-HTML links from title content; nothing is persisted.
  const document = richTextToDocument(value, "inline")
  return toFieldShape(resolved, JSON.stringify(document)).value
}

function kitFieldOutline<D extends BlockDescriptor>(
  fields: BoundBlockFields<D, unknown>,
  ctx?: BlockRenderContext
): BlockFieldOutline | undefined {
  const declared: Record<string, OutlineField> = {}
  function walk(field: Primitive, path: string) {
    const config = field.config as Record<string, unknown>
    if (field.kind === "group") {
      for (const [name, child] of Object.entries(
        config.fields as Record<string, Primitive>
      ))
        walk(child, `${path}.${name}`)
    } else if (field.kind === "list") {
      walk(config.item as Primitive, path)
    } else if (field.kind === "richText") {
      const contract = resolveFieldContract(config as RichTextContractConfig)
      if (contract.contract === "title")
        declared[path] = {
          level: contract.headingDefaultLevel,
          parent: contract.parent,
          ...(fields.descriptor.type &&
          transitionForField({
            blockType: fields.descriptor.type,
            fieldPath: path,
          })
            ? { kind: "text" as const }
            : {}),
        }
    }
  }
  walk(fields.descriptor.primary, "primary")
  if (fields.descriptor.items) walk(fields.descriptor.items, "items")
  if (!ctx?.outline && !Object.keys(declared).length) return undefined
  const errors = validateOutlineDescriptor({
    fields: { ...ctx?.outline?.fields, ...declared },
  })
  if (errors.length) throw new Error(errors.join("; "))
  return {
    block: fields.block,
    fields: { ...ctx?.outline?.fields, ...declared },
  }
}

/** Bind a block instance to its descriptor. This is pure and carries no render context. */
export function bindBlockFields<D extends BlockDescriptor, S>(
  descriptor: D,
  block: S
): BoundBlockFields<D, S> {
  const resolve = (path: BlockFieldPath<D>): ResolvedField | null => {
    const parts = parseStrictPath(path)
    if (!parts || !pathHasPresentListRows(block, parts)) return null
    const field = descriptorAt(descriptor, parts)
    if (!field) return null
    return {
      descriptor: field,
      value: valueAt(block, parts),
      fieldPath: parts.join("."),
    }
  }
  return {
    descriptor,
    block,
    resolve,
    isEmpty(path) {
      const field = resolve(path)
      return (
        !field ||
        isKitFieldEmpty(
          field.descriptor,
          field.value,
          descriptor.type
            ? { blockType: descriptor.type, fieldPath: field.fieldPath }
            : undefined
        )
      )
    },
  }
}

/** The page editor and the page preview mark empty places. The Block editor
 * (`previewLinklessButtons`) draws a block as its sample gives it. A block of the
 * menu in the page preview (`publicLinksOnly`) is what visitors get. */
const marksEmptyPlaces = (ctx: BlockRenderContext | undefined) =>
  Boolean((ctx?.isPreview && !ctx.publicLinksOnly) || (ctx?.previewKitBlock && !ctx.previewLinklessButtons))

/**
 * An empty required text, rich-text or icon field keeps its host in the editor
 * preview (the kit's preview context, with the editor's interception), so the
 * owner sees where it goes and can write into it. Never a title-contract field
 * (headings stay out of the outline); public renders still hide it.
 */
function keepsEmptyRequiredHost<D extends BlockDescriptor>(
  fields: BoundBlockFields<D, unknown>,
  field: ResolvedField,
  intercepted: boolean,
  ctx: BlockRenderContext | undefined
): boolean {
  if (!intercepted || !marksEmptyPlaces(ctx)) return false
  const { kind, config } = field.descriptor
  if (kind !== "text" && kind !== "richText" && kind !== "icon") return false
  if (
    kind === "richText" &&
    resolveFieldContract(config as RichTextContractConfig).contract === "title"
  )
    return false
  // Legacy renderers can omit a storage-optional host in an empty look.
  // Publish still requires its value, independently of the host.
  return isRequiredHere(fields, field)
}

/** A picture or an icon that the owner removed keeps its grey place in the admin, never for visitors. */
const showsRemovedPlace = (ctx: BlockRenderContext | undefined, { descriptor, value }: ResolvedField) =>
  isRemovedValue(descriptor, value) && (marksEmptyPlaces(ctx) || Boolean(ctx?.previewLinklessButtons))

/** A field that is not optional, outside a hidden row. */
function isRequiredHere<D extends BlockDescriptor>(
  fields: BoundBlockFields<D, unknown>,
  field: ResolvedField
): boolean {
  return !isOptionalField(field.descriptor) && isRequiredField(
    fields.descriptor as unknown as Parameters<typeof isRequiredField>[0],
    field.fieldPath,
    fields.block
  )
}

/**
 * True when the editor preview keeps the slot of this empty required field.
 * A renderer that hides its whole block when every field is empty asks this
 * first, so a new block still shows the slot the owner writes into. Public
 * and draft preview renders always get false.
 */
export function keepsEmptyRequiredSlot<D extends BlockDescriptor>(
  fields: BoundBlockFields<D, unknown>,
  fieldPath: NoInfer<BlockFieldPath<D>>,
  ctx: BlockRenderContext | undefined
): boolean {
  const field = fields.resolve(fieldPath)
  if (!field || !fields.isEmpty(fieldPath)) return false
  const intercepted =
    field.descriptor.kind === "richText"
      ? Boolean(ctx?.previewRichText)
      : Boolean(ctx?.previewField)
  return keepsEmptyRequiredHost(fields, field, intercepted, ctx)
}

function previewField(
  ctx: BlockRenderContext | undefined,
  field: ResolvedField,
  rendered: ReactNode,
  emptyRequired = false
): ReactNode {
  return ctx?.previewField
    ? ctx.previewField({
        fieldPath: field.fieldPath,
        kind: field.descriptor.kind,
        rendered,
        ...(emptyRequired ? { emptyRequired } : {}),
      })
    : rendered
}

/** The occurrence a host-rendered page Heading hands to the admin preview. */
export const PAGE_HEADING_HOST_OCCURRENCE = {
  id: "page",
  type: "page",
  enabled: true,
  primary: {},
} as unknown as Block

/** The Heading of a content type, printed by its page renderer; never inside a block. */
export function PageHeading({
  ctx,
  outline,
  className,
  id,
  ...stampProps
}: {
  ctx: BlockRenderContext
  outline: { base: number; pageHeading?: string }
  className?: string
  id?: string
} & StampProps): ReactElement | null {
  const value = outline.pageHeading
  if (!value || !isOutlineFieldVisible(value)) return null
  // Outside any block, the admin preview still edits it in place
  // through the same occurrence interception the blocks use.
  if (ctx.previewBlock && !ctx.previewRichText)
    return ctx.previewBlock(PAGE_HEADING_HOST_OCCURRENCE, (inner) => (
      <PageHeading ctx={inner} outline={outline} className={className} id={id} />
    )) as ReactElement
  const resolved = resolveFieldContract({ contract: "title" })
  const rendered = HeadingSlot({
    ...stampProps,
    level: outline.base,
    className,
    id,
    ...(ctx.previewBlock || ctx.previewRichText
      ? {
          "data-preview-field": "page.heading",
          "data-preview-inline-contract": "title",
        }
      : {}),
    children: (
      <RichTextContent
        value={toFieldShape(resolved, value).value}
        profile="inline"
      />
    ),
  })
  return ctx.previewRichText
    ? (ctx.previewRichText({
        fieldPath: "page.heading",
        value,
        profile: "inline",
        contract: "title",
        className: className ?? "",
        rendered,
      }) as ReactElement)
    : rendered
}

/** The identifier of the title of a form block, by which its form is named. */
function formTitle<D extends BlockDescriptor>(fields: BoundBlockFields<D, unknown>) {
  const path = fields.descriptor.inputs && deriveOutlineDescriptor(fields.descriptor)?.blockTitle as BlockFieldPath<D> | undefined
  return path && { path, id: `${(fields.block as { id?: string }).id}-heading` }
}

export function RichText<D extends BlockDescriptor>({
  fields,
  fieldPath,
  as,
  ctx,
  className,
  id,
  host = "native",
  holds,
  headingLevel,
  ...stampProps
}: (
  | {
      fields: BoundBlockFields<D, unknown>
      fieldPath: NoInfer<InlineRichTextPath<D>>
      headingLevel?: number
      as?: SemanticHost
      ctx?: BlockRenderContext
      className?: string
      id?: string
    }
  | {
      fields: BoundBlockFields<D, unknown>
      fieldPath: NoInfer<NonInlineRichTextPath<D>>
      headingLevel?: never
      as?: NonHeadingSemanticHost
      ctx?: BlockRenderContext
      className?: string
      id?: string
    }
) &
  StampProps & {
    /** `control`, for the engine only: the words of a title in a button or link. A box as its heading was, unless a class says another display. */
    host?: "native" | "inline" | "control"
    /** For the engine only: the button or link with the words of this title, which stands in its heading. */
    holds?: ReactNode
  }): ReactElement | null {
  const path = fieldPath as BlockFieldPath<D>
  const field = fields.resolve(path)
  if (!field) return null
  const emptyRequired =
    fields.isEmpty(path) &&
    keepsEmptyRequiredHost(fields, field, Boolean(ctx?.previewRichText), ctx)
  if (fields.isEmpty(path) && !emptyRequired) return null
  const resolved = resolveFieldContract(
    field.descriptor.config as RichTextContractConfig
  )
  const outline = kitFieldOutline(fields, ctx)
  const profile = resolved.profile ?? "inline"
  const chosenHost =
    resolved.contract === "title"
      ? host !== "native"
        ? "span"
        : `h${fieldHeadingLevel(outline, field.fieldPath, resolved.headingDefaultLevel)}`
      : headingLevel
        ? `h${headingLevel}`
        : (as ?? (profile === "inline" ? "span" : "div"))
  // An empty slot is never a real heading: it would enter the page outline.
  const semanticHost =
    emptyRequired && /^h[1-6]$/.test(chosenHost) ? "div" : chosenHost
  if (holds) return createElement(semanticHost, TITLE_STYLE, holds)
  // The kit owns the semantic host and therefore intercepts it once. Keep
  // link/media context for rendered rich text while avoiding the legacy
  // RichTextContent interception that would stamp its inner host as well.
  const innerContext =
    ctx || outline
      ? {
          ...ctx,
          locale: ctx?.locale ?? "en",
          defaultLocale: ctx?.defaultLocale ?? "en",
          pagePaths: ctx?.pagePaths ?? {},
          outline,
          previewRichText: undefined,
        }
      : undefined
  const title = formTitle(fields), formName = title?.path === path ? title.id : undefined
  const words = emptyRequired ? null : (
    <RichTextContent
      value={kitDisplayValue(
        field.value as string,
        resolved,
        fields.descriptor.type
          ? { blockType: fields.descriptor.type, fieldPath: field.fieldPath }
          : undefined
      )}
      profile={profile}
      ctx={innerContext}
      fieldPath={field.fieldPath}
    />
  )
  // With an id of its own, for a link to this place, the words inside carry the name of the form.
  const inner = words && formName && id && id !== formName ? <span id={formName}>{words}</span> : words
  const rendered = createElement(
    semanticHost,
    { className: host === "control" ? cn("[:where(&)]:block", className) : className, id: id ?? formName, ...stampProps, ...(resolved.contract === "title" && TITLE_STYLE) },
    inner
  )
  if (ctx?.previewRichText) {
    return ctx.previewRichText({
      fieldPath: field.fieldPath,
      value: field.value as string,
      profile,
      contract: resolved.contract,
      className: className ?? "",
      rendered,
      ...(emptyRequired ? { emptyRequired } : {}),
    }) as ReactElement
  }
  return previewField(ctx, field, rendered) as ReactElement
}

export function Text<D extends BlockDescriptor>({
  fields,
  fieldPath,
  as = "span",
  ctx,
  className,
  ...stampProps
}: {
  fields: BoundBlockFields<D, unknown>
  fieldPath: NoInfer<TextPath<D>>
  as?: NonHeadingSemanticHost
  ctx?: BlockRenderContext
  className?: string
  id?: string
} & StampProps): ReactElement | null {
  const path = fieldPath as BlockFieldPath<D>
  const field = fields.resolve(path)
  if (!field) return null
  const emptyRequired =
    fields.isEmpty(path) &&
    keepsEmptyRequiredHost(fields, field, Boolean(ctx?.previewField), ctx)
  // What is wrong with a tick box stands with its help: only there it is below the words beside the box.
  const { inputs = {} } = fields.descriptor, box = ctx && sendsForms(ctx) ? Object.keys(inputs).find((name) => path === `primary.${name}Help` && isTick(inputs[name]!.kind)) : undefined
  const problem = box && <FormProblem id={`${(fields.block as { id?: string }).id}-${box}`} name={box} />
  if (fields.isEmpty(path) && !emptyRequired) return problem ? <>{problem}</> : null
  const rendered = createElement(
    as,
    { className, ...stampProps },
    emptyRequired ? "" : String(field.value ?? "")
  )
  const drawn = previewField(ctx, field, rendered, emptyRequired) as ReactElement
  return problem ? <>{drawn}{problem}</> : drawn
}

/** The form of a block, named by the title of the block, or by a name of its own. It carries no look. Only a public page sends it. In a preview the browser checks the inputs and then does
 * nothing: a form with this method does nothing outside a dialog. */
export function KitForm<D extends BlockDescriptor>({ fields, ctx, sentPath, className, children, "aria-label": label, "aria-labelledby": labelledBy, ...stampProps }: {
  fields: BoundBlockFields<D, unknown>
  ctx: BlockRenderContext
  /** The text of the block that a visitor reads after sending. Without one, the words of the site stand there. */
  sentPath?: NoInfer<BlockFieldPath<D>>
  className?: string
  children?: ReactNode
} & StampProps & Pick<ComponentProps<"form">, "aria-label" | "aria-labelledby">): ReactElement {
  const { formId, inputs } = fields.descriptor, title = formTitle(fields)
  const ownSent = sentPath && !fields.isEmpty(sentPath) ? String(fields.resolve(sentPath)?.value) : undefined
  if (sentPath) ctx.previewSentText?.(sentPath, ownSent)
  const name = label || labelledBy ? { "aria-label": label, "aria-labelledby": labelledBy } : title && !fields.isEmpty(title.path) ? { "aria-labelledby": title.id } : undefined
  if (!sendsForms(ctx) || !formId || !inputs)
    return <form method="dialog" data-form-id={formId} className={className} {...stampProps} {...name}>{children}</form>
  const { id, primary } = fields.block as { id: string; primary: Record<string, unknown> }
  const place = formPlace(id, ctx)
  return <FormSender {...stampProps} {...place} name={name} words={{ ...place.words, sent: ownSent ?? place.words.sent }} formId={formId} className={className}
    questions={questionsOf(inputs, primary)}>{children}</FormSender>
}

/** One input of the form around it, by its name in `inputs`. Its kind and its rules come from there, and it carries no look.
 * Its id is `<id of the block>-<name>`, for the `htmlFor` of a label beside it. A choice is a list, or buttons: then the input
 * goes round all of them, and each has its `option`, with the id
 * `<id of the block>-<name>-option-<option>`. The boxes of a multiple choice stand in the same way. */
export function KitInput<D extends BlockDescriptor>({ fields, ctx, name, option, className, rows, children, ...stampProps }: {
  fields: BoundBlockFields<D, unknown>
  ctx?: BlockRenderContext
  name: D extends { inputs: infer I } ? keyof I & string : never
  /** One button of a choice, or one box of a multiple choice. */
  option?: string
  className?: string
  /** The height of a long text, in lines. */
  rows?: string
  /** The buttons or the boxes of a choice, with their words. */
  children?: ReactNode
} & StampProps): ReactElement | null {
  const input = fields.descriptor.inputs?.[name]
  const path = (end: (typeof INPUT_TEXTS)[number]) => `primary.${name}${end}` as BlockFieldPath<D>
  // Until its label is written in this language, no visitor sees the input. The same for the words of one option.
  const unseen = (one: BlockFieldPath<D>) => fields.isEmpty(one) && !ctx?.previewField
  if (!input || unseen(path("Label"))) return null
  const { id: block, primary } = fields.block as { id?: string; primary: Record<string, unknown> }
  const id = `${block}-${name}`, sends = ctx && sendsForms(ctx)
  const own = {
    id, name, className, ...stampProps, required: input.required, autoComplete: input.autocomplete,
    "aria-describedby": fields.isEmpty(path("Help")) ? undefined : `${id}-help`,
  }
  // A browser cannot ask for one box out of several, so the server does it: https://www.w3.org/WAI/tutorials/forms/grouping/
  const several = input.kind === "multipleChoice", type = several ? "checkbox" : "radio"
  if ((several || input.kind === "choice") && option !== undefined) {
    if (!optionsOf(input).includes(option) || unseen(`primary.${optionText(name, option)}` as BlockFieldPath<D>)) return null
    const button = { id: `${id}-option-${option}`, name, value: option, className, ...stampProps, type, required: !several && input.required }
    return sends ? <FormOption {...button} /> : <input {...button} />
  }
  if ((several || input.kind === "choice") && children !== undefined) {
    const group = { id, className, ...stampProps, role: several ? "group" : "radiogroup", "aria-label": String(primary[`${name}Label`] ?? ""), ...(!several && { "aria-required": input.required }), "aria-describedby": own["aria-describedby"], children }
    return sends ? <FormOptions {...group} name={name} /> : <div {...group} />
  }
  // Only a box for each option can draw it.
  if (several) return null
  const placeholder = fields.resolve(path("Placeholder"))
  const drawn = {
    ...own, kind: input.kind, rows: rows ? Number(rows) : undefined,
    placeholder: !placeholder || fields.isEmpty(path("Placeholder")) ? undefined : String(placeholder.value),
    // A browser counts the whole numbers from the lowest one.
    ...(input.kind === "number" ? { min: input.whole && input.min !== undefined ? Math.ceil(input.min) : input.min, max: input.max, step: input.whole ? undefined : "any" }
      // The browser cannot know the day on the clock of the site: the server says it.
      : input.kind === "date" ? { min: input.earliest === "today" ? undefined : input.earliest, max: input.latest }
      : input.kind === "choice" ? { empty: input.empty, choices: questionsOf({ [name]: input }, { ...primary, [`${name}Label`]: name })[0]!.choices }
      : isTick(input.kind) ? {}
      : { minLength: "minLength" in input ? input.minLength : undefined, maxLength: maxLengthOf(input) }),
  }
  if (sends) return <FormField {...drawn} />
  const rendered = drawInput(drawn)
  return placeholder ? previewField(ctx, placeholder, rendered) as ReactElement : rendered
}

export function Buttons<D extends BlockDescriptor>({
  fields,
  fieldPath,
  ctx,
  className,
  buttonClassName,
  onBrand,
  ...stampProps
}: {
  fields: BoundBlockFields<D, unknown>
  fieldPath: NoInfer<ButtonListPath<D>>
  ctx: BlockRenderContext
  className?: string
  /** Classes on every button, written by the block editor. */
  buttonClassName?: string
  onBrand?: boolean
} & StampProps): ReactElement | null {
  const path = fieldPath as BlockFieldPath<D>
  const field = fields.resolve(path)
  if (!field || fields.isEmpty(path)) return null
  const loc = stampProps["data-tweak-loc"]
  const rendered = BlockButtons({
    items: field.value as ButtonField[], ctx, className, buttonClassName, onBrand, fieldPath: field.fieldPath,
    // The loc of the buttons in tweak-loc-core.cjs.
    buttonStamp: loc ? { "data-tweak-loc": `${loc}:button`, "data-tweak-source": stampProps["data-tweak-source"] } : undefined,
  })
  return isValidElement<StampProps>(rendered) ? cloneElement(rendered, stampProps) : null
}

function placeholderDimension(value?: string) {
  if (value && /^[1-9]\d*$/.test(value) && Number(value) <= MAX_IMAGE_DIMENSION) return Number(value)
}

function placeholderDimensions(size?: string) {
  if (typeof size !== "string") return
  const parts = size.split("x")
  if (parts.length !== 2) return
  const width = placeholderDimension(parts[0])
  const height = placeholderDimension(parts[1])
  if (width && height) return { width, height }
}

function sizedPlaceholderUrl(natural: { width: number; height: number }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${natural.width}" height="${natural.height}"><rect width="100%" height="100%" fill="#a3a3a3"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export function isPlaceholderImageSource(src: string | null | undefined): boolean {
  if (src === PLACEHOLDER_IMAGE_URL) return true
  if (!src?.startsWith("data:image/svg+xml,")) return false
  // Recover only candidate dimensions. The entire encoded resource must match.
  const match = /width%3D%22(\d+)%22%20height%3D%22(\d+)%22/.exec(src)
  if (!match) return false
  const width = placeholderDimension(match[1])
  const height = placeholderDimension(match[2])
  return !!width && !!height && src === sizedPlaceholderUrl({ width, height })
}

type PlaceholderSizing = {
  /** A lone pasted dimension constrains only that axis of the empty image. */
  width?: string
  height?: string
  /** Pasted width and height attributes, in WxH pixels, for the empty image only. */
  placeholderSize?: string
  /** Intrinsic SVG size in WxH pixels, independent of the element attributes. */
  placeholderNaturalSize?: string
}

function placeholderImage(image: ImageField, sizing: PlaceholderSizing) {
  const attributes = placeholderDimensions(sizing.placeholderSize)
  const natural = placeholderDimensions(sizing.placeholderNaturalSize) ?? attributes
  const width = placeholderDimension(sizing.width)
  const height = placeholderDimension(sizing.height)
  // Clear the optimizer's hints on each automatic axis, including for the default PNG.
  const placeholderAttributes = !attributes && (natural || width || height) ? { width, height } : undefined
  if (!natural) return { image: { ...image, url: PLACEHOLDER_IMAGE_URL }, placeholderAttributes }

  // The resource sets the loaded ratio. Only pasted attributes should
  // constrain the element when CSS supplies just one dimension.
  return {
    image: { ...image, ...(attributes ?? natural), url: sizedPlaceholderUrl(natural) },
    placeholderAttributes,
  }
}

export function KitImage<D extends BlockDescriptor>({
  fields,
  fieldPath,
  ctx,
  className,
  width,
  height,
  placeholderSize,
  placeholderNaturalSize,
  altFallback,
  decorative = false,
  priority = false,
  sizes,
  fill = false,
  frame = "aspect",
  bleed = false,
  ...stampProps
}: {
  fields: BoundBlockFields<D, unknown>
  fieldPath: NoInfer<ImagePath<D>>
  ctx?: BlockRenderContext
  className?: string
  altFallback?: string
  decorative?: boolean
  priority?: boolean
  sizes?: string
  fill?: boolean
  frame?: ImageFrame
  bleed?: boolean
} & PlaceholderSizing & StampProps): ReactElement | null {
  const path = fieldPath as BlockFieldPath<D>
  const field = fields.resolve(path)
  if (!field) return null
  // A required image that is still the placeholder shows the grey box on
  // every render: its place is part of the block's design until the owner
  // replaces it. An optional one shows it only in admin previews, so the
  // owner sees an image to replace instead of a blank area, and so does one
  // that the owner removed. The Block editor
  // shows it where the sample of the block has the grey picture.
  // A row made from a post shows it on every render where its value is the grey
  // picture: that post has no picture. Another empty place of such a row shows nothing.
  const made = inMadeRow(field.fieldPath, fields.block)
  const isGrey = (field.value as ImageField | undefined)?.url === PLACEHOLDER_IMAGE_URL
  const placeholder =
    fields.isEmpty(path) &&
    (made
      ? isGrey
      : (isGrey && ctx?.previewLinklessButtons) ||
        (marksEmptyPlaces(ctx) &&
          typeof field.value === "object" &&
          field.value !== null) ||
        showsRemovedPlace(ctx, field) ||
        (isRequiredHere(fields, field) && !isRemovedValue(field.descriptor, field.value)))
  if (fields.isEmpty(path) && !placeholder) return null
  const rendered = BlockImage({
    ...(placeholder
      ? placeholderImage(field.value as ImageField, { width, height, placeholderSize, placeholderNaturalSize })
      : { image: field.value as ImageField }),
    placeholder, className, altFallback, decorative: decorative || (made && placeholder), priority, sizes, fill, frame, bleed, fieldPath: field.fieldPath, ctx,
  })
  return isValidElement<StampProps>(rendered) ? cloneElement(rendered, stampProps) : null
}

export type IconPlace = "left" | "right" | "tile" | "pasted"

const ICON_HOST_CLASS: Record<IconPlace, string> = {
  // Inside the text line: the icon follows the text size (1em square).
  left: "inline-grid size-[1em] shrink-0 place-items-center align-middle",
  right: "inline-grid size-[1em] shrink-0 place-items-center align-middle",
  // Alone, above the heading: a 48 px brand square, 12 px corners.
  tile: "grid size-12 shrink-0 place-items-center rounded-xl bg-brand text-brand-foreground",
  // An icon of a pasted section: `className` carries its own size and colour.
  // With `inline`, app/globals.css draws it as an inline block, so it has its size.
  pasted: "block",
}

/**
 * One system icon, by the field's stored name. The host is a native `span` so
 * the editor preview can mark it (a click selects the field in the side panel;
 * the picker opens from the side panel only) and the stamp props reach every
 * icon, including those that forward no props. `place` is the block's own
 * design, written in its code: `left` or `right` puts the icon in the text
 * line (1em square, before or after the heading text, the renderer decides the
 * order), `tile` draws it alone in a 48 px brand-colour square above the
 * heading, `pasted` draws it at the size that the block gives. `className` goes
 * on the host and is merged last, so a colour or size from the block's style
 * file replaces the default. An empty value or a name outside the system list
 * draws nothing on the public page; in the editor preview a required icon in
 * that state keeps its empty host so the owner can still click it.
 * Server-renderable.
 *
 * An empty icon whose field has `showsPlaceholder` keeps its place by the rules
 * of `KitImage`: the same host, filled with the grey of the empty picture, so
 * nothing moves when the owner chooses an icon. `placeholderClassName` gives it
 * the corners of its container, and `bg-neutral-200` where that grey is too weak.
 *
 * `ratio="own"` stands on the icon of a list whose pasted drawings have different ratios, where `className` sizes one side: each
 * drawing has the other side by its own width and height, a system icon is square, and an empty place keeps the ratio of `className`.
 */
export function KitIcon<D extends BlockDescriptor>({
  fields,
  fieldPath,
  ctx,
  place,
  className,
  placeholderClassName,
  ratio,
  ...stampProps
}: {
  fields: BoundBlockFields<D, unknown>
  fieldPath: NoInfer<IconPath<D>>
  ctx?: BlockRenderContext
  place: IconPlace
  className?: string
  placeholderClassName?: string
  ratio?: "own"
} & StampProps): ReactElement | null {
  const path = fieldPath as BlockFieldPath<D>
  const field = fields.resolve(path)
  if (!field) return null
  // Only a system icon name, a file in Media and, in a sample, the checked
  // drawing of a paste draw. Any other stored value (a hand-edited or
  // old name, even one of BlockIcon's historical menu aliases) is treated like
  // an empty value: nothing on the public page, and the empty host of a
  // required icon in the editor preview.
  const unusable = fields.isEmpty(path) || !(isSystemIconName(field.value) || (isUploadedIconValue(field.value) && typeof field.value.url === "string" && field.value.url) || pastedIconFile(field.value) !== undefined)
  const emptyRequired =
    unusable &&
    keepsEmptyRequiredHost(fields, field, Boolean(ctx?.previewField), ctx)
  const placeholder =
    field.descriptor.config.showsPlaceholder === true &&
    fields.isEmpty(path) &&
    !inMadeRow(field.fieldPath, fields.block) &&
    ((marksEmptyPlaces(ctx) && typeof field.value === "string") ||
      showsRemovedPlace(ctx, field) ||
      (isRequiredHere(fields, field) && !isRemovedValue(field.descriptor, field.value)))
  if (unusable && !emptyRequired && !placeholder) return null
  const size = place === "tile" ? "size-6" : "size-full"
  // #a3a3a3 is the grey of PLACEHOLDER_IMAGE_URL; 6 px corners fit the tile's 12 px.
  const icon = placeholder
    ? <span aria-hidden data-icon-placeholder="" className={cn("block bg-[#a3a3a3]", size, place === "tile" && "rounded-md", placeholderClassName)} />
    : emptyRequired
      ? null
      : BlockIcon({ name: field.value, className: cn("object-contain", size) })
  if (!emptyRequired && !icon) return null
  const { width, height } = (ratio === "own" && !unusable ? typeof field.value === "string" ? { width: 1, height: 1 } : field.value : {}) as { width?: number; height?: number }
  const rendered = createElement(
    "span",
    {
      "data-icon-place": place,
      ...stampProps,
      ...(width && height && { style: { aspectRatio: `${width} / ${height}` } }),
      className: cn(ICON_HOST_CLASS[place], className),
    },
    icon
  )
  return previewField(ctx, field, rendered, emptyRequired) as ReactElement
}
