import { describe, expect, test } from "vitest"
import { providerBaseUrl } from "./provider-url"
import { validateApiConnection } from "./connection-validation"

describe("explicit provider URL overrides", () => {
  test.each([
    ["openrouter", "https://openrouter.ai/api/v1"],
    ["anthropic", "https://api.anthropic.com/v1"],
    ["openai", "https://api.openai.com/v1"],
  ] as const)("defaults %s to its original API prefix", (provider, expected) => {
    expect(providerBaseUrl(provider)).toBe(expected)
  })

  test.each([
    "{", "null", "[]", '"http://localhost:3912"',
    '{"other":"http://localhost:3912"}', '{"openai":12}',
    ...["https://localhost:3912", "http://example.com:3912", "http://127.1:3912", "http://127.0.0.2:3912",
      "http://localhost:0", "http://localhost:99999", "http://localhost", "http://localhost:3912/",
      "http://localhost:3912/path", "http://user:pass@localhost:3912", "http://localhost:3912?x=1",
      "http://localhost:3912#x", "http://localhost:3912/../", "http://[::1]:3912", "http://localhost:3912\\evil"]
      .map((openai) => JSON.stringify({ openai })),
  ])("rejects malformed or non-origin overrides (%s)", (override) => {
    expect(providerBaseUrl("openai", override)).toBe("https://api.openai.com/v1")
  })

  test("rejects an entire mixed map rather than partially trusting it", () => {
    expect(providerBaseUrl("openai", JSON.stringify({ openai: "http://localhost:3912", anthropic: "https://evil.test" })))
      .toBe("https://api.openai.com/v1")
  })

  test("preserves each API prefix at a loopback origin", () => {
    const override = JSON.stringify({ openai: "http://localhost:3912", openrouter: "http://127.0.0.1:3912" })
    expect(providerBaseUrl("openrouter", override)).toBe("http://127.0.0.1:3912/api/v1")
    expect(providerBaseUrl("openai", override)).toBe("http://localhost:3912/v1")
    expect(providerBaseUrl("anthropic", override)).toBe("https://api.anthropic.com/v1")
  })

  test("connection checks actually use the explicit loopback prefix", async () => {
    let called = ""
    const result = await validateApiConnection("openrouter", "test-key", {
      overrideJson: '{"openrouter":"http://127.0.0.1:3912"}',
      fetch: async (input) => { called = String(input); return Response.json({ data: {} }) },
    })
    expect(called).toBe("http://127.0.0.1:3912/api/v1/key")
    expect(result.state).toBe("authenticated")
  })
})
