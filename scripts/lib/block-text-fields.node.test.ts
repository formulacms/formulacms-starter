import { describe, expect, test } from "vitest"
import { createRequire } from "node:module"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { sampleFields } from "@/app/(sim)/block-sim/[type]/sim-sample-state"
import {
  describeTextFields,
  absentSampleTextPaths,
  classifyMissingTextFields,
  drawnOptionPaths,
  drawnTextHosts,
  emptySampleTextPaths,
  sampleTextPaths,
} from "./block-text-fields"

const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string, options: { runScripts: "outside-only" }) => {
    window: { eval: (code: string) => unknown; close: () => void }
  }
}

describe("block text fields for the click check", () => {
  // The check's field 11 must be the simulator's field 11.
  test("lists every installed block's fields in the simulator's order", () => {
    for (const type of INSTALLED_BLOCK_TYPES) {
      const paths = sampleTextPaths(type)
      expect(paths.length, type).toBeGreaterThan(0)
      expect(paths, type).toEqual(
        sampleFields(createSampleBlock(type)).map((field) => field.path)
      )
    }
  })

  test("lets a block without text pass with a note", () => {
    expect(describeTextFields("image-band", [])).toEqual({
      note: "image-band: no text field to click; click checks skipped.",
    })
  })

  test("accepts all discovered text paths without a fixed cap", () => {
    const paths = Array.from({ length: 32 }, (_, index) => `items.${index}.label`)
    expect(describeTextFields("long-list", paths)).toEqual({})
  })
})

test("only empty normalized samples are absent without a DOM search", () => {
  expect(emptySampleTextPaths([
    { path: "empty", contract: "plain", value: " \n\t " },
    { path: "visible", contract: "plain", value: "  Visible  " },
    { path: "richEmpty", contract: "full", value: '{"type":"doc","content":[{"type":"paragraph"}]}' },
    { path: "richVisible", contract: "full", value: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hello"}]}]}' },
  ])).toEqual(["empty", "richEmpty"])
  const result = classifyMissingTextFields("fixture", ["richEmpty", "richVisible"], [], [
    { path: "richEmpty", reason: "bound" }, { path: "richVisible", reason: "bound" },
  ], emptySampleTextPaths([
    { path: "richEmpty", contract: "full", value: "" },
    { path: "richVisible", contract: "full", value: '{"type":"doc","content":[{"type":"text","text":"Hello"}]}' },
  ]))
  expect(result.notes).toHaveLength(1)
  expect(result.failures).toEqual(["fixture: text field richVisible has no clickable text host."])
})

test("missing first-render fields need a matching coverage proof", async () => {
  const { classifyMissingTextFields } = await import("./block-text-fields")
  const result = classifyMissingTextFields("fixture/default", ["primary.shown", "primary.proven", "primary.missing"], ["primary.shown"], [
    { path: "primary.proven", reason: "shown only after an action; coverage proves the binding" },
  ], ["primary.proven"])
  expect(result.notes).toEqual(["fixture/default primary.proven: shown only after an action; coverage proves the binding"])
  expect(result.failures).toEqual(["fixture/default: text field primary.missing has no clickable text host."])
})

test("visible first-render copy without a click host is refused even with a bound slot", async () => {
  const { classifyMissingTextFields } = await import("./block-text-fields")
  const proof = [{ path: "primary.successTitle", reason: "coverage proves the binding" }]
  expect(classifyMissingTextFields("contact-form/default", ["primary.successTitle"], [], proof, []).failures)
    .toEqual(["contact-form/default: text field primary.successTitle has no clickable text host."])
})

test("first-render absence checks the whole block, including unmarked copy", () => {
  const dom = new JSDOM('<main data-block-preview-root><p>Message sent</p></main>', { runScripts: "outside-only" })
  try {
    const check = dom.window.eval(`(${absentSampleTextPaths.toString()})`) as typeof absentSampleTextPaths
    const samples = [
      { path: "primary.successTitle", value: "Message sent" },
      { path: "primary.formError", value: "Something went wrong" },
      { path: "primary.empty", value: "" },
    ]
    const absent = check({ rootSelector: "[data-block-preview-root]", samples })
    expect(absent).toEqual(["primary.formError"])
    expect(check({ rootSelector: "#missing", samples })).toEqual([])
  } finally {
    dom.window.close()
  }
})

test.each([
  ["Greek final sigma", "<h2>ΤΕΛΟΣ</h2>", "ΤΕΛΟΣ"],
  ["lowercase Greek", "<h2>ΤΈΛΟΣ</h2>", "τέλος"],
  ["length-changing uppercase", "<h2>STRASSE</h2>", "Straße"],
])("visible %s copy refuses despite another host and proof", (_name, html, value) => {
  const dom = new JSDOM(`<main id="root">${html}<p data-sim-field="primary.formTitle">Other copy</p></main>`, { runScripts: "outside-only" })
  try {
    const check = dom.window.eval(`(${absentSampleTextPaths.toString()})`) as typeof absentSampleTextPaths
    const absent = check({ rootSelector: "#root", samples: [{ path: "primary.copy", value }] })
    const result = classifyMissingTextFields("fixture", ["primary.copy", "primary.formTitle"], ["primary.formTitle"], [{ path: "primary.copy", reason: "bound" }], absent)
    expect(result.notes).toEqual([])
    expect(result.failures).toEqual(["fixture: text field primary.copy has no clickable text host."])
  } finally { dom.window.close() }
})

test.each([
  ["unbroken", "<p>Message sent</p>", "Message sent"],
  ["line break", "<h2>Message<br>sent</h2>", "Message sent"],
  ["paragraphs", "<p>Message</p><p>sent</p>", "Message sent"],
  ["adjacent spans", "<span>Message</span><span>sent</span>", "Message sent"],
  ["placeholder", "<p>Try again in 5 minutes.</p>", "Try again in {minutes} minutes."],
  ["hidden", "<p hidden>Message sent</p>", "Message sent"],
])("visible or hidden %s copy refuses without a host despite proof", (_name, html, value) => {
  const dom = new JSDOM(`<main id="root">${html}</main>`, { runScripts: "outside-only" })
  try {
    const check = dom.window.eval(`(${absentSampleTextPaths.toString()})`) as typeof absentSampleTextPaths
    const absent = check({ rootSelector: "#root", samples: [{ path: "primary.copy", value }] })
    const result = classifyMissingTextFields("fixture", ["primary.copy"], [], [{ path: "primary.copy", reason: "bound" }], absent)
    expect(result.notes).toEqual([])
    expect(result.failures).toEqual(["fixture: text field primary.copy has no clickable text host."])
  } finally { dom.window.close() }
})

test("truly absent copy with a valid proof yields one note", () => {
  const dom = new JSDOM('<main id="root"><p>Other copy</p></main>', { runScripts: "outside-only" })
  try {
    const check = dom.window.eval(`(${absentSampleTextPaths.toString()})`) as typeof absentSampleTextPaths
    const absent = check({ rootSelector: "#root", samples: [{ path: "primary.copy", value: "Message sent" }] })
    expect(classifyMissingTextFields("fixture", ["primary.copy"], [], [{ path: "primary.copy", reason: "bound" }], absent))
      .toEqual({ notes: ["fixture primary.copy: bound"], failures: [] })
  } finally { dom.window.close() }
})

test("an input shows its words in itself, and an option only as a line of its list", () => {
  const dom = new JSDOM(`<main id="root">
    <label data-sim-field="primary.serviceLabel">Service</label><p data-sim-field="primary.blank"> </p>
    <input data-sim-field="primary.mailPlaceholder" placeholder="you@example.com"><textarea data-sim-field="primary.notePlaceholder" placeholder=" "></textarea>
    <select name="service" data-sim-field="primary.servicePlaceholder"><option value="">Choose one</option><option value="home">Home</option><option value="office">Shop</option></select>
    <select name="often" data-sim-field="primary.oftenPlaceholder"><option value="weekly">Weekly</option></select>
  </main>`, { runScripts: "outside-only" })
  try {
    const hosts = dom.window.eval(`(${drawnTextHosts.toString()})`) as typeof drawnTextHosts
    expect(hosts()).toEqual([
      { path: "primary.serviceLabel", input: false },
      { path: "primary.mailPlaceholder", input: true },
      { path: "primary.servicePlaceholder", input: true },
    ])
    const lists = dom.window.eval(`(${drawnOptionPaths.toString()})`) as typeof drawnOptionPaths
    const line = (name: string, value: string, words: string) => ({ path: `${name}.${value}`, name, value, words })
    const options = [line("service", "home", "Home"), line("service", "office", "Office"), line("service", "garden", "Garden"), line("often", "weekly", "Weekly"), line("asButtons", "yes", "Yes")]
    expect(lists({ rootSelector: "#root", options })).toEqual(["service.home", "often.weekly"])
  } finally { dom.window.close() }
})
