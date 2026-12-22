import { renderToStaticMarkup } from "react-dom/server"
import { fireEvent, screen } from "@testing-library/react"
import { validate } from "convex-helpers/validators"
import { describe, expect, test, vi } from "vitest"
import * as registry from "@/convex/lib/blocks"
import { heroDef } from "@/convex/lib/blocks"
import { richTextDef } from "@/convex/lib/blocks"
import { BlockList, type BlockRendererRegistry } from "@/components/blocks/block-list"
import { BLOCK_COMPONENTS } from "@/components/blocks/block-registry"
import { BlockPickerPicture } from "@/components/admin/block-builder"
import {
  markdownImportBlock,
  markdownImportTarget,
} from "@/components/admin/new-page-form"
import { buildSamplePresets } from "@/app/(sim)/block-sim/[type]/sim-sample-presets"
import {
  sampleFields,
  validSampleValue,
} from "@/app/(sim)/block-sim/[type]/sim-sample-state"
import { readBlockMetadata } from "@/lib/blocks/builder"
import { createSampleBlock } from "@/lib/blocks/sample"
import { thumbnailUrl } from "@/lib/blocks/thumbnails"
import { render } from "@/test-utils/admin-i18n"
import { RENAMED_COPY_THUMBNAILS } from "@/test-utils/renamed-copy-registry"
import {
  deriveOutlineDescriptor,
  fieldHeadingLevel,
  resolvePageOutline,
} from "./page-outline"

// Owner-style copies `hero-copy` and `rich-text-copy`, installed like any block.
const copies = await vi.hoisted(async () => {
  const { loadRenamedCopyDefs } = await import("@/test-utils/renamed-copy-registry")
  return loadRenamedCopyDefs()
})
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withRenamedCopies } = await import("@/test-utils/renamed-copy-registry")
  return withRenamedCopies(await importOriginal(), copies)
})
vi.mock("@/lib/blocks/builder", async (importOriginal) => {
  const { withRenamedCopyMetadata } = await import("@/test-utils/renamed-copy-registry")
  return withRenamedCopyMetadata(await importOriginal())
})

const ctx = { locale: "en", defaultLocale: "en", pagePaths: {} }
/** The copies render with the shipped renderers, as a copied renderer would. */
const copyRegistry = {
  ...BLOCK_COMPONENTS,
  "hero-copy": BLOCK_COMPONENTS["hero"],
  "rich-text-copy": BLOCK_COMPONENTS["rich-text"],
} as BlockRendererRegistry
const headingDoc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text }],
      },
    ],
  })
function sample(type: "hero-copy" | "rich-text-copy", id: string) {
  return { ...createSampleBlock(type as registry.BlockType), id } as registry.Block
}
function renderList(blocks: registry.Block[]) {
  const outline = resolvePageOutline({ blocks, locale: "en", mode: "section" })
  const root = document.createElement("div")
  root.innerHTML = renderToStaticMarkup(
    <BlockList blocks={blocks} outline={outline} ctx={ctx} registry={copyRegistry} />
  )
  return { outline, root }
}

describe("S1 page outline", () => {
  // The derivation sits in the part page-outline.node.test.ts keeps identical
  // in the starter copy, so this proves both files.
  test("a copy derives the same outline as the shipped block", () => {
    const derive = deriveOutlineDescriptor
    expect(derive(copies["hero-copy"])).toEqual(derive(heroDef))
    expect(derive(copies["rich-text-copy"])).toEqual(derive(richTextDef))
    // A plain body is emitted with its profile.
    expect(derive(copies["rich-text-copy"])).toEqual({
      opensPage: false,
      blockTitle: "primary.heading",
      fields: {
        "primary.heading": {},
        "primary.body": { parent: "primary.heading", kind: "body", profile: "full" },
      },
    })
  })

  test("the title is h2 and body headings sit one level below it", () => {
    const hero = sample("hero-copy", "hero")
    const titled = sample("rich-text-copy", "titled")
    Reflect.set(titled.primary, "body", headingDoc("Under the title"))
    const body = sample("rich-text-copy", "body")
    Reflect.deleteProperty(body.primary, "heading")
    Reflect.set(body.primary, "body", headingDoc("Plain body"))
    const { outline, root } = renderList([hero, titled, body])
    expect(fieldHeadingLevel(outline.fieldsByBlockId.titled, "primary.body")).toBe(3)
    expect(fieldHeadingLevel(outline.fieldsByBlockId.body, "primary.body")).toBe(2)
    expect(
      [...root.querySelectorAll("h1,h2,h3,h4")].map(
        (heading) => `${heading.tagName} ${heading.textContent?.trim()}`
      )
    ).toEqual([
      "H2 Your morning starts here",
      "H2 A clear place to start",
      "H3 Under the title",
      "H2 Plain body",
    ])
  })
})

describe("S2 region names", () => {
  test("two same-title copies get distinct region names", () => {
    const { root } = renderList([
      sample("hero-copy", "first"),
      sample("hero-copy", "second"),
      { ...createSampleBlock("hero"), id: "shipped" } as registry.Block,
    ])
    expect(
      [...root.querySelectorAll("section")].map((region) =>
        region.getAttribute("aria-label")
      )
    ).toEqual([
      "Your morning starts here 1",
      "Your morning starts here 2",
      "Your morning starts here 3",
    ])
  })
})

describe("S4 simulator locale samples", () => {
  test("renamed copies take each locale from their own definition", () => {
    const shipped = copies["hero-copy"].localizedSample
    Reflect.set(copies["hero-copy"], "localizedSample", { fr: { eyebrow: "Nous recrutons !" } })
    try {
      const fields = sampleFields(sample("hero-copy", "sim"))
      const english = buildSamplePresets("hero-copy", fields, "en").default
      const french = buildSamplePresets("hero-copy", fields, "fr").default
      expect(english["primary.eyebrow"]).toBe("We're hiring!")
      expect(french["primary.eyebrow"]).toBe("Nous recrutons !")
      for (const values of [english, french])
        for (const [path, value] of Object.entries(values))
          expect(validSampleValue(fields.find(f => f.path === path)!, value)).toBe(true)
    } finally {
      Reflect.set(copies["hero-copy"], "localizedSample", shipped)
    }
    const fields = sampleFields(sample("rich-text-copy", "sim"))
    const french = buildSamplePresets("rich-text-copy", fields, "fr").default
    expect(Object.keys(french)).toEqual(["primary.heading", "primary.body"])
    expect(french["primary.heading"]).toContain("Un point de départ clair")
  })
})

describe("S5 Markdown import", () => {
  const body = JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Imported" }] }],
  })
  test("with only the owner's Rich text copy installed, the import targets it and writes the body", () => {
    expect(markdownImportTarget(["hero-copy", "rich-text-copy"], [])).toBe(
      "rich-text-copy"
    )
    const block = markdownImportBlock("rich-text-copy", body)
    expect(block).toMatchObject({
      type: "rich-text-copy",
      enabled: true,
      primary: { body },
    })
    expect(validate(registry.installedBlockValidator, block)).toBe(true)
  })
  test("an archived copy or an unknown archive state gives no target", () => {
    expect(markdownImportTarget(["rich-text-copy"], ["rich-text-copy"])).toBeUndefined()
    expect(markdownImportTarget(["rich-text-copy"], undefined)).toBeUndefined()
    expect(markdownImportTarget(["hero-copy"], [])).toBeUndefined()
  })
})

describe("S7 picker picture", () => {
  const icon = readBlockMetadata("hero-copy")!.icon
  test("the copy's picture comes from the thumbnail path", () => {
    const { container } = render(
      <div className="relative">
        <BlockPickerPicture type="hero-copy" icon={icon} />
      </div>
    )
    const src = new URL(container.querySelector("img")!.src).pathname
    expect(src).toBe(thumbnailUrl("hero-copy"))
    expect(src).toBe(RENAMED_COPY_THUMBNAILS["hero-copy"])
  })
  test.each([
    ["en", "No preview image yet"],
    ["fr", "Aucune image d’aperçu pour le moment"],
  ] as const)("a missing picture file shows the empty picture (%s)", (locale, text) => {
    const { container } = render(
      <div className="relative">
        <BlockPickerPicture type="hero-copy" icon={icon} />
      </div>,
      { locale }
    )
    fireEvent.error(container.querySelector("img")!)
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByText(text)).toBeTruthy()
  })
})
