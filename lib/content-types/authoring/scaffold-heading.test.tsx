import type { Id } from "@/convex/_generated/dataModel"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { v } from "convex/values"
import { beforeAll, describe, expect, test } from "vitest"
import * as primitives from "@/convex/lib/blocks/primitives"
import * as perLanguageFields from "@/convex/lib/contentTypes/perLanguageFields"
import * as exposure from "@/convex/lib/contentTypes/exposure"
import type { ContentTypeDescriptor } from "@/convex/lib/contentTypes/types"
import {
  readPageHeading,
  writePageHeading,
} from "@/convex/lib/contentTypes/pageHeading"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import {
  readBlockPresentationCatalog,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentations"
import { INSTALLED_BLOCK_TYPES, readBlockDefinition, type Block } from "@/convex/lib/blocks"
import * as blockList from "@/components/blocks/block-list"
import * as outline from "@/lib/blocks/page-outline"
import { PageHeading } from "@/components/block-kit"
import { DefaultBlockBodyRenderer } from "@/components/blocks/_shared/default-block-body"
import type { BlockBodyRendererProps } from "@/components/content-types/types"
import { scaffoldContentType } from "./scaffold"
import { parseContentTypeSpecJson } from "./spec"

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

const openerType = INSTALLED_BLOCK_TYPES.find((type) => readBlockDefinition(type)?.opensPage)
let catalog: BlockPresentationCatalog
beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
})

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
          const generated = scaffoldContentType(spec)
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
            ? load<{ EventRenderer: ComponentType<Record<string, unknown>> }>(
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
          const opener = openerType ? {
            ...createSampleBlock(openerType),
            id: "opener",
          } : undefined
          const section = {
            ...createSampleBlock("rich-text-body"),
            id: "section",
          }
          const scenarios: { blocks: Block[]; uninstalled?: boolean }[] =
            renderer === "pure-form"
              ? [{ blocks: [] }]
              : !opener
                ? [{ blocks: [] }, { blocks: [section] }, { blocks: [{ ...section, enabled: false }] }]
              : [
                  { blocks: [] },
                  { blocks: [opener, section] },
                  { blocks: [section, opener] },
                  {
                    blocks: [
                      { ...opener, enabled: false },
                      { ...section, enabled: false },
                    ],
                  },
                  { blocks: [opener, section], uninstalled: true },
                ]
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
              bylines: [],
              ctx: {
                locale,
                defaultLocale: "en",
                pagePaths: {},
                ...(scenario.uninstalled
                  ? {
                      presentationCatalog: {
                        ...catalog,
                        installedTypes: catalog.installedTypes.filter(
                          (type) => type !== openerType
                        ),
                      },
                    }
                  : {}),
              },
            }
            const html = renderToStaticMarkup(
              GeneratedRenderer
                ? createElement(GeneratedRenderer, {
                    ...props,
                    page: { ...props.page, pageType: "event" },
                  })
                : createElement(DefaultBlockBodyRenderer, props)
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
