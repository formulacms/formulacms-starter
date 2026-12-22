import { describe, expect, it } from "vitest"
import type { Doc } from "../../_generated/dataModel"
import { contentTypeDefs } from "../contentTypes"
import { hasBlockBody } from "./blockBodyContent"

describe("hasBlockBody", () => {
  it("derives the decision from the registered descriptor capability", () => {
    for (const [pageType, descriptor] of Object.entries(contentTypeDefs))
      expect(hasBlockBody({ pageType } as Doc<"pages">), pageType).toBe(
        descriptor.capabilities.blockBody
      )
  })
})
