/**
 * Content-type descriptor registry.
 *
 * Plan 028 chunk C1: the three page-type flavors that lived as `pageType`
 * literals on the `pages` table are re-declared as descriptors. Every downstream
 * surface (schema union, permission generator, admin filters, sidebar, palette,
 * relation picker) reads from this registry — mirroring the block registry
 * pattern (`convex/lib/blocks/`). The C5 batch (`author`, `faq-item`,
 * `testimonial`) extends the registry with real per-type field payloads.
 */

import { contentTypeDefs, contentTypeValidator } from "./registry.generated"
export { contentTypeDefs, contentTypeValidator }
import { STARTER_CONTENT_TYPES } from "./starterSelection"
import { contentTypeDefinitionProblems } from "../definitions/check"
import { formatDefinitionProblems } from "../definitions/common"

/**
 * Registry of content-type descriptors, keyed by slug. Insertion order is
 * preserved and is what {@link CONTENT_TYPES} enumerates.
 */

/**
 * Content-type slug. Derived from `contentTypeDefs` so adding a descriptor
 * adds the type with no second list to keep in sync (mirrors
 * `BLOCK_TYPES` / `BlockType`).
 */
export type ContentType = keyof typeof contentTypeDefs

/** Canonical enumeration of every registered storage-compatible type. */
export const REGISTERED_CONTENT_TYPES = Object.keys(
  contentTypeDefs
) as ContentType[]

/**
 * Curated app catalog. The engine file selects every registered type; the
 * generated starter rewrites `starterSelection.ts` to its release selection.
 */
export const CONTENT_TYPES = [...STARTER_CONTENT_TYPES] as ContentType[]

const activeContentTypeSet = new Set<ContentType>(CONTENT_TYPES)

/**
 * Whether a registered storage arm is exposed by this starter's current
 * release selection. Registered-but-inactive arms remain schema-compatible
 * for migration work; ordinary runtime surfaces must use this guard.
 */
export function isActiveContentType(value: string): boolean {
  return activeContentTypeSet.has(value as ContentType)
}

/**
 * Discriminator validator for `pages.pageType`, enumerated explicitly so
 * Convex sees a static tuple of literals (the runtime-built shape is inferred
 * imprecisely). The compile-time guard below fires when the enumeration and
 * the registry drift — same trick the block registry uses to keep
 * `blockValidator` and `blockDefs` in sync.
 */


// Definition check (replaces the starter-selection and path-prefix throws).
// It runs once when this module loads, never per request, and reports every
// problem in one error: key and type mismatches, reserved field names, a
// missing required title, unknown relation targets, duplicate non-empty
// pathPrefix values (plan 028 C3: the wildcard router dispatches by prefix;
// several types may share the empty prefix) and bad starter selections.
{
  const problems = contentTypeDefinitionProblems({
    definitions: contentTypeDefs,
    activeTypes: CONTENT_TYPES,
  })
  if (problems.length > 0) {
    throw new Error(formatDefinitionProblems(problems))
  }
}

/** Look up a descriptor by slug; typed to return the specific descriptor entry. */
export function getContentType<T extends ContentType>(
  type: T
): (typeof contentTypeDefs)[T] {
  return contentTypeDefs[type]
}

export type {
  ContentTypeDescriptor,
  ContentTypeCapabilities,
  ReferenceCard,
  DescriptorField,
  DescriptorFieldMap,
} from "./types"
