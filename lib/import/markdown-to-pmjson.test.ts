import { describe, expect, test } from "vitest"
import { markdownToPmJson } from "./markdown-to-pmjson"

describe("markdownToPmJson", () => {
  // Pasted text and uploaded files both reach the converter with this shape.
  for (const [path, fallback] of [
    ["pasted", "Imported page"],
    ["uploaded file", "hello"],
  ] as const) {
    test(`heading-only Markdown (${path}) keeps the Heading and a valid body`, () => {
      const result = markdownToPmJson("# Hello", fallback)
      expect(result.title).toBe("Hello")
      expect(result.titleExtracted).toBe(true)
      expect(JSON.parse(result.body)).toEqual({
        type: "doc",
        content: [{ type: "paragraph" }],
      })
    })
  }

  test("Markdown with a body keeps the body after the Heading is extracted", () => {
    const body = JSON.parse(markdownToPmJson("# Hello\n\nBody text").body)
    expect(body.content).toHaveLength(1)
    expect(body.content[0].type).toBe("paragraph")
  })
})
