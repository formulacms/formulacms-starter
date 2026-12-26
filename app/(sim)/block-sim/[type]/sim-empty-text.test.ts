import { expect, test } from "vitest"
import { retainSampleText, readSampleStorage, type SampleField } from "./sim-sample-state"
import { initialTweakState, reducer } from "./visual-tweak-reducer"
const doc = (text?: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }] })
const fields: SampleField[] = [
  { path: "primary.eyebrow", contract: "plain", value: "Saved" },
  { path: "primary.body", contract: "full", value: doc("Saved body") },
  { path: "primary.heading", contract: "title", value: doc("Saved heading") },
]
test.each(fields)("H5 $path restores session-start draft for empty and whitespace", (field) => {
  const draft = field.contract === "plain" ? "Unsaved draft" : doc("Brouillon")
  for (const empty of field.contract === "plain" ? ["", " \n\t"] : [doc(), doc("  "), JSON.stringify({type:"doc",content:[{type:"paragraph"},{type:"paragraph"}]})]) {
    expect(retainSampleText(field, empty, draft)).toBe(draft)
    expect(retainSampleText(field, empty)).toBe(field.value)
  }
  expect(retainSampleText(field, draft)).toBe(draft)
})
test("R1 owner 2026-12-06: a repaired legacy sample retains its latest text on clear", () => {
  for (const field of fields) {
    const empty = field.contract === "plain" ? "" : doc()
    expect(retainSampleText({ ...field, value: empty }, empty, field.value)).toBe(field.value)
    expect(retainSampleText({ ...field, value: empty }, empty)).toBe(empty)
  }
})
test("H5 storage drops only empty protected entries and retains a real sibling", () => {
  const stored = { "primary.eyebrow": " ", "primary.body": doc("Real draft") }
  const storage = { getItem: () => JSON.stringify(stored) }
  expect(readSampleStorage(storage, "key", fields)).toEqual({ "primary.body": doc("Real draft") })
  expect(readSampleStorage({ getItem: () => JSON.stringify({ "primary.body": doc() }) }, "key", fields)).toEqual({})
  for (const empty of ["", " \n\t", doc(), doc("  ")])
    expect(readSampleStorage({getItem: () => JSON.stringify({"primary.body":empty,"primary.eyebrow":"Real sibling"})}, "key", fields)).toEqual({"primary.eyebrow":"Real sibling"})
})
test("H5 returning empty text cleans every undo group without dead steps or losing earlier edits", () => {
  const field = fields[0]!
  let state = reducer(initialTweakState, { kind: "samplePresets", scope: "en", defaults: {default:{[field.path]:field.value}}, stored: {} })
  state = reducer(state, { kind: "sample", path:field.path, value:"Draft", selection:null, field, group:"earlier" })
  state = reducer(state, { kind:"closeGroup" })
  const past = state.past.length
  for (const value of ["", " "]) {
    state = reducer(state, { kind:"sample", path:field.path, value, selection:null, field, group:"empty" })
    state = reducer(state, { kind:"closeGroup" })
  }
  state = reducer(state, {kind:"sampleRestore", field, value:"Draft"})
  expect(state.samples.default[field.path]).toBe("Draft")
  expect(state.past).toHaveLength(past)
  state = reducer(state, { kind:"undo" })
  expect(state.samples.default[field.path]).toBe(field.value)
  state = reducer(state, { kind:"redo" })
  expect(state.samples.default[field.path]).toBe("Draft")
})

test("H5 native Undo before leaving also removes the empty Redo snapshot", () => {
  const field=fields[0]!
  let state=reducer(initialTweakState,{kind:"samplePresets",scope:"en",defaults:{default:{[field.path]:field.value}},stored:{}})
  state=reducer(state,{kind:"sample",path:field.path,value:"",selection:null,field,group:"typing"})
  state=reducer(state,{kind:"undo"})
  expect(state.future).toHaveLength(1)
  state=reducer(state,{kind:"sampleRestore",field,value:field.value})
  expect(state.future).toHaveLength(0)
  expect(state.past).toHaveLength(0)
  expect(reducer(state,{kind:"redo"}).samples.default[field.path]).toBe(field.value)
})
