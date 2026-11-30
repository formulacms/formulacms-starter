import { describe, expect, test } from "vitest"
import { deriveCheckResult, type ModelCheckInput } from "./model-check-result"

const checked: ModelCheckInput = {
  beforeIds: ["saved"], afterIds: ["saved"], clickedAt: 100,
  keyRefused: false, rateLimited: false, running: false,
}

describe("deriveCheckResult", () => {
  test.each([
    ["idle", { clickedAt: null, lastFailureAt: 101, keyRefused: true }],
    ["checking", { running: true }],
    ["found", { afterIds: ["saved", "new"] }],
    ["upToDate", {}],
    ["upToDate", { lastFailureAt: 99 }],
    ["upToDate", { lastFailureAt: 99, keyRefused: true }],
    ["upToDate", { beforeIds: ["saved", "removed"], afterIds: ["saved"] }],
    ["failed", { lastFailureAt: 101 }],
    ["failed", { lastFailureAt: 100 }],
    ["failed", { lastFailureAt: 101, afterIds: ["saved", "new"] }],
    ["failed", { lastFailureAt: 101, running: true }],
    ["refused", { lastFailureAt: 101, keyRefused: true }],
    ["refused", { lastFailureAt: 101, keyRefused: true, afterIds: ["saved", "new"] }],
    ["tooRecent", { rateLimited: true, running: true }],
  ] as const)("%s for %j", (outcome, changes) => {
    expect(deriveCheckResult({ ...checked, ...changes })).toBe(outcome)
  })
})
