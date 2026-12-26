import { expect, it } from "vitest"
import type { CompareResult, LossId } from "./check-types"
import { notCopied } from "./not-copied"

/** One loss of an accepted answer. Its `expected` and `found` are working text for AI. */
const loss = (id: LossId, start: number, name?: string, silent = false): CompareResult["allowed"][number] =>
  ({ check: "lost", expected: `what "${id}" is`, found: "nothing: a block has none", place: { start, end: start + 1, line: 1 }, loss: id, silent, ...(name !== undefined && { name }) })

it("names each fact once, in the order of the paste, and nothing that is silent", () => {
  expect(notCopied(
    [{ key: "form", at: 50 }, { key: "form", at: 70 }, { key: "colour", value: "layer", at: 5 }, { key: "colour", value: "layer", at: 80 }, { key: "colour", value: "line", at: 81 }],
    [loss("row-difference", 60), loss("whole-card-link", 10), loss("whole-card-link", 20), loss("whole-card-link", 30), loss("whole-card-link", 40), loss("page-overlay", 1, "fixed", true),
      loss("hidden-words", 90), loss("hidden-part", 95)],
  )).toEqual([{ key: "colour", value: "layer" }, { key: "whole-card-link" }, { key: "form" }, { key: "row-difference" }, { key: "colour", value: "line" }, { key: "hidden-part" }])
})

it("a value is a short name to read: no address, no CSS, and none for a button without a name", () => {
  expect(notCopied([], [
    loss("script-button", 1, "Toggle  menu"), loss("script-button", 2, ""), loss("script-button", 3, "Open the list of all our tours to the islands"),
    loss("refused-class", 4, "md:hover:[clip-path:url(https://example.com/a.svg)]"), loss("refused-class", 5, "mask-[linear-gradient(red,blue)]"),
    loss("style-attribute", 6, "background-image: url('https://example.com/a.png;b'); color: red"),
  ])).toEqual([
    { key: "script-button", value: "Toggle menu" }, { key: "script-button" }, { key: "script-button", value: "Open the list of all our tours to the i…" },
    { key: "style", value: "clip-path" }, { key: "style", value: "mask" }, { key: "style", value: "background-image" }, { key: "style", value: "color" },
  ])
})
