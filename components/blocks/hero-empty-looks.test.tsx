import { vi } from "vitest"
import { bannerType, screenBannerDef } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { describe, expect, test } from "vitest"
import { BLOCK_COMPONENTS } from "./block-registry"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { verifyEmptyLooks } from "@/lib/blocks/authoring/verify-coverage"

describe("verify-block renders both empty looks", () => {
  const banner = (block: Block, ctx: BlockRenderContext) => BLOCK_COMPONENTS[bannerType](block as never, ctx)
  test("a block keeps every required host in both looks", () => {
    expect(verifyEmptyLooks(bannerType, screenBannerDef, banner)).toEqual([])
  })
  test("fails when a renderer drops a required field's host", () => {
    const failures = verifyEmptyLooks(bannerType, screenBannerDef, () => <section />)
    expect(failures).toContain(
      "empty look screen-banner/sparse: primary.description: required field host missing in the editor preview"
    )
    expect(failures).toContain(
      "empty look screen-banner/assistant: primary.image: required field host missing in the editor preview"
    )
  })
  test("fails when a render throws", () => {
    const failures = verifyEmptyLooks(bannerType, screenBannerDef, () => {
      throw new Error("boom")
    })
    expect(failures).toEqual([
      "empty look screen-banner/sparse: render threw: boom",
      "empty look screen-banner/assistant: render threw: boom",
    ])
  })
})

test("Required fields checks consume the definition's optional-empty approvals", () => {
  const render = (block: Block, ctx: BlockRenderContext) => BLOCK_COMPONENTS[bannerType](block as never, ctx)
  expect(verifyEmptyLooks(bannerType, { ...screenBannerDef, emptyLookApproved: ["primary.eyebrow"] }, render)).toEqual([])
  expect(verifyEmptyLooks(bannerType, { ...screenBannerDef, emptyLookApproved: ["primary.description"] }, render)).toEqual([
    "empty look screen-banner: primary.description: approved-empty path must be an optional field",
  ])
})
