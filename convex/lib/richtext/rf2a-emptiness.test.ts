import { describe, expect, test } from "vitest"
import { isRichTextEmpty } from "./emptiness"
import { isPrimitiveValueEmpty, richText } from "../blocks/primitives"
import { fieldHasContent } from "@/components/admin/fields/field-utils"

describe("shared rich-text emptiness", () => {
  test.each([
    [undefined, true],
    ["  ", true],
    ['{"type":"doc","content":[]}', true],
    [
      '{"type":"doc","content":[{"type":"paragraph"},{"type":"heading","attrs":{"level":2}}]}',
      true,
    ],
    [
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"hardBreak"}]}]}',
      true,
    ],
    [
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"visible"}]}]}',
      false,
    ],
    [
      '{"type":"doc","content":[{"type":"image","attrs":{"src":"/x.png"}}]}',
      false,
    ],
    ['{"type":"doc","content":[{"type":"horizontalRule"}]}', false],
    ['{"type":"doc","content":[{"type":"unknownNode"}]}', false],
    ['{"type":"doc","content":"malformed"}', false],
    ["<p>legacy</p>", false],
    ["{malformed", false],
  ] as Array<[unknown, boolean]>)(
    "classifies %s as empty=%s",
    (value, expected) => {
      expect(isRichTextEmpty(value)).toBe(expected)
    }
  )
  test("primitive and editor field predicates share the rich-text definition", () => {
    const emptyPara = '{"type":"doc","content":[{"type":"paragraph"}]}'
    const def = richText({ profile: "inline" })
    expect(isPrimitiveValueEmpty(def, emptyPara)).toBe(true)
    expect(fieldHasContent(emptyPara)).toBe(false)
    expect(fieldHasContent("legacy copy")).toBe(true)
  })
})

test("the shared image predicate preserves storage identity and treats only neutral images as empty", async () => {
  const { isPlaceholderImage, PLACEHOLDER_IMAGE_URL, image } = await import("../blocks/primitives")
  const placeholder = { url: PLACEHOLDER_IMAGE_URL, crop: { x: 0, y: 0, width: 100, height: 100 } }
  expect(isPlaceholderImage(placeholder)).toBe(true)
  expect(isPrimitiveValueEmpty(image(), placeholder)).toBe(true)
  expect(isPlaceholderImage({ ...placeholder, storageId: "stored-image" })).toBe(false)
  expect(isPlaceholderImage({ url: "/real.jpg" })).toBe(false)
  expect(isPlaceholderImage(undefined)).toBe(true)
})
