import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it } from "vitest"
import { comparisonSnapshotUrl, thumbnailUrl } from "./thumbnails"

describe("comparisonSnapshotUrl", () => {
  it("is a distinct artifact from the catalog thumbnail", blockProfile([]), () => {
    expect(thumbnailUrl("hero")).toBe("/block-sim/hero.png")
    expect(comparisonSnapshotUrl("hero")).toBe(
      "/block-sim/hero.full.png"
    )
  })

  it("keeps mobile and before variants separable", blockProfile([]), () => {
    expect(comparisonSnapshotUrl("hero", "mobile")).toBe(
      "/block-sim/hero.mobile.full.png"
    )
    expect(
      comparisonSnapshotUrl("hero", "desktop", "before")
    ).toBe("/block-sim/hero.full.before.png")
    expect(
      comparisonSnapshotUrl("hero", "mobile", "before")
    ).toBe("/block-sim/hero.mobile.full.before.png")
  })
})
