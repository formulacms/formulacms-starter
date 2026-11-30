import { describe, expect, test } from "vitest"
import { parseOpenRouterRows } from "./openrouter-catalog"
import { OPENROUTER_GENERATED_CATALOG } from "./capabilities/openrouter-catalog.generated"
import { BUNDLED_MODEL_CATALOG, buildCatalogModel, catalogFromEntries, parseOpenAiModels, refusal } from "./model-catalog"
import { assistantModelChoices, BLOCK_CREATOR_PROFILES, ASSISTANT_PROFILES, defaultTupleFor, taskProfileTuple, validateApiModelTuple } from "./task-profiles"

const NOW = Date.UTC(2026, 10, 25)
function entry(reasoning?: unknown) {
  const [row] = parseOpenRouterRows({ data: [{
    id: "vendor/model", name: "Vendor Model", created: NOW / 1000,
    architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
    pricing: { prompt: "0.000001", completion: "0.000002" },
    supported_parameters: ["reasoning", "structured_outputs"],
    ...(reasoning === undefined ? {} : { reasoning }),
  }] })
  return buildCatalogModel({ provider: "openrouter", model: row!.modelId, openRouterRow: { ...row!, syncedAt: NOW }, hasLiveList: true })
}

describe("live declared-effort contract", () => {
  test("the initial model uses its declared default rather than a task's old high preset", () => {
    const primary = taskProfileTuple("openrouter", "mechanical-translation")
    expect(defaultTupleFor("openrouter", "mechanical-translation", [{
      model: primary.model, name: "Model", efforts: ["high", "max"], providerDefault: "max",
    }])).toMatchObject({ model: primary.model, reasoning: { effort: "max" } })
  })

  test("offers exactly declared levels and honors a non-medium default", () => {
    const model = entry({ supported_efforts: ["xhigh", "max"], default_effort: "max" })
    const catalog = catalogFromEntries([model])
    expect(model.capability?.reasoning).toEqual({ kind: "effort", supportedEfforts: ["xhigh", "max"], providerDefault: "max" })
    expect(model.defaultEffort).toBe("max")
    for (const profiles of [ASSISTANT_PROFILES.translation, BLOCK_CREATOR_PROFILES]) {
      expect(assistantModelChoices(profiles, catalog, NOW).openrouter).toMatchObject([
        { model: "vendor/model", efforts: ["xhigh", "max"], providerDefault: "max" },
      ])
    }
    expect(refusal(model, { reasoning: { effort: "high" } }, NOW)).toBe("effort-not-accepted")
    expect(() => validateApiModelTuple({ mode: "catalog", provider: "openrouter", model: model.model, reasoning: { kind: "effort", effort: "high" } }, catalog)).toThrow()
  })

  test.each([undefined, { mandatory: true }, { supported_efforts: [] }])("no declaration means no effort, even when supported_parameters says reasoning", (reasoning) => {
    const model = entry(reasoning)
    expect(model.capability?.reasoning).toEqual({ kind: "unsupported" })
    expect(model.defaultEffort).toBeNull()
    const catalog = catalogFromEntries([model])
    expect(assistantModelChoices(ASSISTANT_PROFILES.translation, catalog, NOW).openrouter[0]?.efforts).toEqual([])
    expect(refusal(model, {}, NOW)).toBeNull()
    expect(refusal(model, { reasoning: { effort: "high" } }, NOW)).toBe("effort-unsupported")
  })

  test("null declares all gateway levels while mandatory excludes none", () => {
    const model = entry({ supported_efforts: null, mandatory: true, default_effort: "xhigh" })
    expect(model.capability?.reasoning).toMatchObject({ supportedEfforts: ["minimal", "low", "medium", "high", "xhigh", "max"], providerDefault: "xhigh" })
  })

  test("whole provider parsing keeps rows that assistant admission cannot use", () => {
    const rows = parseOpenAiModels({ data: [{ id: "text-embedding-3-small", owned_by: "openai" }, { id: "gpt-new", owned_by: "openai" }] }, { includeAll: true })
    expect(rows.map((row) => row.modelId)).toEqual(["text-embedding-3-small", "gpt-new"])
    const [alias] = parseOpenRouterRows({ data: [{ id: "vendor/alias", alias_target: { slug: "vendor/real" } }] }, { includeAll: true })
    const model = buildCatalogModel({ provider: "openrouter", model: alias!.modelId, openRouterRow: { ...alias!, syncedAt: NOW }, hasLiveList: true })
    expect(model.model).toBe("vendor/alias")
    expect(model.capability).toBeUndefined()
    expect(refusal(model, {}, NOW)).not.toBeNull()
  })
})

test.each([false, true])("default selections preserve the execution freeze contract (effort: %s)", (hasEffort) => {
  const tuple = defaultTupleFor("openrouter", "editorial-copy", [{ model: "vendor/live", name: "Live", efforts: hasEffort ? ["low", "high"] : [], providerDefault: hasEffort ? "high" : null }])!
  expect(tuple).toMatchObject({ provider: "openrouter", model: "vendor/live" })
  expect(Object.isFrozen(tuple)).toBe(true)
  if (hasEffort) { expect(tuple).toMatchObject({ reasoning: { effort: "high" } }); expect(Object.isFrozen(tuple.reasoning)).toBe(true) }
  else expect(tuple).not.toHaveProperty("reasoning")
})

test("internal bundled OpenRouter entries preserve every explicit committed reasoning declaration", () => {
  for (const [id, generated] of Object.entries(OPENROUTER_GENERATED_CATALOG)) {
    const bundled = BUNDLED_MODEL_CATALOG.get("openrouter", id)
    if (!bundled) continue // Aliases/batch rows are intentionally outside this internal catalog.
    expect(bundled.capability?.reasoning, id).toEqual(generated.reasoning)
    expect(bundled.defaultEffort, id).toBe(generated.reasoning.kind === "effort" ? generated.reasoning.providerDefault : null)
  }
})
