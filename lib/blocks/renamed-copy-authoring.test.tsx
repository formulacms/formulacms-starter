// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { createElement, type ReactNode } from "react"
import * as jsxRuntime from "react/jsx-runtime"
import * as nextLink from "next/link"
import * as lucide from "lucide-react"
import { JsxEmit, ModuleKind, transpileModule } from "typescript"
import { v } from "convex/values"
import { createTranslator } from "next-intl"
import { describe, expect, test, vi } from "vitest"
import fr from "@/messages/admin/fr.json"
import * as blocks from "@/convex/lib/blocks"
import * as primitives from "@/convex/lib/blocks/primitives"
import * as fields from "@/convex/lib/blocks/fields"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { walkDef } from "@/convex/lib/blocks/walk"
import * as kit from "@/components/block-kit"
import * as renderHelpers from "@/components/blocks/render-helpers"
import type { BlockRendererRegistry } from "@/components/blocks/block-list"
import * as pageOutline from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { readBlockMetadata } from "@/lib/blocks/builder"
import { adminBlockMetadata, adminFieldMetadata } from "@/lib/i18n/admin-metadata"
import { blockTypeToSpec } from "@/lib/blocks/authoring/despec"
import { createSampleBlock } from "@/lib/blocks/sample"
import { scaffoldBlock } from "@/lib/blocks/authoring/scaffold"
import { verifyFieldCoverage } from "@/lib/blocks/authoring/verify-coverage"
import { validateRendererBindings } from "@/lib/blocks/authoring/renderer-binding-rule"
import { libraryRoot } from "@/test-utils/fixture-place"
import { blockProfile } from "@/test-utils/block-profile"
import { FIXTURE_OFFER_TYPE } from "@/test-utils/fixture-blocks"
import {
  RENAMED_COPY_SOURCES,
  RENAMED_COPY_TYPES,
  type RenamedCopyDef,
} from "@/test-utils/renamed-copy-registry"

const copies = await vi.hoisted(async () => {
  const { loadRenamedCopyDefs } = await import("@/test-utils/renamed-copy-registry")
  return loadRenamedCopyDefs()
})

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withRenamedCopies } = await import("@/test-utils/renamed-copy-registry")
  const { FIXTURE_OFFER_TYPE: offer, fixtureOfferDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withRenamedCopies(withFixtureBlocks(await importOriginal(), { definitions: { [offer]: fixtureOfferDef } }), copies)
})

vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const { withRenamedCopyMetadata } = await import("@/test-utils/renamed-copy-registry")
  return withRenamedCopyMetadata(await importOriginal())
})

// The block factory writes an owner's copy into the manifest with origin "user".
vi.mock("@/lib/site/list-source", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/site/list-source")>()
  const { RENAMED_COPY_SOURCES } = await import("@/test-utils/renamed-copy-registry")
  return { ...actual, readListFile: (...args: Parameters<typeof actual.readListFile>) => {
    const entries = actual.readListFile(...args) as { type: string }[]
    if (args[2] !== "blocks") return entries
    const row = { label: "Offer", description: "An offer", icon: "Layout", group: "misc", admission: { exempt: [] } }
    return [...entries, { ...row, type: "fixture-offer", origin: "user" }, ...Object.entries(RENAMED_COPY_SOURCES).map(([type, source]) => ({
      ...(entries.find((entry) => entry.type === source) ?? row), type, origin: "user",
    }))]
  } }
})

const t = createTranslator({ locale: "fr", messages: fr, namespace: "metadata" })

/** Evaluate generated or copied TypeScript source against a fixed module map. */
function evaluate(
  source: string,
  modules: Record<string, unknown>
): Record<string, unknown> {
  const output = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX },
  }).outputText
  const exports: Record<string, unknown> = {}
  new Function("require", "exports", output)((id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected import: ${id}`)
    return modules[id]
  }, exports)
  return exports
}

/** The value at a sample-copy key (`primary.eyebrow`, `items[0].label`). */
function sampleAt(block: unknown, key: string): unknown {
  return key.replace(/\[(\d+)\]/g, ".$1").split(".")
    .reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part], block)
}

function registryFor(
  type: string,
  Renderer: (props: { block: never; ctx: BlockRenderContext }) => ReactNode
): BlockRendererRegistry {
  return {
    [type]: (block: never, ctx: BlockRenderContext) =>
      createElement(Renderer, { block, ctx }),
  } as BlockRendererRegistry
}

describe("an owner's renamed copy of a shipped block", () => {
  for (const type of RENAMED_COPY_TYPES)
    test(`S3: the French admin shows the definition's block and field labels of ${type}`, blockProfile([RENAMED_COPY_SOURCES[type]]), () => {
      expect(adminBlockMetadata(type, "fr")?.label).toBe({ "hero-copy": "Bannière", "rich-text-copy": "Texte enrichi" }[type])
      const def: RenamedCopyDef = copies[type]
      const labels = def.fieldLabels!
      const seen: string[] = []
      const visit = ({ def: node, path, key }: { def: Primitive; path: string; key: string }) => {
        if (!labels[path]) return
        seen.push(path)
        expect(adminFieldMetadata(node, key, t, "fr", { blockType: type, path }).label, `${type} ${path}`).toBe(labels[path].fr)
      }
      walkDef(def.primary, visit, { path: "primary" })
      if (def.items) walkDef(def.items, visit, { path: "items" })
      expect(seen.sort()).toEqual(Object.keys(labels).sort())
    })

  test("S3: an owner-renamed copy keeps its owner label", blockProfile(["hero"]), () => {
    const owner = { ...readBlockMetadata("hero-copy")!, label: "Mon bandeau" }
    const shown = adminBlockMetadata("hero-copy", "fr", owner)!
    expect(shown.label).toBe("Mon bandeau")
    expect(shown.description).toBe(copies["hero-copy"].labels!.fr.description)
  })

  test("S6: the copied Hero renderer passes field coverage", blockProfile(["hero"]), async () => {
    // An owner's copy is the shipped renderer with the copy's names.
    const source = readFileSync("components/blocks/hero.tsx", "utf8")
      .replaceAll("@/convex/lib/blocks/hero", "@/convex/lib/blocks/heroCopy")
      .replaceAll("heroDef", "heroCopyDef")
      .replaceAll("Hero", "HeroCopy")
    const { HeroCopy } = evaluate(source, {
      "react/jsx-runtime": jsxRuntime,
      "next/link": nextLink,
      "lucide-react": lucide,
      "@/lib/blocks/page-outline": pageOutline,
      "@/convex/lib/blocks/heroCopy": { heroCopyDef: copies["hero-copy"] },
      "@/components/block-kit": kit,
      "./render-helpers": renderHelpers,
    })
    expect(
      await verifyFieldCoverage("hero-copy" as blocks.Block["type"], copies["hero-copy"], {
        registry: registryFor("hero-copy", HeroCopy as never),
      })
    ).toEqual([])
  })

  for (const [type, name] of [["hero-copy", "heroCopyDef"], ["rich-text-copy", "richTextCopyDef"]] as const)
    test(`despec: the regenerated ${type} builds its EN and FR samples`, blockProfile([RENAMED_COPY_SOURCES[type]]), () => {
      const copy = copies[type]
      const french = copy.localizedSample!.fr!
      const regenerated = evaluate(scaffoldBlock(blockTypeToSpec(type as blocks.BlockType), { root: libraryRoot() }).descriptorSource, {
        "convex/values": { v },
        "./primitives": primitives,
        "./fields": fields,
      })[name] as RenamedCopyDef
      expect(regenerated.localizedSample).toEqual(copy.localizedSample)
      // The factory writes the regenerated descriptor; the picker then reads it.
      Reflect.set(blocks.blockDefs, type, regenerated)
      try {
        const en = createSampleBlock(type as blocks.BlockType, { locale: "en" })
        const fr = createSampleBlock(type as blocks.BlockType, { locale: "fr" })
        for (const [key, value] of Object.entries(french)) {
          expect(sampleAt(fr, key), `fr ${key}`).toBe(value)
          expect(sampleAt(en, key), `en ${key}`).not.toBe(value)
        }
      } finally {
        Reflect.set(blocks.blockDefs, type, copy)
      }
    })

  test("despec: a rich-text-copy keeps its Markdown import", blockProfile(["rich-text"]), () => {
    expect(blockTypeToSpec("rich-text-copy" as blocks.BlockType).markdownImport).toEqual(
      copies["rich-text-copy"].markdownImport
    )
  })

  // C2, for any block: the default layout shows the label as text, which is no navigation proof.
  test("the Block creator refuses the scaffold of a block with a paired link", () => {
    const generated = scaffoldBlock({
      ...blockTypeToSpec(FIXTURE_OFFER_TYPE as unknown as blocks.BlockType),
      coverage: [{ path: "primary.link", status: "structural", reason: "The label opens it." }],
    }, { root: libraryRoot() })
    const { fixtureOfferDef } = evaluate(generated.descriptorSource, {
      "convex/values": { v },
      "./primitives": primitives,
      "./fields": fields,
    }) as { fixtureOfferDef: RenamedCopyDef }
    expect(validateRendererBindings(generated.rendererSource, FIXTURE_OFFER_TYPE, fixtureOfferDef, true)).toEqual([
      expect.stringContaining("field coverage fixture-offer: primary.link needs content unless its label and destination share one canonical link or button"),
    ])
  })

  test("despec: a hero-copy keeps its facts; the Block creator refuses its scaffold's paired link", blockProfile(["hero"]), async () => {
    const spec = blockTypeToSpec("hero-copy" as blocks.BlockType)
    const copy = copies["hero-copy"]
    expect(spec).toMatchObject({
      labels: copy.labels,
      fieldLabels: copy.fieldLabels,
      coverage: copy.coverage,
    })
    const generated = scaffoldBlock(spec, { root: libraryRoot() })
    const { heroCopyDef } = evaluate(generated.descriptorSource, {
      "convex/values": { v },
      "./primitives": primitives,
      "./fields": fields,
    }) as { heroCopyDef: RenamedCopyDef }
    for (const fact of ["labels", "fieldLabels", "coverage", "localizedSample"] as const)
      expect(heroCopyDef[fact], fact).toEqual(copy[fact])
    // C2: the default layout shows the label as text, which is no navigation
    // proof, so the Block creator refuses the paired link (factory mode).
    expect(
      validateRendererBindings(generated.rendererSource, "hero-copy", heroCopyDef, true)
    ).toEqual([
      expect.stringContaining("field coverage hero-copy: primary.eyebrowLink needs content unless its label and destination share one canonical link or button"),
    ])
    const { HeroCopy } = evaluate(generated.rendererSource, {
      "react/jsx-runtime": jsxRuntime,
      "@/components/block-kit": kit,
      "@/convex/lib/blocks": { ...blocks, heroCopyDef },
      "./render-helpers": renderHelpers,
    })
    // The registry reads the generated descriptor, as after the factory writes it.
    Reflect.set(blocks.blockDefs, "hero-copy", heroCopyDef)
    try {
      expect(
        await verifyFieldCoverage("hero-copy" as blocks.Block["type"], heroCopyDef, {
          registry: registryFor("hero-copy", HeroCopy as never),
        })
      ).toEqual([])
    } finally {
      Reflect.set(blocks.blockDefs, "hero-copy", copy)
    }
  })
})
