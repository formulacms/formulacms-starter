import {
  v,
  type GenericValidator,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  type Validator,
} from "convex/values"
import { blockValidator } from "../blocks"
import { contentTypeDefs, REGISTERED_CONTENT_TYPES } from "./index"
import type { ContentTypeDescriptor, DescriptorFieldMap } from "./types"
import { perLanguageFields } from "../pages/storageFields"

/**
 * Schema derivation seam (plan 028 C7).
 *
 * The pages-table union arm for a given content type is composed inline in
 * `convex/schema.ts` from system row fields + the descriptor's own
 * `sharedValidator` fields + a `pageType` literal + a per-arm `content[locale]`
 * record derived from this helper.
 *
 * Keeping the derivation on the descriptor's `localizedValidator` is what
 * turns the C5 "pragmatic bridge" (junk drawer on shared) into structural
 * narrowing: an `author` row cannot carry `authorId`, a `post` row cannot
 * carry `roleTitle`, and neither can arrive as an unexpected key at the
 * storage boundary. ADR-003 (no `v.any()`) still holds — every field flows
 * back to a typed primitive.
 */

/**
 * `content[locale]` shape for a block-bodied arm. Descriptor's
 * `localizedValidator.fields` + a required `blocks` array.
 *
 * The single-branch return keeps the derived type statically knowable so
 * downstream readers can narrow on `page.pageType` and still see
 * `content[locale].blocks`. A non-block descriptor (`blockBody: false`) uses
 * `armLocalizedContentValidatorNoBlocks` instead, both to strip `blocks` from
 * its arm and to keep this branch's type inference tight.
 */
export function armLocalizedContentValidator<
  Shared extends DescriptorFieldMap,
  Localized extends DescriptorFieldMap,
>(descriptor: ContentTypeDescriptor<Shared, Localized>) {
  return v.object({
    ...descriptor.localizedValidator.fields,
    ...perLanguageFields,
    blocks: v.array(blockValidator),
  })
}

/**
 * `content[locale]` shape for a **pure-form** arm — descriptor's
 * `localizedValidator.fields` only, no `blocks` field.
 *
 * Dark-shipped for plan 029 C10 (first `blockBody:false` descriptor,
 * `testimonial`). Not consumed by any current schema arm; the union of
 * `pagesTableValidator` still uses `armLocalizedContentValidator` for
 * every registered descriptor because all four have `blockBody:true`.
 * C10 activates this branch alongside the exposure-contract ADR.
 *
 * Kept side-by-side with `armLocalizedContentValidator` — one seam, two
 * branches, so the pure-form path is a single flag flip on the
 * descriptor when it lands rather than a schema-generator rewrite.
 */
export function armLocalizedContentValidatorNoBlocks<
  Shared extends DescriptorFieldMap,
  Localized extends DescriptorFieldMap,
>(descriptor: ContentTypeDescriptor<Shared, Localized>) {
  return v.object({
    ...descriptor.localizedValidator.fields,
    ...perLanguageFields,
  })
}

/**
 * Descriptor-derived permissive superset for a revision snapshot's per-locale
 * bag (plan 029 C9b). Every descriptor's `localizedFields` contributes its
 * keys; each value is `v.optional(v.any())` because archived JSON is opaque
 * per ADR-0029 — it may carry values from a prior descriptor shape, a null
 * clear sentinel, or an unknown drifted key that the reader keeps for
 * inspection. Precise per-arm typing is enforced by `pages.content` at
 * write time, not here.
 *
 * A revision snapshot is heterogeneous by design — a post revision carries
 * post fields, an author revision carries author fields — so this shape
 * admits either without pinning to a specific arm.
 */
export function buildRevisionLocalizedContentValidator() {
  const shape: Record<string, GenericValidator> = {
    blocks: v.optional(v.array(v.any())),
    seo: v.optional(v.any()),
    cardExcerpt: v.optional(v.any()),
  }
  for (const type of REGISTERED_CONTENT_TYPES) {
    const descriptor = contentTypeDefs[type]
    for (const key of Object.keys(descriptor.localizedValidator.fields)) {
      if (key in shape) continue
      shape[key] = v.optional(v.any())
    }
  }
  return v.object(shape as Record<string, GenericValidator>)
}

/**
 * Descriptor-derived permissive superset for a revision snapshot's row-level
 * shared-field bag (plan 029 C9b). Same rationale as
 * {@link buildRevisionLocalizedContentValidator}: unions every registered
 * descriptor's shared-field keys, each `v.optional(v.any())`. The writer
 * archives cleared values as an explicit `null` sentinel (distinct from
 * "not archived" = key absent) so restore can honor null-as-clear; both
 * flow through this permissive shape.
 */
export function buildRevisionSharedFieldsValidator() {
  const shape: Record<string, GenericValidator> = {}
  for (const type of REGISTERED_CONTENT_TYPES) {
    const descriptor = contentTypeDefs[type]
    for (const key of Object.keys(descriptor.sharedValidator.fields)) {
      if (key in shape) continue
      shape[key] = v.optional(v.any())
    }
  }
  return v.object(shape as Record<string, GenericValidator>)
}

// ─── Publication draft tables ─────────────────────────────────────────────

/**
 * `content[locale]` shape of a descriptor, chosen by its `blockBody`
 * capability: with a block canvas the arm carries `blocks`, a pure-form type
 * (testimonial) does not.
 */
export function armLocalizedContentValidatorFor(
  descriptor: Pick<
    ContentTypeDescriptor,
    "localizedValidator" | "capabilities"
  >
) {
  // The two builders read only `localizedValidator`.
  const full = descriptor as ContentTypeDescriptor
  return descriptor.capabilities.blockBody
    ? armLocalizedContentValidator(full)
    : armLocalizedContentValidatorNoBlocks(full)
}

type Defs = typeof contentTypeDefs

/** A registry as the draft builders need it. Tests pass a fake one. */
export type DraftRegistry = Record<
  string,
  Pick<
    ContentTypeDescriptor,
    "sharedValidator" | "localizedValidator" | "capabilities"
  >
>

/** A row of `pageSharedDrafts` for one content type. */
export type PageSharedDraftOf<
  Bookkeeping extends PropertyValidators,
  T extends keyof Defs,
> = ObjectType<Bookkeeping> & {
  pageType: T
  descriptor: Infer<Defs[T]["sharedValidator"]>
}

/** A row of `pageLocaleDrafts` for one content type. */
export type PageLocaleDraftOf<
  Bookkeeping extends PropertyValidators,
  PagesRow extends { pageType: string; content?: Record<string, unknown> },
  T extends keyof Defs,
> = ObjectType<Bookkeeping> & {
  pageType: T
  content: NonNullable<Extract<PagesRow, { pageType: T }>["content"]>[string]
}

/**
 * Validator of `pageSharedDrafts`: the bookkeeping fields, `pageType` and the
 * descriptor's `sharedValidator`, one arm per registered content type. A new
 * descriptor widens it with no edit here (prior art: the `pages` arms).
 *
 * The arms are built at runtime, so Convex cannot infer their type; the one
 * cast gives the validator the precise per-type row type above.
 */
export function buildPageSharedDraftsValidator<
  Bookkeeping extends PropertyValidators,
>(
  bookkeeping: Bookkeeping,
  defs: DraftRegistry = contentTypeDefs
): Validator<
  { [T in keyof Defs]: PageSharedDraftOf<Bookkeeping, T> }[keyof Defs],
  "required",
  string
> {
  return v.union(
    ...Object.entries(defs).map(([type, descriptor]) =>
      v.object({
        ...bookkeeping,
        pageType: v.literal(type),
        descriptor: descriptor.sharedValidator,
      })
    )
  ) as never
}

/**
 * Validator of `pageLocaleDrafts`: the bookkeeping fields, `pageType` and the
 * per-locale `content` of the descriptor (with `blocks` only when the type
 * has a block body), one arm per registered content type. `PagesRow` is the
 * stored `pages` row type; it supplies the precise `content` type.
 */
export function buildPageLocaleDraftsValidator<
  Bookkeeping extends PropertyValidators,
  PagesRow extends { pageType: string; content?: Record<string, unknown> },
>(
  bookkeeping: Bookkeeping,
  defs: DraftRegistry = contentTypeDefs
): Validator<
  { [T in keyof Defs]: PageLocaleDraftOf<Bookkeeping, PagesRow, T> }[keyof Defs],
  "required",
  string
> {
  return v.union(
    ...Object.entries(defs).map(([type, descriptor]) =>
      v.object({
        ...bookkeeping,
        pageType: v.literal(type),
        content: armLocalizedContentValidatorFor(descriptor),
      })
    )
  ) as never
}

/** Staging keeps absent, replacement and explicit-clear shared values distinct. */
export function optionalizeSharedFieldsForStaging(
  sharedValidatorFields: Record<
    string,
    import("convex/values").GenericValidator
  >
): Record<string, import("convex/values").GenericValidator> {
  const out: Record<string, import("convex/values").GenericValidator> = {}
  for (const [key, validator] of Object.entries(sharedValidatorFields)) {
    // Strip `.optional()` from the descriptor validator before folding
    // it into the union — `v.optional` decorates the property key
    // (undefined-admits), and `v.union(v.optional(x), v.null())` would
    // put the undefined-admit inside the union where it doesn't make
    // sense. Rebuild the trio outside-in.
    const inner =
      validator.isOptional === "optional" && "value" in validator
        ? (
            validator as unknown as {
              value: import("convex/values").GenericValidator
            }
          ).value
        : validator
    out[key] = v.optional(v.union(inner, v.null()))
  }
  return out
}

export const stagedOverlayExtras = {
  scheduledAt: v.optional(v.number()),
  effectiveTitles: v.optional(v.record(v.string(), v.string())),
} as const
