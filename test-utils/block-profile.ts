import {
  INSTALLED_BLOCK_TYPES,
  REGISTERED_BLOCK_TYPES,
  createDefaultBlock,
  installedBlockDefs,
  type InstalledBlockType,
  type Block,
  type BlockType,
  blockDefs,
} from "@/convex/lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { existsSync, readFileSync } from "node:fs"
import { originalBytes, parseOriginal } from "@/lib/site/originals"
import { readRecord } from "@/lib/site/record"
import project from "../.formulacms/place.json"
import { hasBlockType } from "@/convex/lib/blocks/identity"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"

declare module "vitest" {
  interface TaskMeta {
    blockProfile?: { all: string[]; any: string[] | null }
  }
}

/** A string boundary keeps fixtures compilable even with no installed Types. */
export function isBlockTypeInstalled(type: string): boolean {
  return INSTALLED_BLOCK_TYPES.some((installed: string) => installed === type)
}

export function areBlockTypesInstalled(types: readonly string[]): boolean {
  return types.every(isBlockTypeInstalled)
}

/** The first copies of blocks whose files are still byte for byte as formulacms made them. */
function unchangedFirstCopies(record: NonNullable<ReturnType<typeof readRecord>>): string[] {
  return record.items.filter(({ kind, origin, original }) => kind === "block" && origin === "first-copy" &&
    [...originalBytes(parseOriginal(readFileSync(original, "utf8")))].every(([path, bytes]) =>
      existsSync(path) && readFileSync(path).toString("base64") === bytes.toString("base64"))).map(({ name }) => name)
}

/** The blocks whose sample and fields formulacms answers for: all of them in this repository and in a starter that has
 * no site/ yet. In a site, the first copies that the owner has not changed. A changed or own block is the owner's:
 * a block made from code starts with links that have no address, for example. */
const firstCopies = project.place === "mother" ? null : readRecord(process.cwd())
const unchanged = firstCopies && unchangedFirstCopies(firstCopies)
export const formulacmsBlockTypes: readonly BlockType[] = REGISTERED_BLOCK_TYPES.filter((type) => !unchanged || unchanged.includes(type))

/** Blocks that the owner made or changed can have a field that AI cannot fill: they are right, and AI does not offer them. */
export const withoutOwnerBlocks = <T extends string>(types: readonly T[]): T[] =>
  types.filter((type) => !(REGISTERED_BLOCK_TYPES as readonly string[]).includes(type) || (formulacmsBlockTypes as readonly string[]).includes(type))

/** Collection-time options keep prerequisites on skipped tasks in Vitest JSON. */
export function blockProfile(types: readonly string[]) {
  return {
    skip: process.env.FORMULACMS_BLOCK_PROFILE_FORCE !== "1" && !areBlockTypesInstalled(types),
    meta: { blockProfile: { all: [...new Set(types)], any: null as string[] | null } },
  }
}

/** Generic tests need one eligible installed Type, not every possible fixture. */
export function blockProfileAny(types: readonly string[]) {
  return {
    skip: process.env.FORMULACMS_BLOCK_PROFILE_FORCE !== "1" && !types.some(isBlockTypeInstalled),
    meta: { blockProfile: { all: [] as string[], any: [...new Set(types)] } },
  }
}

export function installedBlockType(type: string): InstalledBlockType
export function installedBlockType(type: string): BlockType {
  // Force callbacks past fixture admission so only production can prove a dependency.
  if (process.env.FORMULACMS_BLOCK_PROFILE_FORCE === "1") {
    const registered = REGISTERED_BLOCK_TYPES.find((candidate: string) => candidate === type)
    if (registered !== undefined) return registered
  }
  const installed = INSTALLED_BLOCK_TYPES.find((candidate: string) => candidate === type)
  if (installed === undefined) throw new Error(`Test fixture Type is not installed: ${type}`)
  return installed
}

export function installedBlockDefinition<T extends BlockType>(type: T): (typeof blockDefs)[T]
export function installedBlockDefinition(type: string): BlockDescriptorStructure
export function installedBlockDefinition(type: string): BlockDescriptorStructure {
  const definitions: Readonly<Partial<Record<string, BlockDescriptorStructure>>> =
    process.env.FORMULACMS_BLOCK_PROFILE_FORCE === "1" ? blockDefs : installedBlockDefs
  const definition = definitions[installedBlockType(type)]
  if (!definition) throw new Error(`Missing installed test descriptor: ${type}`)
  return definition
}

/** Registered return shape survives an empty installed union; admission stays strict. */
export function createInstalledDefaultBlock(type: string): Block {
  return createDefaultBlock(installedBlockType(type))
}

export function createInstalledSampleBlock<T extends BlockType>(type: T): Extract<Block, { type: T }>
export function createInstalledSampleBlock(type: string): Block
export function createInstalledSampleBlock(type: string): Block {
  const sample: Block = createSampleBlock(installedBlockType(type))
  if (!hasBlockType(sample, type)) throw new Error(`Wrong test fixture Type: ${type}`)
  return sample
}
