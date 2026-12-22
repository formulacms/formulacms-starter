// @vitest-environment node
import { describe, expect, test, vi } from "vitest"
import { BUNDLED_MODEL_CATALOG } from "../../lib/ai/model-catalog"
import { fetchLocalApiModelCatalog } from "./local-api-model-catalog"

const key = "local-test-key-sentinel"
const row = (id: string) => ({ id, name: id, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, supported_parameters: ["structured_outputs", "reasoning"], reasoning: { supported_efforts: ["low", "high"], default_effort: "high" }, pricing: { prompt: "0.000001", completion: "0.000002" } })
describe("local-key model evidence", () => {
  test("checks the local credential and lists only its own models without changing backend health", async () => {
    const calls: string[] = []
    const get = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url))
      expect(init?.headers).toMatchObject({ authorization: `Bearer ${key}` })
      return Response.json(String(url).endsWith("/key") ? { data: {} } : { data: [row("vendor/local-only")] })
    })
    const catalog = await fetchLocalApiModelCatalog("openrouter", key, BUNDLED_MODEL_CATALOG, { fetch: get })
    expect(calls).toEqual(["https://openrouter.ai/api/v1/key", "https://openrouter.ai/api/v1/models/user?output_modalities=all"])
    expect(catalog.list("openrouter", Date.now()).map((model) => model.model)).toEqual(["vendor/local-only"])
    expect(catalog.get("openrouter", "vendor/local-only")?.capability?.reasoning).toMatchObject({ supportedEfforts: ["low", "high"] })
  })
  test("a removed local model does not inherit bundled membership or choose a replacement", async () => {
    const catalog = await fetchLocalApiModelCatalog("openrouter", key, BUNDLED_MODEL_CATALOG, { fetch: async () => Response.json({ data: [] }) })
    expect(catalog.list("openrouter", Date.now())).toEqual([])
    expect(catalog.get("openrouter", "google/gemini-3-flash-preview")).toBeUndefined()
  })
  test("refused credentials fail before a model read and never escape in errors", async () => {
    const get = vi.fn(async () => Response.json({ error: { message: key } }, { status: 401 }))
    const failed = fetchLocalApiModelCatalog("openrouter", key, BUNDLED_MODEL_CATALOG, { fetch: get })
    await expect(failed).rejects.toMatchObject({ failure: { issue: "credentials-rejected", statusCode: 401 } })
    await expect(failed).rejects.not.toThrow(key)
    expect(get).toHaveBeenCalledTimes(1)
  })
  test("direct provider membership uses its current list while accounting owns prices", async () => {
    const offered = BUNDLED_MODEL_CATALOG.list("openai", Date.now())[0]!
    const catalog = await fetchLocalApiModelCatalog("openai", key, BUNDLED_MODEL_CATALOG, { fetch: async () => Response.json({ data: [{ id: offered.model, owned_by: "openai", created: 1700000000 }] }) })
    expect(catalog.list("openai", Date.now()).map((model) => model.model)).toEqual([offered.model])
    expect(catalog.get("openai", offered.model)?.price).toEqual(offered.price)
  })
  test("B623: local model catalog sends lifecycle[]", async () => {
    const urls: string[] = []
    await fetchLocalApiModelCatalog("anthropic", key, BUNDLED_MODEL_CATALOG, { fetch: async (url) => { urls.push(String(url)); return Response.json({ data: [], has_more: false }) } })
    const list = new URL(urls.find((u) => u.includes("/models"))!)
    expect(list.searchParams.getAll("lifecycle[]")).toEqual(["active", "deprecated", "retired"])
    expect(list.searchParams.has("lifecycle")).toBe(false)
  })
})
