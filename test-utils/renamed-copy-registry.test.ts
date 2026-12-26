import { describe, expect, test, vi } from "vitest"
import { validate } from "convex-helpers/validators"
import * as registry from "@/convex/lib/blocks"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { walkDef } from "@/convex/lib/blocks/walk"
import { blockDefinitionProblems } from "@/convex/lib/definitions/blocks"
import { blockProfile } from "@/test-utils/block-profile"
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

// The site owner can delete a shipped block: its export is then gone.
const exported = <K extends "heroDef" | "richTextDef">(name: K) =>
  (name in registry ? registry[name] : undefined) as (typeof registry)[K]
const shipped = {
  "hero-copy": exported("heroDef"),
  "rich-text-copy": exported("richTextDef"),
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

  for (const type of RENAMED_COPY_TYPES) {
    const source = RENAMED_COPY_SOURCES[type]
    test(`${type} shares no field object with the shipped descriptors`, blockProfile([source]), () => {
      // The registry still holds the shipped module the test imports.
      expect(registry.blockDefs[source]).toBe(shipped[type])
      const owned = new Set<object>(
        Object.values(shipped).flatMap((def) => (def ? primitives(def) : []))
      )
      const found = primitives(copies[type])
      // Hero's rows reach the shared `button` group and its fields too.
      expect(found.length).toBe(primitives(shipped[type]).length)
      expect(found.filter((def) => owned.has(def))).toEqual([])
    })

    test(`${type} keeps the shipped descriptor facts`, blockProfile([source]), () => {
      const copy = copies[type]
      expect(copy.type).toBe(type)
      for (const fact of ["labels", "fieldLabels", "markdownImport", "coverage"] as const)
        expect(copy[fact], `${type} ${fact}`).toEqual(
          (shipped[type] as Partial<typeof copy>)[fact]
        )
    })

    test(`${type} is installed in every registry and metadata read`, blockProfile([source]), () => {
      expect(registry.readBlockDefinition(type as registry.BlockType)).toBe(copies[type])
      expect(registry.readInstalledBlockDefinition(type)).toBe(copies[type])
      expect(registry.REGISTERED_BLOCK_TYPES).toContain(type)
      expect(registry.INSTALLED_BLOCK_TYPES).toContain(type)
      expect(registry.activeBlockTypes([type])).not.toContain(type)
      const block = registry.createDefaultBlock(type as registry.InstalledBlockType)
      expect(validate(registry.installedBlockValidator, block)).toBe(true)
      expect(validate(registry.blockValidator, block)).toBe(true)
      const metadata = readBlockMetadata(type)
      expect(metadata).toEqual({ ...BLOCK_METADATA[source], origin: "user" })
      expect(RENAMED_COPY_THUMBNAILS[type]).toBe(`/block-sim/${type}.png`)
    })
  }

  test("the Hero copy keeps the link that shows with its label", blockProfile(["hero"]), () => {
    const fields = copies["hero-copy"].primary.config.fields as Record<string, Primitive>
    expect(fields.eyebrowLinkLabel.config.shownWith).toEqual(["eyebrow", "eyebrowLink"])
  })

  test("the Rich text copy keeps its Markdown import", blockProfile(["rich-text"]), () => {
    expect(copies["rich-text-copy"].markdownImport).toEqual({ bodyField: "primary.body" })
  })
})
