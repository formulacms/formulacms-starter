/// <reference types="vite/client" />
import { storedBlocks } from "@/convex/lib/blocks/keptFields"
import { toCamel } from "../lib/blocks/authoring/naming"
import { v, type GenericValidator, type VObject } from "convex/values"
import { vi } from "vitest"
import { withBlockOccurrencePresentation } from "@/convex/lib/blocks/occurrencePresentation"
import { thumbnailUrl } from "@/lib/blocks/thumbnails"
import type * as BlockRegistry from "@/convex/lib/blocks"
import type * as BlockBuilder from "@/lib/blocks/builder"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import type { BlockMetadata } from "@/lib/blocks/builder"
import { withFixtureBlocks } from "./fixture-blocks"

/**
 * Owner-style copies of the shipped blocks that the site still has, for tests that prove a reader
 * treats a copy exactly like the shipped block. The names are letter-only:
 * the block factory refuses a name part that starts with a digit.
 */
export const RENAMED_COPY_SOURCES = {
  "hero-copy": "hero",
  "rich-text-copy": "rich-text",
} as const
export type RenamedCopyType = keyof typeof RENAMED_COPY_SOURCES
type ObjectValidator = VObject<unknown, Record<string, GenericValidator>>
export type RenamedCopyDef = BlockDescriptorStructure & {
  validator: ObjectValidator
}
export type RenamedCopyDefs = Readonly<Record<RenamedCopyType, RenamedCopyDef>>
export const RENAMED_COPY_TYPES = Object.keys(
  RENAMED_COPY_SOURCES
) as RenamedCopyType[]

/** Thumbnail URLs, from the one thumbnail template. */
export const RENAMED_COPY_THUMBNAILS = Object.fromEntries(
  RENAMED_COPY_TYPES.map((type) => [type, thumbnailUrl(type)])
) as Readonly<Record<RenamedCopyType, string>>

function renamed(
  def: BlockDescriptorStructure,
  type: RenamedCopyType
): RenamedCopyDef {
  const { fields } = def.validator as unknown as {
    fields: Record<string, GenericValidator>
  }
  return { ...def, type, validator: v.object({ ...fields, type: v.literal(type) }) }
}

/**
 * Evaluates the shipped descriptor modules a second time, so the copies share
 * no primitive or field object with the shipped blocks (an owner's copy lives
 * in a new file). The module cache is cleared before and after, so the
 * registry the test loads next is an ordinary, separate instance. Call it from
 * `vi.hoisted`, before any import of block code:
 *
 * ```ts
 * const copies = await vi.hoisted(async () => {
 *   const { loadRenamedCopyDefs } = await import("@/test-utils/renamed-copy-registry")
 *   return loadRenamedCopyDefs()
 * })
 * vi.mock("@/convex/lib/blocks", async (importOriginal) => {
 *   const { withRenamedCopies } = await import("@/test-utils/renamed-copy-registry")
 *   return withRenamedCopies(await importOriginal(), copies)
 * })
 * vi.mock("@/lib/blocks/builder", async (importOriginal) => {
 *   const { withRenamedCopyMetadata } = await import("@/test-utils/renamed-copy-registry")
 *   return withRenamedCopyMetadata(await importOriginal())
 * })
 * ```
 */
export async function loadRenamedCopyDefs(): Promise<RenamedCopyDefs> {
  vi.resetModules()
  // Only the files that exist: the site owner can delete a shipped block.
  const modules = import.meta.glob<Record<string, BlockDescriptorStructure>>([
    "../convex/lib/blocks/hero.ts",
    "../convex/lib/blocks/richText.ts",
  ])
  const copies = await Promise.all(
    RENAMED_COPY_TYPES.map(async (type) => {
      const name = toCamel(RENAMED_COPY_SOURCES[type])
      const load = modules[`../convex/lib/blocks/${name}.ts`]
      return load ? [[type, renamed((await load())[`${name}Def`]!, type)]] : []
    })
  )
  vi.resetModules()
  // A case that needs a copy names its source in `blockProfile`.
  return Object.fromEntries(copies.flat()) as RenamedCopyDefs
}

type Registry = typeof BlockRegistry
type UnionWithMembers = { members: readonly GenericValidator[] }

/**
 * Registry module factory: the fixture blocks of `withFixtureBlocks`, plus the
 * two copies as installed blocks in every registry read.
 */
export function withRenamedCopies<T extends Registry>(
  actual: T,
  copies: RenamedCopyDefs
): T {
  const base = withFixtureBlocks(actual)
  const types = Object.keys(copies) as RenamedCopyType[]
  const occurrences = Object.values(copies).map((def) =>
    withBlockOccurrencePresentation(def.validator)
  )
  const extend = <U>(union: U): U =>
    v.union(
      ...(union as unknown as UnionWithMembers).members,
      ...occurrences
    ) as unknown as U
  const blockDefs = { ...base.blockDefs, ...copies }
  const installedBlockDefs = { ...base.installedBlockDefs, ...copies }
  const registered: Readonly<Partial<Record<string, BlockDescriptorStructure>>> =
    blockDefs
  const authorable: Readonly<Partial<Record<string, BlockDescriptorStructure>>> =
    installedBlockDefs
  const installedTypes = [...base.INSTALLED_BLOCK_TYPES, ...types]
  return {
    ...base,
    blockDefs,
    installedBlockDefs,
    blockValidator: extend(base.blockValidator),
    storedBlockValidator: storedBlocks(Object.keys(blockDefs)) as typeof base.storedBlockValidator,
    installedBlockValidator: extend(base.installedBlockValidator),
    readBlockDefinition: (type: string) => registered[type],
    readInstalledBlockDefinition: (type: string) => authorable[type],
    createDefaultBlock: (type: string) => {
      const def = authorable[type]
      if (!def) throw new Error(`Block type is not installed: ${type}`)
      return {
        id: crypto.randomUUID(),
        type,
        enabled: true,
        primary: structuredClone(def.primary.default),
        ...(def.items ? { items: structuredClone(def.items.default) } : {}),
      }
    },
    BLOCK_SOURCE_PATHS: {
      ...base.BLOCK_SOURCE_PATHS,
      ...Object.fromEntries(types.map((type) => [type, {
        descriptor: `convex/lib/blocks/${toCamel(type)}.ts`,
        renderer: `components/blocks/${type}.tsx`,
      }])),
    },
    REGISTERED_BLOCK_TYPES: [...base.REGISTERED_BLOCK_TYPES, ...types],
    INSTALLED_BLOCK_TYPES: installedTypes,
    BLOCK_TYPES: installedTypes,
    activeBlockTypes: (archived: readonly string[]) =>
      installedTypes.filter((type) => !archived.includes(type)),
  }
}

/**
 * Builder module factory: each copy gets the shipped block's display metadata
 * with `origin: "user"`, as the block factory writes an owner's block.
 */
export function withRenamedCopyMetadata<T extends typeof BlockBuilder>(
  actual: T
): T {
  const shipped: Readonly<Partial<Record<string, BlockMetadata>>> =
    actual.BLOCK_METADATA
  const metadata: Readonly<Partial<Record<string, BlockMetadata>>> = {
    ...shipped,
    ...Object.fromEntries(
      RENAMED_COPY_TYPES.filter((type) => shipped[RENAMED_COPY_SOURCES[type]]).map((type) => [
        type,
        { ...shipped[RENAMED_COPY_SOURCES[type]]!, origin: "user" as const },
      ])
    ),
  }
  return {
    ...actual,
    BLOCK_METADATA: metadata as T["BLOCK_METADATA"],
    readBlockMetadata: (type: string) => metadata[type],
  }
}
