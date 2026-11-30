import { describe, expect, test } from "vitest"
import { providerFailure, providerHttpFailure, responseFailure } from "./provider-errors"

describe("provider failure grouping shared by checks, lists and generation", () => {
  test.each([
    [400, "request-rejected"], [401, "credentials-rejected"], [402, "no-credit"],
    [403, "access-refused"], [404, "resource-missing"], [408, "timeout"],
    [409, "resource-conflict"], [412, "request-rejected"], [422, "request-rejected"],
    [429, "busy"], [500, "busy"], [502, "busy"], [503, "busy"], [504, "timeout"], [529, "busy"],
  ] as const)("retains actual HTTP %s as %s", (statusCode, issue) => {
    expect(providerHttpFailure(statusCode)).toMatchObject({ statusCode, issue })
  })

  test.each([
    { error: { code: "project_spend_limit_exceeded" } },
    { error: { type: "rate_limit_error", message: "Spending limit reached" } },
    { error: { details: { error_code: "enforced_spend_limit_reached" } } },
  ])("distinguishes an evidenced cap from ordinary rate limiting", (payload) => {
    expect(providerHttpFailure(429, payload)).toEqual({ state: "refused", issue: "spending-cap", statusCode: 429 })
    expect(providerHttpFailure(429, { error: { type: "rate_limit_error" } }).issue).toBe("busy")
  })

  test("HTTP timeout_error remains its actual HTTP code", () => {
    expect(providerHttpFailure(500, { error: { type: "timeout_error" } }))
      .toEqual({ state: "unreachable", issue: "timeout", statusCode: 500 })
  })

  test("transport failures do not invent a status code or expose raw text", () => {
    expect(providerFailure(new DOMException("key-sentinel", "TimeoutError")))
      .toEqual({ state: "unreachable", issue: "timeout" })
    expect(providerFailure(new TypeError("key-sentinel")))
      .toEqual({ state: "unreachable", issue: "network" })
    expect(providerFailure({ code: "ETIMEDOUT" })).not.toHaveProperty("statusCode")
  })

  test("uses SDK parsed response details without returning them", async () => {
    const payload = { error: { code: "organization_spend_limit_exceeded", message: "key-sentinel" } }
    const expected = { state: "refused", issue: "spending-cap", statusCode: 429 }
    expect(providerFailure({ statusCode: 429, responseBody: JSON.stringify(payload) })).toEqual(expected)
    expect(await responseFailure(Response.json(payload, { status: 429 }))).toEqual(expected)
  })
})

test("provider-specific documented busy codes and OpenAI credit exhaustion stay shared", () => {
  expect(providerHttpFailure(408, {}, "anthropic").issue).toBe("busy")
  expect(providerHttpFailure(409, {}, "openrouter").issue).toBe("busy")
  expect(providerHttpFailure(429, { error: { code: "credit_balance_exhausted" } }, "openai").issue).toBe("no-credit")
})
