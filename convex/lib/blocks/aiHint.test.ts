// Drift test for ADR-0014: every registered block descriptor must carry a
// non-empty `aiHint` — both the `purpose` line the page-level outline
// prompt advertises and the `fields` block the block-level Write appends to
// the user prompt. The *presence* of `aiHint` is enforced at the type level
// (required field on every descriptor); this test backstops *non-emptiness*,
// which TypeScript cannot check.
import { describe, expect, test } from "vitest"
import { blockDefs, REGISTERED_BLOCK_TYPES } from "./index"

describe("ADR-0014 — block descriptor aiHint", () => {
  for (const type of REGISTERED_BLOCK_TYPES) {
    test(`${type} has a non-empty aiHint.purpose`, () => {
      const hint = blockDefs[type].aiHint
      expect(hint.purpose.trim().length).toBeGreaterThan(0)
    })
    test(`${type} has a non-empty aiHint.fields`, () => {
      const hint = blockDefs[type].aiHint
      expect(hint.fields.trim().length).toBeGreaterThan(0)
    })
  }
})

test("openers use the page Heading without AI-owned title fields", () => {
  for (const def of Object.values(blockDefs)) {
    if (!("opensPage" in def) || !def.opensPage) continue
    expect(def.primary.config.fields).not.toHaveProperty("title")
    expect(def.aiHint.fields).not.toContain("[title]")
  }
})


test("O10/Q1/Q2: contact-form AI asks for only heading and thank-you message; Send label belongs to the owner", () => {
  const hint = blockDefs["contact-form"].aiHint
  expect(hint.purpose).toBe(
    "A short contact section: a heading over a form where visitors send their full name, email and message."
  )
  expect([...hint.fields.matchAll(/\[([a-zA-Z]+)\]/g)].map((match) => match[1])).toEqual([
    "heading", "thankYouMessage",
  ])
  expect([...hint.fields.matchAll(/\[\/([a-zA-Z]+)\]/g)].map((match) => match[1])).toEqual([
    "heading", "thankYouMessage",
  ])
})
