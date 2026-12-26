import { describe, expect, test, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import { FIXTURE_BUTTONS_TYPE } from "@/test-utils/fixture-blocks"
import { flattenBlockContent } from "./flatten-content"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})

function block(note: string, second: string): Block {
  return {
    id: "example", type: FIXTURE_BUTTONS_TYPE, enabled: true,
    primary: { heading: "", note, second, image: { url: "", alt: "" } },
    items: [{ label: "" }],
  } as unknown as Block
}

describe("typed block target entries", () => {
  test("retains empty text, rich text, image and repeated leaves for outline reachability", () => {
    expect(flattenBlockContent(block("", ""))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "primary.note", text: "", kind: "text" }),
        expect.objectContaining({ path: "primary.second", text: "", kind: "text" }),
        expect.objectContaining({ path: "primary.heading", text: "", kind: "richText" }),
        expect.objectContaining({ path: "primary.image", text: "", kind: "image" }),
        expect.objectContaining({ path: "items[0].label", text: "", kind: "text" }),
      ])
    )
  })

  test("B770: the lines of a title do not join their words", () => {
    const heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [
      { type: "text", text: "Fresh bread" }, { type: "hardBreak" }, { type: "text", text: "every day" },
    ] }] })
    const target = block("", "")
    ;(target as unknown as { primary: Record<string, unknown> }).primary.heading = heading
    expect(flattenBlockContent(target).find(({ path }) => path === "primary.heading")?.text).toBe("Fresh bread every day")
  })

  test("duplicate values keep distinct typed paths", () => {
    expect(flattenBlockContent(block("We're hiring!", "We're hiring!"))
      .filter((entry) => entry.text === "We're hiring!")
      .map((entry) => entry.path)).toEqual(["primary.note", "primary.second"])
  })
})
