import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { group, image, text } from "@/convex/lib/blocks/primitives"
import { useSavedFields } from "./saved-fields"

const convex = vi.hoisted(() => ({ asked: undefined as unknown, answer: {} as object }))
vi.mock("@/components/admin/use-resilient-query", () => ({
  useResilientQuery: (_: unknown, args: unknown) => { convex.asked = args; return convex.answer },
}))
beforeEach(() => vi.stubEnv("NODE_ENV", "development"))
afterEach(() => vi.unstubAllEnvs())

const today = group({ heading: text(), photo: image() })
const withBackground = group({ heading: text(), photo: image(), background: image().optional() })
const shown = () => Object.keys(renderHook(() => useSavedFields("banner", withBackground)).result.current.config.fields as object)
const says = (blocks: object, status = "success") => ({ status, data: { contracts: JSON.stringify(blocks) } })

// A page editor is open while the Block editor adds the field: its screen has the field before Convex.
test("a photo field waits while Convex has the block without it, and then comes", () => {
  convex.answer = says({ banner: { primary: today } })
  expect(shown()).toEqual(["heading", "photo"])
  convex.answer = says({ banner: { primary: withBackground } })
  expect(shown()).toEqual(["heading", "photo", "background"])
})

test.each([
  ["the answer is not there yet", { status: "pending", data: undefined }],
  ["only an older answer is there", says({ banner: { primary: today } }, "pending")],
  ["Convex answers with an error", says({ banner: { primary: today } }, "error")],
  ["nobody is the owner", { status: "success", data: null }],
  ["Convex does not list the block", says({ hero: { primary: today } })],
])("all fields stay when %s", (_, answer) => {
  convex.answer = answer
  expect(shown()).toEqual(["heading", "photo", "background"])
})

test("a live site does not ask", () => {
  vi.stubEnv("NODE_ENV", "production")
  convex.answer = { status: "pending", data: undefined }
  expect(shown()).toEqual(["heading", "photo", "background"])
  expect(convex.asked).toBe("skip")
})
