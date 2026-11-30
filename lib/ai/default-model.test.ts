import { expect, test } from "vitest"
import { ASSISTANT_TIER, defaultModelFor, type DefaultModelCandidate } from "./default-model"
import { buildCatalogModel, catalogFromEntries } from "./model-catalog"
import { parseOpenRouterRows } from "./openrouter-catalog"
import { ASSISTANT_PROFILES, BLOCK_CREATOR_PROFILES, assistantModelChoices } from "./task-profiles"

const row = (model: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ model, name, efforts: ["low", "medium", "high"] as const, ...extra }) as DefaultModelCandidate

// Batch 3x (owner, 2026-11-26): middle tier for Writing and the Block creator,
// cheapest for Translation and Help; newest version; lowest effort.
test("Claude and Anthropic: Sonnet for the middle tier, Haiku for the cheapest, newest version first", () => {
  const rows = [row("h45", "Haiku 4.5"), row("s55", "Sonnet 5.5"), row("s46", "Sonnet 4.6"), row("h55", "Haiku 5.5"), row("o55", "Opus 5.5")]
  for (const provider of ["claude", "anthropic"]) {
    expect(defaultModelFor(provider, "middle", rows)).toMatchObject({ choice: { model: "s55" }, effort: "low" })
    expect(defaultModelFor(provider, "cheapest", rows)).toMatchObject({ choice: { model: "h55" }, effort: "low" })
  }
})

test("Codex and OpenAI: Sol for the middle tier, Luna for the cheapest; the lowest effort at or above Low", () => {
  const rows = [row("sol61", "GPT-6.1 Sol"), row("sol62", "GPT-6.2 Sol", { efforts: ["minimal", "low", "high"] }), row("luna", "GPT-6 Luna"), row("terra", "GPT-6.1 Terra")]
  for (const provider of ["codex", "openai"]) {
    // Review 10 (seat): the lowest declared effort at or above Low.
    expect(defaultModelFor(provider, "middle", rows)).toMatchObject({ choice: { model: "sol62" }, effort: "low" })
    expect(defaultModelFor(provider, "cheapest", rows)).toMatchObject({ choice: { model: "luna" }, effort: "low" })
  }
})

// Seat decision (2026-11-26): "lowest" is the lowest DECLARED effort. A Claude
// model without declared efforts (Effort hidden) keeps the fallback it gets
// when the owner picks it: the provider default, else Medium, else the first.
test("a model without declared efforts keeps the fallback effort, not the lowest", () => {
  const rows = [row("s55", "Sonnet 5.5", { effortsDeclared: false, providerDefault: null }), row("h55", "Haiku 5.5", { effortsDeclared: true })]
  expect(defaultModelFor("claude", "middle", rows)).toMatchObject({ choice: { model: "s55" }, effort: "medium" })
  expect(defaultModelFor("claude", "cheapest", rows)).toMatchObject({ choice: { model: "h55" }, effort: "low" })
  expect(defaultModelFor("claude", "middle", [row("s55", "Sonnet 5.5", { effortsDeclared: false, efforts: ["low", "high"] })])).toMatchObject({ effort: "low" })
})

// Review 10 (seat): "mid tier low", "cheapest low". Below Low only when the
// model declares nothing at or above it; None only when it is the only one.
test("the effort is the lowest at or above Low, else the lowest other than None, else None", () => {
  const effortOf = (efforts: string[]) => defaultModelFor("anthropic", "middle", [row("s", "Sonnet 6", { efforts })])?.effort
  expect(effortOf(["none", "minimal", "low", "medium"])).toBe("low")
  expect(effortOf(["none", "medium", "high"])).toBe("medium")
  expect(effortOf(["none", "minimal"])).toBe("minimal")
  expect(effortOf(["none"])).toBe("none")
})

// Review 10: an API vendor's qualified variant shares the family word.
test("OpenAI and Anthropic: a Pro, Max, Ultra or Mini variant is never the tier's model", () => {
  const rows = [row("sol-pro", "GPT-6.2 Sol Pro", { releasedAt: 3 }), row("sol", "GPT-6.1 Sol", { releasedAt: 1 }), row("luna-mini", "GPT-6 Luna-Mini", { releasedAt: 2 }), row("luna", "GPT-6 Luna", { releasedAt: 1 })]
  expect(defaultModelFor("openai", "middle", rows)?.choice.model).toBe("sol")
  expect(defaultModelFor("openai", "cheapest", rows)?.choice.model).toBe("luna")
  expect(defaultModelFor("anthropic", "middle", [row("max", "Claude Sonnet Max", { releasedAt: 2 }), row("s", "Claude Sonnet 5.5", { releasedAt: 1 })])?.choice.model).toBe("s")
})

test("never a row that cannot be chosen (Fable without Max or Ultra) or a text-only row", () => {
  const rows = [row("s55", "Sonnet 5.5", { unavailable: "needsMaxOrUltra" }), row("s50", "Sonnet 5", { textAndImage: false })]
  expect(defaultModelFor("claude", "middle", rows)).toBeUndefined()
})

test("OpenRouter: priced candidates by price; cheapest is the first, middle the lower median; unpriced rows never win", () => {
  const rows = [row("a", "A", { costPerM: 10 }), row("b", "B", { costPerM: 1 }), row("c", "C", { costPerM: 5 }), row("d", "D", { costPerM: 20 }), row("free", "Unpriced")]
  expect(defaultModelFor("openrouter", "cheapest", rows)?.choice.model).toBe("b")
  expect(defaultModelFor("openrouter", "middle", rows)?.choice.model).toBe("c")
  expect(defaultModelFor("openrouter", "middle", [row("x", "X")])).toBeUndefined()
})

test("OpenRouter: equal prices pick the newest, then the model id", () => {
  const rows = [row("old", "Old", { costPerM: 1, releasedAt: 1 }), row("new", "New", { costPerM: 1, releasedAt: 2 })]
  expect(defaultModelFor("openrouter", "cheapest", rows)?.choice.model).toBe("new")
})

// Seat guards (2026-11-26): OpenRouter candidates come from the card's own menu
// (the assistant's capability rule, then the picker's text and image filter),
// and never a ":free" variant, a zero price or a missing price.
const NOW = Date.UTC(2026, 10, 26)
const params = ["reasoning", "reasoning_effort", "response_format", "structured_outputs", "max_tokens"]
const feedRow = (id: string, prompt: string | undefined, completion: string | undefined, extra: Record<string, unknown> = {}) => ({
  id, name: `Acme: ${id.split("/")[1]}`, created: 1790000000, context_length: 1_000_000,
  architecture: { input_modalities: ["text", "image", "file"], output_modalities: ["text"] },
  ...(prompt === undefined ? {} : { pricing: { prompt, completion } }),
  top_provider: { max_completion_tokens: 128_000 }, supported_parameters: params, expiration_date: null,
  reasoning: { mandatory: false, supported_efforts: ["high", "medium", "low"], default_effort: "medium" },
  ...extra,
})
const FEED = {
  data: [
    feedRow("acme/gift:free", "0", "0"),
    feedRow("acme/zero", "0", "0"),
    feedRow("acme/unpriced", undefined, undefined),
    feedRow("acme/text-only", "0.00000001", "0.00000001", { architecture: { input_modalities: ["text"], output_modalities: ["text"] } }),
    feedRow("acme/no-structured", "0.0000001", "0.0000001", { supported_parameters: ["reasoning", "reasoning_effort", "max_tokens"] }),
    feedRow("acme/cheap", "0.0000001", "0.0000004"),
    feedRow("acme/mid", "0.000001", "0.000004"),
    feedRow("acme/high", "0.000003", "0.000015"),
    feedRow("acme/top", "0.000005", "0.000025"),
  ],
}

test("OpenRouter: each card gets its tier from its own menu; free, zero-priced, unpriced, text-only and (for Writing and the Block creator) unstructured models never win", () => {
  const catalog = catalogFromEntries(parseOpenRouterRows(FEED, { includeAll: true }).map((row) =>
    buildCatalogModel({ provider: "openrouter", model: row.modelId, openRouterRow: { ...row, syncedAt: NOW }, hasLiveList: true })))
  const firstFor = (id: keyof typeof ASSISTANT_TIER) => {
    const menu = assistantModelChoices(id === "blockCreator" ? BLOCK_CREATOR_PROFILES : ASSISTANT_PROFILES[id], catalog, NOW).openrouter
    return defaultModelFor("openrouter", ASSISTANT_TIER[id], menu)
  }
  // Text and image, any output: the cheapest priced row is the unstructured one.
  expect(firstFor("translation")).toMatchObject({ choice: { model: "acme/no-structured" }, effort: "low" })
  expect(firstFor("help")).toMatchObject({ choice: { model: "acme/no-structured" }, effort: "low" })
  // Structured output too: cheap, mid, high, top; the lower median is mid.
  expect(firstFor("pageCreator")).toEqual(firstFor("writing"))
  expect(firstFor("writing")).toMatchObject({ choice: { model: "acme/mid" }, effort: "low" })
  expect(firstFor("blockCreator")).toMatchObject({ choice: { model: "acme/mid" }, effort: "low" })
})

test("OpenRouter: only free, zero-priced, unpriced or text-only rows leave Model empty", () => {
  const rows = [row("acme/gift:free", "Gift", { costPerM: 0 }), row("acme/zero", "Zero", { costPerM: 0 }), row("acme/unpriced", "Unpriced"), row("acme/text-only", "Text", { costPerM: 1, textAndImage: false }), row("acme/paid:free", "Paid free", { costPerM: 2 })]
  for (const tier of ["cheapest", "middle"] as const) expect(defaultModelFor("openrouter", tier, rows)).toBeUndefined()
})

test.each([false, true])('review 11 OpenRouter complete price/date ties use model ID regardless of name or menu order (reverse=%s)', reverse => {
  const rows = [row('z-id', 'Aster 1.0', { costPerM: 1, releasedAt: 2 }), row('a-id', 'Zeta 1.0', { costPerM: 1, releasedAt: 2 })]
  if (reverse) rows.reverse()
  expect(defaultModelFor('openrouter', 'cheapest', rows)?.choice.model).toBe('a-id')
  expect(defaultModelFor('openrouter', 'middle', rows)?.choice.model).toBe('a-id')
})

test('review 11 OpenRouter undated price ties compare versions before the final model ID', () => {
  const rows = [row('a-old', 'Model 5.1', { costPerM: 1 }), row('z-new', 'Model 5.2', { costPerM: 1 })]
  expect(defaultModelFor('openrouter', 'cheapest', rows)?.choice.model).toBe('z-new')
  const tied = [row('z-id', 'Aster 5.2', { costPerM: 1 }), row('a-id', 'Zeta 5.2', { costPerM: 1 })]
  expect(defaultModelFor('openrouter', 'cheapest', tied)?.choice.model).toBe('a-id')
})
