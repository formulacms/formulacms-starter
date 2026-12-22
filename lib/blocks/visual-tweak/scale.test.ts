import { describe, expect, it } from "vitest"
import { nextSignedSuffix } from "./scale"

describe("design-system spacing steps", () => {
  it("steps into the numeric ramp, never named neighbours", () => {
    expect(nextSignedSuffix("stack", "up", false)).toBe("5")
    expect(nextSignedSuffix("6", "up", true)).toBe("7")
    expect(nextSignedSuffix("section", "up", false)).toBe("20")
    expect(nextSignedSuffix("stack", "down", true)).toBe("3.5")
  })
})
