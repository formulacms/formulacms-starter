import dynamic from "next/dynamic"
import { createElement, Fragment, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { describe, expect, test, vi } from "vitest"
import { group, list, REGISTERED_BLOCK_TYPES, text, richText, type Block } from "@/convex/lib/blocks"
import { bindBlockFields, RichText, Text } from "@/components/block-kit"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { useLiveData } from "@/lib/site/live-data"
import { COVERAGE_EXCLUSIONS } from "./field-coverage"
import { coverageReport } from "./coverage-report"
import {
  checkBlockFieldCoverage,
  checkPresentationCoverage,
  verifyPreviewHosts,
} from "./verify-coverage"

// This file checks the blocks of the site as they are, also a Hero that the site owner changed.
vi.unmock("@/site/blocks/hero/descriptor")
vi.unmock("@/site/blocks/hero/renderer")
vi.unmock("@/site/blocks/rich-text/descriptor")
vi.unmock("@/site/blocks/rich-text/renderer")
vi.unmock("@/site/blocks/contact-form/descriptor")
vi.unmock("@/site/blocks/contact-form/renderer")

// Synthetic owner block: the build step must hold for blocks an owner writes,
// so these cases never depend on the shipped example catalog.
const def = {
  primary: group({
    eyebrow: text().optional(),
    heading: richText({ profile: "inline" }),
  }),
  items: list(group({ title: text() })),
}
const entry = {
  type: "owner-steps",
  presentation: "default",
  rendererSource: "components/blocks/owner-steps.tsx",
}
const seatsOf = makeFunctionReference<"query", Record<string, never>, number>("bookings:seatsOf")
const renderer = (
  options: {
    skipEyebrow?: boolean
    hideEyebrow?: boolean
    skipRows?: boolean
    throws?: boolean
  } = {}
) =>
  function renderOwnerSteps(block: Block, ctx: BlockRenderContext) {
    if (options.throws)
      throw new Error("Cannot read properties of undefined (reading 'map')")
    const fields = bindBlockFields(def, block)
    const rows = (block as unknown as { items: unknown[] }).items
    return createElement(
      "section",
      null,
      options.hideEyebrow
        ? null
        : options.skipEyebrow
          ? createElement(
              "p",
              null,
              (block as unknown as { primary: { eyebrow: string } }).primary
                .eyebrow
            )
          : createElement(Text, {
              fields,
              fieldPath: "primary.eyebrow" as never,
              ctx,
            }),
      createElement(RichText, {
        fields,
        fieldPath: "primary.heading" as never,
        ctx,
      }),
      rows.map((row, index) =>
        options.skipRows
          ? createElement(
              "span",
              { key: index },
              (row as { title: string }).title
            )
          : createElement(Text, {
              key: index,
              fields,
              fieldPath: `items[${index}].title` as never,
              ctx,
            })
      )
    )
  }

describe("block field coverage in pnpm build", () => {
  test("a block that binds every field passes", () => {
    const outcome = checkPresentationCoverage(entry, def, renderer())
    expect(outcome).toMatchObject({ outcome: "passed", fields: 4 })
    expect(coverageReport([outcome]).passed).toBe(true)
  })

  test("a field without its click marker fails and names the file, presentation, path and repair", () => {
    const outcome = checkPresentationCoverage(
      entry,
      def,
      renderer({ skipEyebrow: true })
    )
    expect(outcome.outcome).toBe("failed")
    const { passed, text } = coverageReport([outcome])
    expect(passed).toBe(false)
    expect(text).toContain(
      "Block field coverage failed: components/blocks/owner-steps.tsx (block owner-steps, presentation default)."
    )
    expect(text).toContain(
      "primary.eyebrow (text): has no click marker in the rendered block."
    )
    expect(text).toContain(
      'Bind it with <Text> fieldPath="primary.eyebrow" from @/components/block-kit, or wrap its element with ctx.previewField({ fieldPath: "primary.eyebrow", kind: "text", rendered }), then run pnpm build again.'
    )
    expect(text).toContain(
      'If this field is shown only for some values, the build sample hides it: add { path: "primary.eyebrow", status: "structural", reason } to the coverage list of the block definition, then run pnpm build again.'
    )
    expect(text).not.toContain("items[].title")
  })

  test("a structural exclusion clears a field the build sample hides", () => {
    const hidden = renderer({ hideEyebrow: true })
    expect(checkPresentationCoverage(entry, def, hidden).outcome).toBe("failed")
    const outcome = checkPresentationCoverage(entry, def, hidden, [
      ...COVERAGE_EXCLUSIONS,
      {
        type: "owner-steps",
        path: "primary.eyebrow",
        status: "structural",
        reason: "Shown only on the launch campaign.",
      },
    ])
    expect(outcome).toMatchObject({ outcome: "passed", fields: 3 })
  })

  test("a list field without its marker is reported once, with the row path", () => {
    const { text } = coverageReport([
      checkPresentationCoverage(entry, def, renderer({ skipRows: true })),
    ])
    expect(
      text.split("items[].title (text): has no click marker")
    ).toHaveLength(2)
    expect(text).toContain(
      'Bind it with <Text> fieldPath={`items[${index}].title`} from @/components/block-kit, or wrap its element with ctx.previewField({ fieldPath: `items[${index}].title`, kind: "text", rendered })'
    )
  })

  test("a renderer that throws refuses the coverage check", () => {
    const outcome = checkPresentationCoverage(
      entry,
      def,
      renderer({ throws: true })
    )
    expect(outcome).toMatchObject({
      outcome: "unverified",
      error: "Cannot read properties of undefined (reading 'map')",
    })
    const { passed, text } = coverageReport([outcome])
    expect(passed).toBe(false)
    expect(text).toContain(
      "Block field coverage unverified: components/blocks/owner-steps.tsx (block owner-steps, presentation default) could not render."
    )
    expect(text).toContain("Fix the error")
  })

  // `import L from "leaflet"` in a part reads `window` while the file loads.
  test("a part whose package needs the browser is told to load it there", () => {
    const wayOut = "load the package in the browser only: with next/dynamic and ssr: false, or with import() in useEffect. Then run pnpm build again."
    expect(coverageReport({ catalogError: "window is not defined" }).text).toContain(wayOut)
    expect(coverageReport([{ ...entry, outcome: "unverified", error: "document is not defined" }]).text).toContain(wayOut)
  })

  test("a field in a part that draws only in the browser is refused with the way out", () => {
    function MoveCards({ children }: { children?: ReactNode }) { return createElement("div", null, children) }
    const Shown = dynamic(async () => MoveCards, { ssr: false })
    const outcome = checkPresentationCoverage(entry, def, (block, ctx) => createElement(Shown, null, createElement(() => renderer()(block, ctx))))
    expect(outcome.outcome).toBe("failed")
    expect(coverageReport([outcome]).text).toContain("load only the library that way, not the part around the field")
  })

  test("renderers that cannot load leave the whole catalog unverified", () => {
    const { passed, text } = coverageReport({
      catalogError: "Cannot find module './promo'",
    })
    expect(passed).toBe(false)
    expect(text).toContain("unverified for the whole block catalog")
    expect(text).toContain("Cannot find module './promo'")
  })

  test("no block may skip coverage as a whole", () => {
    expect(
      COVERAGE_EXCLUSIONS.filter((exclusion) => exclusion.path === "*")
    ).toEqual([])
    const outcome = checkPresentationCoverage(entry, def, renderer(), [
      ...COVERAGE_EXCLUSIONS,
      { type: "owner-steps", path: "*", status: "legacy", reason: "Skip it." },
    ])
    expect(outcome.outcome).toBe("failed")
    expect(coverageReport([outcome]).text).toContain(
      "no block may skip field coverage as a whole"
    )
  })

  test("every registered presentation passes", async () => {
    const outcomes = await checkBlockFieldCoverage()
    expect(new Set(outcomes.map(({ type }) => type))).toEqual(new Set(REGISTERED_BLOCK_TYPES))
    for (const outcome of outcomes)
      expect([outcome.type, outcome.outcome]).toEqual([outcome.type, "passed"])
  })
})

// `pnpm build` draws every block without a backend: a part that reads the
// table of the owner must not stop it.
test.each([
  ["useLiveData", (query: typeof seatsOf) => useLiveData(query, {}, 12)],
  ["a direct useQuery", (query: typeof seatsOf) => useQuery(query, {})],
] as const)("the build check passes a block with a part that reads live data (%s)", (_name, read) => {
  const Seats = () => createElement("p", null, `Seats: ${read(seatsOf) ?? "…"}`)
  const draw = (block: Block, ctx: BlockRenderContext) =>
    createElement(Fragment, null, renderer()(block, ctx), createElement(Seats))
  expect(checkPresentationCoverage(entry, def, draw)).toMatchObject({ outcome: "passed" })
  expect(verifyPreviewHosts("owner-steps", { id: "a", type: "owner-steps", enabled: true, primary: {}, items: [] } as never, { hosts: [] }, draw)).toEqual([])
})
