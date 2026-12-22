import { describe, expect, test, vi } from "vitest"
import { validate } from "convex-helpers/validators"
import * as registry from "@/convex/lib/blocks"
import { heroDef } from "@/convex/lib/blocks"
import { richTextDef } from "@/convex/lib/blocks"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { walkDef } from "@/convex/lib/blocks/walk"
import { blockDefinitionProblems } from "@/convex/lib/definitions/blocks"
import { BLOCK_METADATA, readBlockMetadata } from "@/lib/blocks/builder"
import {
  RENAMED_COPY_SOURCES,
  RENAMED_COPY_THUMBNAILS,
  RENAMED_COPY_TYPES,
} from "./renamed-copy-registry"

const copies = await vi.hoisted(async () => {
  const { loadRenamedCopyDefs } = await import("./renamed-copy-registry")
  return loadRenamedCopyDefs()
})

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withRenamedCopies } = await import("./renamed-copy-registry")
  return withRenamedCopies(await importOriginal(), copies)
})

vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const { withRenamedCopyMetadata } = await import("./renamed-copy-registry")
  return withRenamedCopyMetadata(await importOriginal())
})

const shipped = {
  "hero-copy": heroDef,
  "rich-text-copy": richTextDef,
} as const

/** Every primitive object of a descriptor: groups, lists, rows and leaves. */
function primitives(def: { primary: Primitive; items?: Primitive }): Primitive[] {
  const found: Primitive[] = []
  for (const root of [def.primary, def.items])
    if (root) walkDef(root, ({ def: node }) => void found.push(node))
  return found
}

describe("renamed copies of the shipped blocks", () => {
  test("pass the real load-time definition check", () => {
    expect(blockDefinitionProblems({ definitions: copies })).toEqual([])
    expect(blockDefinitionProblems({ definitions: registry.blockDefs })).toEqual([])
  })

  test("share no field object with the shipped descriptors", () => {
    // The registry still holds the shipped modules the test imports.
    expect(registry.blockDefs["hero"]).toBe(heroDef)
    expect(registry.blockDefs["rich-text"]).toBe(richTextDef)
    const owned = new Set<object>(
      Object.values(shipped).flatMap((def) => primitives(def))
    )
    for (const type of RENAMED_COPY_TYPES) {
      const found = primitives(copies[type])
      // Hero's rows reach the shared `button` group and its fields too.
      expect(found.length).toBe(primitives(shipped[type]).length)
      expect(found.filter((def) => owned.has(def))).toEqual([])
    }
  })

  test("keep the shipped descriptor facts", () => {
    for (const type of RENAMED_COPY_TYPES) {
      const copy = copies[type]
      const source = shipped[type]
      expect(copy.type).toBe(type)
      for (const fact of [
        "labels",
        "fieldLabels",
        "markdownImport",
        "coverage",
        "opensPage",
      ] as const)
        expect(copy[fact], `${type} ${fact}`).toEqual(
          (source as Partial<typeof copy>)[fact]
        )
    }
    const field = (def: { primary: Primitive }, name: string) =>
      (def.primary.config.fields as Record<string, Primitive>)[name]
    expect(field(copies["hero-copy"], "eyebrowLinkLabel").config.shownWith).toEqual([
      "eyebrow",
      "eyebrowLink",
    ])
    expect(copies["rich-text-copy"].markdownImport).toEqual({
      bodyField: "primary.body",
    })
  })

  test("are installed in every registry and metadata read", () => {
    for (const type of RENAMED_COPY_TYPES) {
      expect(registry.readBlockDefinition(type as registry.BlockType)).toBe(copies[type])
      expect(registry.readInstalledBlockDefinition(type)).toBe(copies[type])
      expect(registry.REGISTERED_BLOCK_TYPES).toContain(type)
      expect(registry.INSTALLED_BLOCK_TYPES).toContain(type)
      expect(registry.activeBlockTypes([type])).not.toContain(type)
      const block = registry.createDefaultBlock(type as registry.InstalledBlockType)
      expect(validate(registry.installedBlockValidator, block)).toBe(true)
      expect(validate(registry.blockValidator, block)).toBe(true)
      const metadata = readBlockMetadata(type)
      expect(metadata).toEqual({
        ...BLOCK_METADATA[RENAMED_COPY_SOURCES[type]],
        origin: "user",
      })
      expect(RENAMED_COPY_THUMBNAILS[type]).toBe(`/block-sim/${type}.png`)
    }
  })
})
