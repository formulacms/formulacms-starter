import type { Id } from "@/convex/_generated/dataModel"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { v } from "convex/values"
import { describe, expect, test, vi } from "vitest"
import * as primitives from "@/convex/lib/blocks/primitives"
import * as perLanguageFields from "@/convex/lib/contentTypes/perLanguageFields"
import * as exposure from "@/convex/lib/contentTypes/exposure"
import type { ContentTypeDescriptor } from "@/convex/lib/contentTypes/types"
import {
  readPageHeading,
  writePageHeading,
} from "@/convex/lib/contentTypes/pageHeading"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import type { Block } from "@/convex/lib/blocks"
import * as blockList from "@/components/blocks/block-list"
import * as outline from "@/lib/blocks/page-outline"
import { bindBlockFields, PageHeading, RichText } from "@/components/block-kit"
import { BLOCK_COMPONENTS } from "@/components/blocks/block-registry"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { libraryRoot } from "@/test-utils/fixture-place"
import { asFixtureProse, fixtureProseDef, fixtureProseType } from "@/test-utils/fixture-blocks"
import { DefaultBlockBodyRenderer } from "@/components/blocks/_shared/default-block-body"
import type { BlockBodyRendererProps } from "@/components/content-types/types"
import { scaffoldContentType } from "./scaffold"
import { parseContentTypeSpecJson } from "./spec"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

Reflect.set(BLOCK_COMPONENTS, fixtureProseType, (block: Block, ctx: BlockRenderContext) => {
  const fields = bindBlockFields(fixtureProseDef, asFixtureProse(block))
  return (
    <section>
      <RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />
      <RichText fields={fields} fieldPath="primary.body" ctx={ctx} />
    </section>
  )
})

function sampleSpec(overrides: Record<string, unknown> = {}) {
  return parseContentTypeSpecJson(
    JSON.stringify({
      type: "event",
      labels: {
        en: { singular: "Event", plural: "Events" },
        fr: { singular: "Événement", plural: "Événements" },
      },
      routing: { pathPrefix: "events" },
      renderer: "custom",
      capabilities: {
        blockBody: true,
        revisions: true,
        scheduling: true,
        presence: true,
        requiresBodyContent: false,
      },
      sharedFields: {},
      localizedFields: {},
      referenceCard: { title: { scope: "localized", field: "title" } },
      ...overrides,
    })
  )
}

// Same in-memory compiler/injection seam as the block factory's verify tests.
// https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API
function load<T>(source: string, modules: Record<string, unknown>): T {
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.React,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: "generated.tsx",
    reportDiagnostics: true,
  })
  expect(compiled.diagnostics ?? []).toEqual([])
  const exported = {}
  new Function("React", "require", "exports", compiled.outputText)(
    { createElement },
    (id: string) => {
      if (!(id in modules))
        throw new Error(`Unexpected generated import: ${id}`)
      return modules[id]
    },
    exported
  )
  return exported as T
}

describe("factory page-owned Heading", () => {
  test("defaults routable specs and derives descriptor fields from the shared declaration", () => {
    const spec = sampleSpec()
    const generated = scaffoldContentType(spec)
    expect(spec.capabilities.pageHeading).toBe(true)
    expect(spec.localizedFields.title).toEqual({ kind: "text", public: true })
    expect(spec.localizedFields.metaTitle).toEqual({
      kind: "text",
      optional: true,
      public: true,
    })
    expect(spec.localizedFields).not.toHaveProperty("heading")
    expect(generated.descriptorSource).toContain("...pageHeadingFields")
    expect(generated.descriptorSource).not.toContain("heading: richText(")
    expect(generated.manifestEntry.localizedFieldKeys).toEqual([
      ...Object.keys(perLanguageFields.pageHeadingFields),
      ...Object.keys(spec.localizedFields),
    ])
  })

  test("keeps non-routable types on their plain-title contract", () => {
    const spec = sampleSpec({
      routing: undefined,
      localizedFields: { title: { kind: "text", public: true } },
    })
    expect(spec.capabilities.pageHeading).toBe(false)
    expect(scaffoldContentType(spec).descriptorSource).not.toContain(
      "pageHeadingFields"
    )
  })

  test("refuses a hand-listed Heading and a non-text browser Title", () => {
    expect(() =>
      sampleSpec({
        localizedFields: { heading: { kind: "text", public: true } },
      })
    ).toThrow(/heading/)
    expect(() =>
      sampleSpec({
        localizedFields: { metaTitle: { kind: "image", public: true } },
      })
    ).toThrow(/metaTitle must be a text field/)
  })

  describe.each(["custom", "default", "pure-form"] as const)(
    "%s renderer",
    (renderer) => {
      test.each(["en", "fr"])(
        "renders exactly one h1 equal to Heading in %s",
        (locale) => {
          const spec = sampleSpec({
            renderer: renderer === "default" ? undefined : "custom",
            ...(renderer === "pure-form"
              ? {
                  capabilities: {
                    blockBody: false,
                    revisions: true,
                    scheduling: false,
                    presence: true,
                    requiresBodyContent: false,
                  },
                }
              : {}),
          })
          const generated = scaffoldContentType(spec, libraryRoot())
          const { eventContentType: descriptor } = load<{
            eventContentType: ContentTypeDescriptor
          }>(generated.descriptorSource, {
            "convex/values": { v },
            "../blocks/primitives": primitives,
            "./perLanguageFields": perLanguageFields,
          })
          expect(descriptor.localizedFields.heading).toBe(
            perLanguageFields.pageHeadingFields.heading
          )
          expect(Object.keys(descriptor.localizedValidator.fields)).toEqual(
            generated.manifestEntry.localizedFieldKeys
          )
          const heading = JSON.stringify({
            type: "doc",
            content: [
              {
                type: "heading",
                attrs: { level: 2 },
                content: [
                  {
                    type: "text",
                    text: locale === "fr" ? "Votre matin " : "Your morning ",
                    marks: [{ type: "bold" }],
                  },
                  {
                    type: "text",
                    text: locale === "fr" ? "commence ici" : "starts here",
                    marks: [{ type: "strike" }],
                  },
                ],
              },
            ],
          })
          const localized = writePageHeading(descriptor, {
            heading,
            title: "Stale plain title",
            metaTitle: "Browser Title",
          })
          const card = descriptor.referenceCard(
            { _id: "sample" as Id<"pages">, pageType: "event", content: { [locale]: localized } } satisfies Parameters<
              typeof descriptor.referenceCard
            >[0],
            locale
          )
          expect(card.title).toBe(readPageHeading({ heading }))
          expect(localized.metaTitle).toBe("Browser Title")
          const GeneratedRenderer = generated.rendererSource
            ? load<{ EventRenderer: ComponentType<BlockBodyRendererProps> }>(
                generated.rendererSource,
                {
                  "@/components/blocks/block-list": blockList,
                  "@/lib/blocks/page-outline": outline,
                  "@/components/block-kit": { PageHeading },
                  "@/convex/lib/contentTypes/event": {
                    eventContentType: descriptor,
                  },
                  "@/convex/lib/contentTypes/exposure": exposure,
                }
              ).EventRenderer
            : null
          const section = {
            ...createSampleBlock(fixtureProseType),
            id: "section",
          }
          const scenarios: { blocks: Block[] }[] =
            renderer === "pure-form"
              ? [{ blocks: [] }]
              : [{ blocks: [] }, { blocks: [section] }, { blocks: [{ ...section, enabled: false }] }]
          if (typeof localized.title !== "string" || typeof localized.heading !== "string")
            throw new Error("Expected the writer's typed Heading and plain title")
          for (const scenario of scenarios) {
            const content = {
              ...localized,
              title: localized.title,
              heading: localized.heading,
              blocks: scenario.blocks,
            }
            const props: BlockBodyRendererProps = {
              page: {
                _id: "generated-fixture" as Id<"pages">,
                pageType: "page",
                updatedAt: 0,
                content: { [locale]: content },
              },
              content,
              blocks: scenario.blocks,
              locale,
              renderLocale: locale,
              defaultLocale: "en",
              ctx: {
                locale,
                defaultLocale: "en",
                pagePaths: {},
              },
            }
            const html = renderToStaticMarkup(
              createElement(GeneratedRenderer ?? DefaultBlockBodyRenderer, {
                ...props,
                page: { ...props.page, pageType: "event" as "page" },
              })
            )
            const doc = new DOMParser().parseFromString(html, "text/html")
            const headings = doc.querySelectorAll("h1")
            expect(headings, JSON.stringify(scenario)).toHaveLength(1)
            expect(headings[0].textContent).toBe(readPageHeading({ heading }))
            expect(headings[0].querySelector("s")?.textContent).toBe(
              locale === "fr" ? "commence ici" : "starts here"
            )
          }
        }
      )
    }
  )

})
