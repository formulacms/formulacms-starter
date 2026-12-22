import { describe, expect, test } from "vitest"
import { Hero } from "./hero"
import { heroDef, type Block } from "@/convex/lib/blocks"
import type { HeroBlock } from "@/convex/lib/blocks/hero"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { verifyEmptyLooks } from "@/lib/blocks/authoring/verify-coverage"

describe("verify-block renders both empty looks", () => {
  const hero = (block: Block, ctx: BlockRenderContext) => (
    <Hero block={block as HeroBlock} ctx={ctx} />
  )
  test("the Hero keeps every required host in both looks", () => {
    expect(verifyEmptyLooks("hero", heroDef, hero)).toEqual([])
  })
  test("fails when a renderer drops a required field's host", () => {
    const failures = verifyEmptyLooks("hero", heroDef, () => <section />)
    expect(failures).toContain(
      "empty look hero/sparse: primary.description: required field host missing in the editor preview"
    )
    expect(failures).toContain(
      "empty look hero/assistant: primary.image: required field host missing in the editor preview"
    )
  })
  test("fails when a render throws", () => {
    const failures = verifyEmptyLooks("hero", heroDef, () => {
      throw new Error("boom")
    })
    expect(failures).toEqual([
      "empty look hero/sparse: render threw: boom",
      "empty look hero/assistant: render threw: boom",
    ])
  })
})

test("Required fields checks consume the definition's optional-empty approvals", () => {
  const render = (block: Block, ctx: BlockRenderContext) => <Hero block={block as HeroBlock} ctx={ctx} />
  expect(verifyEmptyLooks("hero", { ...heroDef, emptyLookApproved: ["primary.eyebrow"] }, render)).toEqual([])
  expect(verifyEmptyLooks("hero", { ...heroDef, emptyLookApproved: ["primary.description"] }, render)).toEqual([
    "empty look hero: primary.description: approved-empty path must be an optional field",
  ])
})
