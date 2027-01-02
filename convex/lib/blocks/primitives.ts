import {
  v,
  type Infer,
  type GenericValidator,
  type VOptional,
  type VObject,
  type VString,
} from "convex/values"
import type { PageType } from "../pages/types"
import { isRichTextEmpty } from "../richtext/emptiness"
import type { RichTextContractConfig } from "../richtext/contracts"
import { resolveFieldContract } from "../richtext/contracts"

/**
 * Field-primitive registry — convex-side half (ADR-0008).
 *
 * Each leaf factory returns a {@link Primitive} descriptor that is the single
 * source of truth for a field's Convex validator + canonical default. Blocks
 * declare their fields by referencing primitives instead of hand-coding a
 * validator. The editor/renderer halves (keyed by `kind`) live app-side and
 * land in Phase C.
 *
 * Canonical shape (ADR-0008): every field has a schema-valid default. "Unset"
 * is expressed by a neutral value (empty string/list, placeholder image, etc.)
 * even when the field is `.optional()`; optionality widens accepted persisted
 * data but does not remove the editor/sample default.
 *
 * The generics keep `Infer<typeof blockValidator>` precise — no `v.any()`
 * (ADR-003). Runtime construction uses one contained cast in `group`; the
 * public `validator` type stays exact.
 */

/** An empty ProseMirror document, serialized. rich-text stores PM-JSON as a
 *  string (ADR-0009); profile enforcement + HTML→PM-JSON migration are Phase B/D. */
export const EMPTY_PM_DOC = '{"type":"doc","content":[]}'
export const PLACEHOLDER_IMAGE_URL = "/block-placeholders/placeholder.png"

/** The optional photo field that the Block editor adds for a background picture. */
export const BACKGROUND_PATH = "primary.background"

/** A storage-backed image takes precedence over the neutral placeholder URL. */
export function isPlaceholderImage(value: unknown): boolean {
  if (!value || typeof value !== "object") return true
  const image = value as { storageId?: string; url?: string }
  return image.storageId === undefined && (!image.url || image.url === PLACEHOLDER_IMAGE_URL)
}

/** What Remove stores in a required icon that shows a placeholder: no icon, on purpose. */
export const REMOVED_ICON = "none"

/**
 * The owner removed this picture or icon (owner 2027-01-01): visitors see nothing in its
 * place, and Publish says nothing. Empty but never touched is another value: a
 * picture without `url` or with the grey one, an icon `""`.
 */
export function isRemovedValue(def: Primitive, value: unknown): boolean {
  if (def.kind === "icon") return def.config.showsPlaceholder === true && value === REMOVED_ICON
  return def.kind === "image" && isPlaceholderImage(value) && (value as { url?: unknown } | null | undefined)?.url === ""
}

export interface Primitive<
  V extends GenericValidator = GenericValidator,
  K extends string = string,
  C extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly kind: K
  readonly config: C
  readonly validator: V
  /** Canonical default value for editor/sample/generated blocks. */
  readonly default: Infer<V> | undefined
  /** Make this field optional: validator → `v.optional`, default is preserved. */
  optional(): Primitive<VOptional<V>, K, C>
  /**
   * Opt this field IN to public surfaces (renderer, search index, JSON-LD,
   * reference cards, exports). Default is admin-only (fail-closed) — ADR-0038.
   * Read by `isDescriptorFieldPublic()` in `convex/lib/contentTypes/exposure.ts`.
   * Consumers check the marker at top-level descriptor field iteration;
   * nested primitives inherit their container's classification (ADR-0038 §3).
   */
  public(): Primitive<V, K, C & { public: true }>
}

function makePrimitive<
  V extends GenericValidator,
  K extends string,
  C extends Record<string, unknown>,
>(
  kind: K,
  config: C,
  validator: V,
  defaultValue: Infer<V> | undefined
): Primitive<V, K, C> {
  return {
    kind,
    config,
    validator,
    default: defaultValue,
    optional() {
      const opt = v.optional(validator)
      return makePrimitive<VOptional<V>, K, C>(
        kind,
        { ...config },
        opt,
        defaultValue as Infer<typeof opt>
      )
    },
    public() {
      return makePrimitive<V, K, C & { public: true }>(
        kind,
        { ...config, public: true },
        validator,
        defaultValue
      )
    },
  }
}

/**
 * Semantic emptiness check for a stored primitive value.
 *
 * Pure and client-safe: no ctx, no Convex imports, no async — the publish
 * checklist calls this server-side and the editor's live checklist projection
 * calls it client-side against unsaved editor state (`localizedFieldValues` /
 * `sharedFieldValues`). Both must agree on what "empty" means.
 *
 * Emptiness is per-kind:
 * - `text` / `date` / `datetime` / `icon`: whitespace-only or missing is empty.
 * - `richText`: missing, whitespace, {@link EMPTY_PM_DOC}, or a doc whose
 *   `content` array is empty is empty. Parse failures fall through as
 *   non-empty (matches the checklist's original lenient stance).
 * - `image`: neither a real `storageId` nor a non-placeholder `url` is empty.
 * - `relation` / `link`: no target `pageId` / `mediaId` / `url` / `anchor`.
 * - `list` / `tags`: an empty array is empty; a non-empty array is non-empty even if
 *   its rows would themselves recurse to empty (matches "did the editor add
 *   at least one row" intuition).
 * - `group`: empty when every child field is empty.
 * - Everything else (boolean, select, number, geopoint, embed, table):
 *   presence-only — `undefined`/`null` is empty.
 */
export function isPrimitiveValueEmpty(def: Primitive, value: unknown): boolean {
  if (value === undefined || value === null) return true
  switch (def.kind) {
    case "text":
    case "date":
    case "datetime":
      return typeof value !== "string" || value.trim().length === 0
    case "icon":
      if (def.config.acceptLegacyImages === true && value && typeof value === "object" &&
        "url" in value && typeof value.url === "string" && value.url.trim()) return false
      // A pasted drawing in a sample. `pastedIcon.ts` checks it where it is stored and where it is drawn.
      if (value && typeof value === "object" && "url" in value && typeof value.url === "string" && value.url.startsWith("data:image/svg+xml;")) return false
      return !isUploadedIconValue(value) &&
        (typeof value !== "string" || value.trim().length === 0 || isRemovedValue(def, value))
    case "richText": {
      return isRichTextEmpty(value)
    }
    case "image": {
      if (isPlaceholderImage(value)) return true
      const image = value as { storageId?: unknown; url?: unknown }
      return !image.storageId && (typeof image.url !== "string" || !image.url.trim())
    }
    case "relation": {
      if (typeof value !== "object") return true
      const rel = value as { pageId?: unknown }
      return rel.pageId === undefined || rel.pageId === null
    }
    case "link": {
      if (typeof value !== "object") return true
      const link = value as {
        type?: string
        pageId?: unknown
        mediaId?: unknown
        storageId?: unknown
        url?: string
        anchor?: string
      }
      if (!link.type || link.type === "none") return true
      if (link.type === "internal") return !link.pageId
      if (link.type === "external") return !link.url || !safeExternalHref(link.url)
      if (link.type === "anchor") return !anchorHref(link.anchor)
      // Storage-backed media receives its URL during public rendering. A library ID alone cannot.
      if (link.type === "media") return !link.storageId && (!link.url || !safeMediaHref(link.url))
      return true
    }
    case "embed": {
      const embed = value as { url?: unknown }
      return typeof embed.url !== "string" || !embed.url.trim()
    }
    case "table": {
      const table = value as { rows?: unknown }
      return !Array.isArray(table.rows) || table.rows.length === 0
    }
    case "tags":
    case "list": {
      return !Array.isArray(value) || value.length === 0
    }
    case "group": {
      if (typeof value !== "object" || Array.isArray(value)) return true
      const fields =
        (def.config as { fields?: Record<string, Primitive> }).fields ?? {}
      const bag = value as Record<string, unknown>
      return Object.entries(fields).every(([key, child]) =>
        isPrimitiveValueEmpty(child, bag[key])
      )
    }
    default:
      return false
  }
}

/**
 * What a visitor sees of an empty value, for a comparison of two of them. Grey and
 * removed are both empty, but a required picture or icon shows its placeholder until the
 * owner removes it, and an optional one shows nothing unless it holds the grey
 * picture. `undefined` is the ordinary empty value: undefined, null, "" and the like
 * are all the same. Call it only for a value that `isPrimitiveValueEmpty` calls empty.
 */
function emptyValueLook(def: Primitive, value: unknown): unknown {
  if (def.kind === "group") {
    const bag = (value ?? {}) as Record<string, unknown>
    const looks = Object.entries((def.config.fields ?? {}) as Record<string, Primitive>)
      .map(([key, child]) => [key, emptyValueLook(child, bag[key])] as const)
      .filter(([, look]) => look !== undefined)
    return looks.length ? Object.fromEntries(looks) : undefined
  }
  if (def.validator.isOptional !== "optional") return isRemovedValue(def, value) ? "removed" : undefined
  return def.kind === "image" && (value as { url?: unknown } | null | undefined)?.url === PLACEHOLDER_IMAGE_URL
    ? "grey" : undefined
}

/**
 * The value to compare: a filled one is itself, an empty one is what a visitor sees
 * of it, so `undefined` stands for every ordinary empty value.
 */
export function comparableValue(def: Primitive, value: unknown): unknown {
  return isPrimitiveValueEmpty(def, value) ? emptyValueLook(def, value) : value
}

// ============================================================
// Leaf primitives (the frozen v0.1 catalog of seven)
// ============================================================

export function text(
  config: {
    multiline?: boolean
    maxLength?: number
    placeholder?: string
    /** False for stored text that is identity/structure, not editor-authored copy. */
    editorial?: boolean
    /** On an optional field: optional in storage only, for old rows. Publish still asks for it. */
    requiredToPublish?: boolean
    /** Editor-authored copy reserved for the site owner, never an AI writer. */
    ownerOnly?: boolean
    /**
     * False for editor-authored text that is an identifier, not copy (an icon
     * name, an e-mail address): it is written and shown as is, but never sent
     * for translation and never shown in a translation review.
     */
    translatable?: boolean
    /**
     * Sibling fields in the same group that must all be non-empty for this
     * field to render (a link whose type is "none" counts as empty). Like
     * `pairsWith`, a definition fact, not stored metadata.
     */
    shownWith?: readonly string[]
  } = {}
) {
  return makePrimitive("text", config, v.string(), "")
}

/** Whether a text-like primitive is editor-authored copy rather than metadata. */
export function isEditorialTextPrimitive(def: Primitive): boolean {
  return (
    (def.kind === "text" || def.kind === "richText") &&
    def.config.editorial !== false
  )
}

/** Whether a text primitive is copy that a translation may change. */
/** The sentence that a visitor agrees to (`consent` in formInputs.ts). AI never writes or translates it, and no language takes it from another. */
export const isConsentSentence = (def: Primitive): boolean =>
  def.kind === "richText" && def.config.consent === true
export const EMPTY_SENTENCE = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })

export function isTranslatableTextPrimitive(def: Primitive): boolean {
  return (
    def.kind === "text" &&
    isEditorialTextPrimitive(def) &&
    def.config.translatable !== false
  )
}

export function richText<
  const C extends RichTextContractConfig & {
    placeholder?: string
  },
>(config: C) {
  const resolved = resolveFieldContract(config)
  const defaultValue =
    resolved.contract === "title"
      ? JSON.stringify({
          type: "doc",
          content: [
            { type: "heading", attrs: { level: resolved.headingDefaultLevel } },
          ],
        })
      : JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
  return makePrimitive(
    "richText",
    { ...config, contract: resolved.contract },
    v.string(),
    defaultValue
  )
}

// Shared asset reference plus per-usage accessibility, crop and focal metadata.
const imageValueValidator = v.object({
  storageId: v.optional(v.id("_storage")),
  url: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  alt: v.optional(v.string()),
  focal: v.optional(v.object({ x: v.number(), y: v.number() })),
  crop: v.optional(
    v.object({
      x: v.number(),
      y: v.number(),
      width: v.number(),
      height: v.number(),
    })
  ),
  cropSize: v.optional(
    v.object({
      width: v.number(),
      height: v.number(),
    })
  ),
})

/** `textColour`: every shape of the file takes the colour of the text around it, as a system icon does. */
const iconValueValidator = v.object({
  ...imageValueValidator.fields,
  textColour: v.optional(v.literal(true)),
})

export function image() {
  return makePrimitive("image", {}, imageValueValidator, {
    url: PLACEHOLDER_IMAGE_URL,
    width: 1200,
    height: 800,
    alt: "",
  })
}

/** pairsWith names a sibling label for completeness checks, not stored metadata. */
export function link(config: { pairsWith?: string } = {}) {
  // A pure target (no label). Lenient write-path: a missing target renders as
  // a skip, matching today's behavior. `openInNewTab` implies
  // `rel="noopener noreferrer"`; the SEO/trust flags are additive and compose
  // in `composeRel` (lib/blocks/links.ts).
  const validator = v.object({
    type: v.union(
      v.literal("internal"),
      v.literal("external"),
      v.literal("anchor"),
      v.literal("media"),
      v.literal("none")
    ),
    pageId: v.optional(v.id("pages")),
    mediaId: v.optional(v.id("media")),
    storageId: v.optional(v.id("_storage")),
    url: v.optional(v.string()),
    anchor: v.optional(v.string()),
    openInNewTab: v.optional(v.boolean()),
    noFollow: v.optional(v.boolean()),
    sponsored: v.optional(v.boolean()),
    ugc: v.optional(v.boolean()),
  })
  return makePrimitive("link", config, validator, { type: "none" as const })
}

export function relation(config: {
  pageTypes: readonly [PageType, ...PageType[]]
  tag?: string
}) {
  // A data join to another page, not a href. The scaffolder's `ref` kind is a
  // shared descriptor reference (currently `button`); this stored primitive is
  // deliberately separate from both `ref` and `link`.
  const validator = v.object({
    pageId: v.optional(v.id("pages")),
  })
  return makePrimitive("relation", config, validator, {})
}

export function boolean(config: {
  label?: string
  description?: string
  default: boolean
}) {
  return makePrimitive("boolean", config, v.boolean(), config.default)
}

export function select<const T extends string>(config: {
  options: readonly [T, T, ...T[]]
  default: NoInfer<T>
  /** Optional display names per option, for values that don't humanize (e.g.
   *  `sm` → "Small"). The editor falls back to humanizing the raw value. */
  labels?: Partial<Record<T, string>>
}) {
  const validator = v.union(...config.options.map((o) => v.literal(o)))
  return makePrimitive("select", config, validator, config.default as T)
}

/** An uploaded icon uses the image value shape and requires a stored file. */
export type UploadedIconValue = Infer<typeof iconValueValidator> & {
  storageId: NonNullable<Infer<typeof iconValueValidator>["storageId"]>
}

export function isUploadedIconValue(value: unknown): value is UploadedIconValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    "storageId" in value && typeof value.storageId === "string" &&
    value.storageId.length > 0
}

/** The explicit empty value of an icon that shows a placeholder: a warning
 * before publishing, never a blocker. Any other unusable value keeps its rule. */
export function isIconPlaceholder(def: Primitive, value: unknown): boolean {
  return def.kind === "icon" && def.config.showsPlaceholder === true && value === ""
}

/** System names remain strings; uploaded icons reuse the exact image shape.
 * The write gate owns name/Media validity, including stored-value preservation.
 */
export function icon(config: {
  /** Internal button compatibility policy; omitted from authoring specs and UI. */
  acceptLegacyImages?: boolean
  /** An empty icon keeps its place as a grey placeholder, as a picture does.
   *  Set on new icon fields only: without it, stored content keeps its look
   *  and its publishing rules. */
  showsPlaceholder?: boolean
} = {}) {
  return makePrimitive("icon", config, v.union(v.string(), iconValueValidator), "")
}

export function number(config: {
  min?: number
  max?: number
  step?: number
  default: number
}) {
  return makePrimitive("number", config, v.number(), config.default)
}

export function date(config: { placeholder?: string } = {}) {
  return makePrimitive("date", config, v.string(), "")
}

export function datetime(config: { placeholder?: string } = {}) {
  return makePrimitive("datetime", config, v.string(), "")
}

export function geopoint() {
  const validator = v.object({
    lat: v.number(),
    lng: v.number(),
  })
  return makePrimitive("geopoint", {}, validator, { lat: 0, lng: 0 })
}

export function embed(config: { placeholder?: string } = {}) {
  const validator = v.object({
    url: v.string(),
    provider: v.optional(v.string()),
    title: v.optional(v.string()),
  })
  return makePrimitive("embed", config, validator, { url: "" })
}

export function table(
  config: { minColumns?: number; maxColumns?: number } = {}
) {
  const validator = v.object({
    headerRow: v.optional(v.array(v.string())),
    rows: v.array(v.array(v.string())),
  })
  return makePrimitive("table", config, validator, { rows: [] })
}

/** So many tags one entry can have. */
export const TAGS_MAX = 10

/**
 * The tags of an entry of a content type, by id: a tag keeps its name in every
 * language in one place (`cms/entryTags.ts`). Not for a block.
 */
export function tags() {
  return makePrimitive("tags", {}, v.array(v.id("cmsTags")), [])
}

// ============================================================
// Combinators
// ============================================================

/** A number and a place have no empty value: a row may lack them (a field that
 * is new, or that had another kind). They are then empty, never 0. */
type FieldValidator<P extends Primitive> = P["kind"] extends "number" | "geopoint"
  ? VOptional<P["validator"]>
  : P["validator"]

/** A named object of fields (primitives or nested groups). */
export function group<F extends Record<string, Primitive>>(fields: F) {
  // One contained cast: map each field descriptor to its validator. The mapped
  // *type* stays precise, so v.object's Infer is exact (no `v.any()`).
  const validators = Object.fromEntries(
    Object.entries(fields).map(([k, def]) => [
      k,
      def.kind === "number" || def.kind === "geopoint" ? v.optional(def.validator) : def.validator,
    ])
  ) as { [K in keyof F]: FieldValidator<F[K]> }
  const validator = v.object(validators)

  const defaults: Record<string, unknown> = {}
  for (const key of Object.keys(fields)) {
    const d = fields[key].default
    if (d !== undefined) defaults[key] = d
  }
  return makePrimitive(
    "group",
    { fields },
    validator,
    defaults as Infer<typeof validator>
  )
}

/** A bounded, repeatable sequence of a single primitive or group. */
type ListRowValidator<V extends GenericValidator> =
  V extends VObject<infer Type, infer Fields>
    ? VObject<
        Type & { itemId?: string },
        Fields & { itemId: VOptional<VString> }
      >
    : V

export function list<P extends Primitive>(
  item: P,
  opts: { min?: number; max?: number } = {}
) {
  const rowValidator = (
    item.validator.kind === "object"
      ? (
          item.validator as VObject<
            Record<string, unknown>,
            Record<string, GenericValidator>
          >
        ).extend({ itemId: v.optional(v.string()) })
      : item.validator
  ) as ListRowValidator<P["validator"]>
  // Keep the concrete row validator and original config.item type: the kit
  // derives field paths from them. Only object rows gain optional itemId.
  const validator = v.array<ListRowValidator<P["validator"]>>(rowValidator)
  return makePrimitive("list", { item, ...opts }, validator, [])
}

// Shared URL destinations live in the primitive copy closure used by authoring.
const URL_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const URL_ENCODED_CONTROLS = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i

export function hasUnsafeUrlCharacters(value: string): boolean {
  return (
    URL_CONTROL_CHARACTERS.test(value) ||
    value !== value.trim() ||
    value.includes("\\")
  )
}

/**
 * "https:evil.com" has no "//" after the scheme. Parsed alone it reads as a
 * full URL, but a browser on an https page reads it as a relative path.
 */
export function isHttpSchemeWithoutSlashes(value: string): boolean {
  return /^https?:(?!\/\/)/i.test(value)
}

export function safeMailtoHref(value: string): string | undefined {
  const recipientList = value.slice("mailto:".length).split("?", 1)[0]
  const hasQuery = value.includes("?")
  if (
    (!recipientList && !hasQuery) ||
    recipientList.startsWith("//") ||
    recipientList.includes(":") ||
    /[\s<>]/.test(recipientList) ||
    URL_ENCODED_CONTROLS.test(value)
  ) {
    return undefined
  }
  return value
}

export function safeTelHref(value: string): string | undefined {
  const numberAndParams = value.slice("tel:".length)
  const [number, ...params] = numberAndParams.split(";")
  if (
    !number ||
    !/[0-9]/.test(number) ||
    !/^[+0-9().*#,\-\s]+$/.test(number) ||
    params.some(
      (param) => !/^(?:ext|isub|phone-context)=[+a-z0-9.-]+$/i.test(param)
    ) ||
    URL_ENCODED_CONTROLS.test(value)
  ) {
    return undefined
  }
  return value
}

/** Menu contact links require ordinary phone numbers or recipient addresses. */
export function isContactHref(value: string): boolean {
  if (hasUnsafeUrlCharacters(value)) return false
  if (/^tel:/i.test(value)) {
    const numberAndParams = value.slice("tel:".length)
    const number = numberAndParams.split(";", 1)[0] ?? ""
    return (
      /^\+?[0-9(). -]+(?:;ext=[0-9]+)?$/i.test(numberAndParams) &&
      number.replace(/[^0-9]/g, "").length >= 3
    )
  }
  if (!/^mailto:/i.test(value) || safeMailtoHref(value) === undefined) return false
  const recipients = value.slice("mailto:".length).split("?", 1)[0]
  return recipients.split(",").every((recipient) => {
    try {
      return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(decodeURIComponent(recipient))
    } catch {
      return false
    }
  })
}

/** Shared anchor destination for public rendering and server completeness. */
export function anchorHref(value: string | undefined): string | undefined {
  if (!value || hasUnsafeUrlCharacters(value)) return undefined
  const target = value.replace(/^#/, "")
  return target ? `#${target}` : undefined
}

const URL_SCHEME = /^([a-z][a-z\d+.-]*):/i
// Reserved origin used only to classify app-relative media references.
const MEDIA_RELATIVE_BASE = new URL("https://formulacms.invalid/")

function safeHttpHref(value: string): string | undefined {
  try {
    const parsed = new URL(value)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? value
      : undefined
  } catch {
    return undefined
  }
}

/**
 * True for an address on this same site that starts with a single "/", such
 * as "/contact". It never names another host and gets no language prefix.
 */
export function isSiteRelativeAddress(value: string): boolean {
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    hasUnsafeUrlCharacters(value)
  ) {
    return false
  }
  try {
    const parsed = new URL(value, MEDIA_RELATIVE_BASE)
    // Dot segments can leave a "//" path ("/..//evil.com"): another host.
    return (
      parsed.origin === MEDIA_RELATIVE_BASE.origin &&
      !parsed.pathname.startsWith("//")
    )
  } catch {
    return false
  }
}

export function safeExternalHref(value: string): string | undefined {
  if (hasUnsafeUrlCharacters(value)) return undefined
  const scheme = URL_SCHEME.exec(value)?.[1]?.toLowerCase()
  switch (scheme) {
    case "http":
    case "https":
      return safeHttpHref(value)
    case "mailto":
      return safeMailtoHref(value)
    case "tel":
      return safeTelHref(value)
    default:
      // A site-relative address such as "/contact" is kept as typed.
      return !scheme && isSiteRelativeAddress(value) ? value : undefined
  }
}

export function safeMediaHref(value: string): string | undefined {
  // A protocol-relative URL names another host, so it is not app-relative.
  if (hasUnsafeUrlCharacters(value) || value.startsWith("//")) return undefined
  const scheme = URL_SCHEME.exec(value)?.[1]?.toLowerCase()
  if (scheme) {
    // No "//" after http(s): is relative on a same-scheme page.
    return (scheme === "http" || scheme === "https") &&
      /^https?:\/\//i.test(value)
      ? safeHttpHref(value)
      : undefined
  }
  try {
    const parsed = new URL(value, MEDIA_RELATIVE_BASE)
    // Dot segments can leave a "//" path ("/..//evil.com"): another host.
    return parsed.origin === MEDIA_RELATIVE_BASE.origin &&
      !parsed.pathname.startsWith("//")
      ? value
      : undefined
  } catch {
    return undefined
  }
}
