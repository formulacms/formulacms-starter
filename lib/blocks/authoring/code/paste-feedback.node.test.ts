import { expect, it } from "vitest"
import { checkBlockName } from "./paste-feedback"

it("makes a code name without broken words from a name with accents", () => {
  for (const [label, type] of [["Questions fréquentes", "questions-frequentes"], ["Équipe", "equipe"], ["Über uns", "uber-uns"],
    ["Cafe\u0301", "cafe"], ["お知らせ", "section"], ["Hero 2", "hero-2"], ["料金 2", "section-2"], ["Цены 2", "section-2"], ["الأسعار 2", "section-2"]])
    expect(checkBlockName(label!)).toEqual({ label, type })
})

// Convex cannot push a file with a longer name. Each letter of the second name is a word of its own: e-e-e, in the file name eEE.
it("takes a name of 80 letters and a code name of 61, and refuses one letter more", () => {
  expect(checkBlockName(`${"é".repeat(61)} `)).toEqual({ label: "é".repeat(61), type: "e".repeat(61) })
  expect(checkBlockName("a".repeat(62))).toEqual({ reason: "Invalid block operation: code name must be 61 characters or less",
    reasonInfo: { key: "code.nameLimit", values: { limit: 61 } } })
  expect(checkBlockName(`Plans ${"お".repeat(74)}`)).toEqual({ label: `Plans ${"お".repeat(74)}`, type: "plans" })
  expect(checkBlockName(`Plans ${"お".repeat(75)}`)).toEqual({ reason: "Invalid block operation: label must be 80 characters or less",
    reasonInfo: { key: "code.labelLimit", values: { limit: 80 } } })
})
