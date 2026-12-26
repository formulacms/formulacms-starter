import { renderToStaticMarkup } from "react-dom/server"
import { fireEvent, screen } from "@testing-library/react"
import { validate } from "convex-helpers/validators"
import { describe, expect, test, vi } from "vitest"
import * as registry from "@/convex/lib/blocks"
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
import { LayoutGrid } from "lucide-react"
import { blockProfile } from "@/test-utils/block-profile"
import { thumbnailUrl } from "@/lib/blocks/thumbnails"
import { render } from "@/test-utils/admin-i18n"
import { RENAMED_COPY_SOURCES, RENAMED_COPY_THUMBNAILS } from "@/test-utils/renamed-copy-registry"
import {
  deriveOutlineDescriptor,
  resolvePageOutline,
} from "./page-outline"

// Owner-style copies `hero-copy` and `rich-text-copy`, installed like any block.
const copies = await vi.hoisted(async () => {
  const { loadRenamedCopyDefs } = await import("@/test-utils/renamed-copy-registry")
  return loadRenamedCopyDefs()
})
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withRenamedCopies } = await import("@/test-utils/renamed-copy-registry")
  const { fixtureProseDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  // A text block that the site owner made, which takes imported Markdown too.
  const prose = { ...fixtureProseDef, markdownImport: { bodyField: "primary.body" } }
  return withRenamedCopies(withFixtureBlocks(await importOriginal(), { definitions: { [prose.type]: prose } }), copies)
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
  for (const [type, source] of Object.entries(RENAMED_COPY_SOURCES))
    test(`${type} derives the same outline as the shipped block`, blockProfile([source]), () => {
      expect(deriveOutlineDescriptor(copies[type as keyof typeof copies])).toEqual(
        deriveOutlineDescriptor(registry.readBlockDefinition(source))
      )
    })
  test("a plain body is emitted with its profile", blockProfile(["rich-text"]), () => {
    expect(deriveOutlineDescriptor(copies["rich-text-copy"])).toEqual({
      blockTitle: "primary.heading",
      fields: {
        "primary.heading": { level: 2 },
        "primary.body": { kind: "body", profile: "full" },
      },
    })
  })

  const headings = (blocks: registry.Block[]) =>
    [...renderList(blocks).root.querySelectorAll("h1,h2,h3,h4")].map(
      (heading) => `${heading.tagName} ${heading.textContent?.trim()}`
    )
  test("the title of the Hero copy has its saved level", blockProfile(["hero"]), () => {
    expect(headings([sample("hero-copy", "hero")])).toEqual(["H1 Your morning starts here"])
  })
  test("the title and the body headings of the Rich text copy have their saved levels", blockProfile(["rich-text"]), () => {
    const titled = sample("rich-text-copy", "titled")
    Reflect.set(titled.primary, "body", headingDoc("Under the title"))
    const body = sample("rich-text-copy", "body")
    Reflect.deleteProperty(body.primary, "heading")
    Reflect.set(body.primary, "body", headingDoc("Plain body"))
    expect(headings([titled, body])).toEqual([
      "H2 A clear place to start",
      "H2 Under the title",
      "H2 Plain body",
    ])
  })
})

describe("S2 region names", () => {
  test("each copy names its region with its own title", blockProfile(["hero"]), () => {
    const { root } = renderList([
      sample("hero-copy", "first"),
      sample("hero-copy", "second"),
      { ...createSampleBlock("hero"), id: "shipped" } as registry.Block,
    ])
    expect(
      [...root.querySelectorAll("section")].map((region) =>
        region.getAttribute("aria-labelledby")
      )
    ).toEqual([
      "first-heading",
      "second-heading",
      "shipped-heading",
    ])
  })
})

describe("S4 simulator locale samples", () => {
  test("renamed copies take each locale from their own definition", blockProfile(["hero"]), () => {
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
  })
  test("a renamed Rich text takes its French text from its own definition", blockProfile(["rich-text"]), () => {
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
  for (const [type, needs] of [["rich-text-copy", ["rich-text"]], ["fixture-prose", []]] as const) {
    test(`with only the owner's ${type} installed, the import targets it and writes the body`, blockProfile(needs), () => {
      expect(markdownImportTarget(["hero-copy", type], [])).toBe(type)
      const block = markdownImportBlock(type, body)
      expect(block).toMatchObject({ type, enabled: true, primary: { body } })
      expect(validate(registry.installedBlockValidator, block)).toBe(true)
    })
    test(`an archived ${type} or an unknown archive state gives no target`, blockProfile(needs), () => {
      expect(markdownImportTarget([type], [type])).toBeUndefined()
      expect(markdownImportTarget([type], undefined)).toBeUndefined()
      expect(markdownImportTarget(["hero-copy"], [])).toBeUndefined()
    })
  }
})

describe("S7 picker picture", () => {
  const icon = readBlockMetadata("hero-copy")?.icon ?? LayoutGrid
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
