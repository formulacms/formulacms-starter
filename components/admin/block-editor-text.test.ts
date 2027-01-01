import { expect, test, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import { blockIdsIn } from "@/convex/lib/blocks/identity"
import { EMPTY_SENTENCE } from "@/convex/lib/blocks/primitives"
import { fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import { mergeBlockText, withOwnConsents } from "./block-editor-text"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { fixtureTicksDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [fixtureTicksDef.type]: fixtureTicksDef } })
})

test("the sentence of a consent never comes along from another language, and the one this language has stays", () => {
  const ticks = (id: string, termsLabel: string, newsLabel = "News") => ({ id, type: fixtureTicksDef.type, enabled: true, primary: { newsLabel, termsLabel, sendText: "Send" } }) as unknown as Block
  const other = { id: "h", type: "other", enabled: true, primary: {} } as unknown as Block
  const sentences = (blocks: Block[]) => blocks.map((one) => (one.primary as { termsLabel?: string }).termsLabel)
  const english = [ticks("a", sentenceOf("I agree")), other, ticks("c", sentenceOf("I accept"))], french = sentenceOf("J’accepte"), rules = sentenceOf("J’accepte le règlement")
  expect(sentences(withOwnConsents(english))).toEqual([EMPTY_SENTENCE, undefined, EMPTY_SENTENCE])
  const here = [ticks("a--fr", french), ticks("c--fr", rules)]
  expect(sentences(withOwnConsents(english, here))).toEqual([french, undefined, rules])
  // The same block twice: the first one goes in English, or they change places, and the other one keeps its own sentence.
  expect(sentences(withOwnConsents(english.slice(1), here))).toEqual([undefined, rules])
  expect(sentences(withOwnConsents(english.toReversed(), here))).toEqual([rules, undefined, french])
  // A block that was made in this language is no block of the other one, wherever it stands.
  expect(sentences(withOwnConsents(english, [other, ticks("x", french)]))).toEqual([EMPTY_SENTENCE, undefined, EMPTY_SENTENCE])
  // One block filled from another language: the sentence stays when that is the same block. AI that writes the whole block leaves it.
  const filled = (id: string, mode: "copy" | "translate" | "write") => mergeBlockText(ticks(id, french, "Nouvelles"), english[0]!, fixtureTicksDef.primary, mode).primary
  for (const mode of ["copy", "translate"] as const) {
    expect(filled("a--fr", mode)).toMatchObject({ newsLabel: "News", termsLabel: french })
    expect(filled("x", mode)).toMatchObject({ newsLabel: "News", termsLabel: EMPTY_SENTENCE })
  }
  expect(filled("x", "write")).toMatchObject({ newsLabel: "News", termsLabel: french })
  // Each copy says which block it was, also a copy of a copy, and no two blocks of a page have one identifier.
  expect(blockIdsIn([{ id: "a" }, { id: "c--en" }], "pt-BR")).toEqual(["a--pt-BR", "c--pt-BR"])
  const twice = blockIdsIn([{ id: "a" }, { id: "a--de" }, {}], "fr")
  expect([twice[0], new Set(twice).size]).toEqual(["a--fr", 3])
})
