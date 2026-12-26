import { vi } from "vitest"
import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { expect, test } from "vitest"
import { getSchema } from "@tiptap/core"
import { Node as PMNode } from "@tiptap/pm/model"
import { createSampleBlock } from "@/lib/blocks/sample"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { sampleFields, type SampleField } from "./sim-sample-state"
import { initialTweakState, reducer } from "./visual-tweak-reducer"

const fields = [
  sampleFields(createSampleBlock(bannerType)).find(
    (field) => field.contract === "plain"
  )!,
  sampleFields(createSampleBlock(formType)).find(
    (field) => field.path === "primary.submitLabel" && field.contract === "plain"
  )!,
  sampleFields(createSampleBlock(formType)).find(
    (field) => field.path === "primary.heading" && field.contract === "title"
  )!,
  sampleFields(createSampleBlock(articleType)).find(
    (field) => field.path === "primary.body"
  )!,
  // No shipped block has a basic field; the Hero description is inline.
  sampleFields(createSampleBlock(bannerType)).find(
    (field) =>
      field.path === "primary.description" && field.contract === "inline"
  )!,
]
function serializedSeed(field: SampleField): string {
  return field.contract === "plain"
    ? field.value
    : JSON.stringify(
        PMNode.fromJSON(
          getSchema(extensionsForContract(field.contract)),
          JSON.parse(field.value)
        ).toJSON(),
        null,
        2
      )
}
function changed(field: SampleField): string {
  return field.contract === "plain"
    ? `${field.value} Final`
    : field.value.replace(/"text":"([^"]+)"/, '"text":"$1 Final"')
}
for (const profileRow of fields) {
  test.each([profileRow])("$contract $path effective seed flush preserves redo across sparse undo/reset/preset", blockProfile([]),
    (field) => {
      expect(field).toBeDefined()
      const action = (value: string) => ({
        kind: "sample" as const,
        path: field.path,
        value,
        field,
        selection: { path: field.path, from: 2, to: 2 },
        group: "editor",
      })
      for (const sparse of ["initial", "preset"]) {
        let state =
          sparse === "preset"
            ? reducer(initialTweakState, { kind: "preset", key: "other" })
            : initialTweakState
        state = reducer(state, action(changed(field)))
        state = reducer(state, action(changed(field))) // mandatory unchanged flush
        state = reducer(state, { kind: "undo" })
        expect(state.samples[state.preset]?.[field.path]).toBeUndefined()
        const before = [
          state.past.length,
          state.future.length,
          state.reapplyNonce,
        ]
        state = reducer(state, action(serializedSeed(field)))
        expect([
          state.past.length,
          state.future.length,
          state.reapplyNonce,
        ]).toEqual(before)
        expect(state.selection?.from).toBe(2)
        state = reducer(state, { kind: "redo" })
        expect(state.samples[state.preset][field.path]).toBe(changed(field))
        state = reducer(state, { kind: "undo" })
        state = reducer(
          state,
          action(changed(field).replace("Final", "Actual new edit"))
        )
        expect(state.future).toHaveLength(0)
      }
    }
  )
}
test("canonical comparison preserves meaningful marks and body structure", blockProfile([]), () => {
  const field = fields[3]
  const action = (value: string) => ({
    kind: "sample" as const,
    path: field.path,
    value,
    field,
    selection: null,
  })
  let state = reducer(initialTweakState, action(field.value))
  expect(state.past).toHaveLength(0)
  const marked = JSON.parse(field.value)
  marked.content[0].content[0].marks = [{ type: "bold" }]
  state = reducer(state, action(JSON.stringify(marked)))
  expect(state.past).toHaveLength(1)
  const list = {
    type: "doc",
    content: [
      {
        type: "orderedList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "List" }] },
            ],
          },
        ],
      },
    ],
  }
  state = reducer(state, action(JSON.stringify(list)))
  const count = state.past.length
  state = reducer(
    state,
    action(
      JSON.stringify(
        {
          ...list,
          content: [{ ...list.content[0], attrs: { start: 1, type: null } }],
        },
        null,
        2
      )
    )
  )
  expect(state.past).toHaveLength(count)
  state = reducer(
    state,
    action(
      JSON.stringify({
        ...list,
        content: [{ ...list.content[0], attrs: { start: 2 } }],
      })
    )
  )
  expect(state.past).toHaveLength(count + 1)
})
