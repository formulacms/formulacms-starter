// @vitest-environment node
import { expect, test } from "vitest"
import { cappedModelList, favouriteModelsFirst, isNewModel, searchModelList } from "./model-list-search"

const rows = [
  { model: "anthropic/one", name: "Claude One" },
  { model: "openai/two", name: "GPT Two" },
  { model: "google/three", name: "Gemini Three" },
]

test("searches names and ids case-insensitively, deduplicates and keeps the unfiltered count", () => {
  const models = [...rows, { ...rows[0], name: "Duplicate" }]
  expect(searchModelList(models, "  CLAUDE ")).toEqual({ models: [rows[0]], count: 3 })
  expect(searchModelList(models, "OPENAI/")).toEqual({ models: [rows[1]], count: 3 })
  expect(searchModelList(models, "missing")).toEqual({ models: [], count: 3 })
  expect(models).toHaveLength(4)
})

test("empty search ranks saved, then newly added, then remaining models in stable provider order", () => {
  expect(searchModelList(rows, "", [rows[1].model], [rows[0].model]).models).toEqual([rows[1], rows[0], rows[2]])
  expect(searchModelList(rows, "e", [rows[1].model], [rows[0].model]).models).toEqual(rows)
})

test("favourites first keeps provider order within each group without mutating input", () => {
  expect(favouriteModelsFirst(rows, [rows[2].model, rows[1].model, "removed"])).toEqual([rows[1], rows[2], rows[0]])
  expect(favouriteModelsFirst(rows, rows.map((row) => row.model))).toEqual(rows)
  expect(favouriteModelsFirst([], ["removed"])).toEqual([])
  expect(rows.map((row) => row.model)).toEqual(["anthropic/one", "openai/two", "google/three"])
})

// Owner, 2026-11-26: "also filter by model age descending".
test("newest first by the provider's date within favourites and the rest; undated rows keep their order after", () => {
  const day = 86_400_000
  const models = [
    { model: "old", name: "Old", releasedAt: 1 * day },
    { model: "undated-a", name: "Undated A" },
    { model: "newest", name: "Newest", releasedAt: 9 * day },
    { model: "tie-1", name: "Tie 1", releasedAt: 5 * day },
    { model: "undated-b", name: "Undated B" },
    { model: "tie-2", name: "Tie 2", releasedAt: 5 * day },
    { model: "fav-old", name: "Fav old", releasedAt: 2 * day },
    { model: "fav-new", name: "Fav new", releasedAt: 8 * day },
  ]
  const before = models.map((row) => row.model)
  expect(favouriteModelsFirst(models, ["fav-old", "fav-new"]).map((row) => row.model))
    .toEqual(["fav-new", "fav-old", "newest", "tie-1", "tie-2", "old", "undated-a", "undated-b"])
  // A local tool's rows carry no date: the tool's own order stays.
  const local = [{ model: "b", name: "B" }, { model: "a", name: "A" }, { model: "c", name: "C" }]
  expect(favouriteModelsFirst(local, ["c"]).map((row) => row.model)).toEqual(["c", "b", "a"])
  expect(models.map((row) => row.model)).toEqual(before)
})

test("supports all 400 provider models being favourites with a filtered match or no match", () => {
  const models = Array.from({ length: 400 }, (_, i) => ({ model: `id/${i}`, name: "Model", releasedAt: 400 - i }))
  const favourites = models.map((row) => row.model)
  expect(favouriteModelsFirst(models, favourites)).toEqual(models)
  expect(searchModelList(models, "id/399")).toEqual({ models: [models[399]], count: 400 })
  expect(searchModelList(models, "no match")).toEqual({ models: [], count: 400 })
})

test("New uses provider creation time and expires at fourteen days, regardless of fetch time", () => {
  const now = Date.UTC(2026, 10, 25)
  const fortnight = 14 * 24 * 60 * 60 * 1000
  expect(isNewModel(undefined, now)).toBe(false)
  expect(isNewModel(now + 1, now)).toBe(false)
  expect(isNewModel(now, now)).toBe(true)
  expect(isNewModel(now - fortnight + 1, now)).toBe(true)
  expect(isNewModel(now - fortnight, now)).toBe(false)
})

// Coordinator, 2026-11-26: tool lists carry no date, and the tool's order read
// as random ("Haiku 4.5" between "Fable 5.1" and "Sonnet 5"). Newest version
// first; one version keeps the tool's order; no version follows, in order.
test("a list with no dates orders by the version in the name, newest first", () => {
  const claude = ["Opus 5.5", "Fable 5.2", "Sonnet 5.5", "Haiku 5.5", "Fable 5.1", "Haiku 4.5", "Sonnet 5", "Opus 5", "Fable 5", "Opus 4.8", "Opus 4.7", "Opus 4.6", "Sonnet 4.6"]
    .map((name) => ({ model: name.toLowerCase().replace(/[ .]/g, "-"), name }))
  expect(favouriteModelsFirst(claude, []).map((row) => row.name)).toEqual([
    "Opus 5.5", "Sonnet 5.5", "Haiku 5.5", "Fable 5.2", "Fable 5.1", "Sonnet 5", "Opus 5", "Fable 5",
    "Opus 4.8", "Opus 4.7", "Opus 4.6", "Sonnet 4.6", "Haiku 4.5",
  ])
  expect(favouriteModelsFirst(claude, ["opus-4-6"]).map((row) => row.name).slice(0, 2)).toEqual(["Opus 4.6", "Opus 5.5"])
  const codex = ["GPT-6.1 Sol", "GPT-6 Luna", "GPT-6.2 Nova", "Default", "GPT-6.2 Sol", "GPT-6 Astra", "GPT-6.1 Terra"]
    .map((name) => ({ model: name, name }))
  expect(favouriteModelsFirst(codex, []).map((row) => row.name)).toEqual([
    "GPT-6.2 Nova", "GPT-6.2 Sol", "GPT-6.1 Sol", "GPT-6.1 Terra", "GPT-6 Luna", "GPT-6 Astra", "Default",
  ])
})

// Batch 3u (perf): favourites always, then the first matches up to 50 rows in all; a saved row stays.
test("a long list keeps favourites, fills to 50 rows and keeps the saved row", () => {
  const rows = Array.from({ length: 120 }, (_, index) => ({ model: `m${index}`, name: `Row ${index}` }))
  expect(cappedModelList(rows.slice(0, 10), [])).toEqual(rows.slice(0, 10))
  const capped = cappedModelList([rows[118]!, rows[119]!, ...rows.slice(0, 118)], ["m118", "m119"], "m100")
  expect(capped.map((row) => row.model)).toEqual(["m118", "m119", ...rows.slice(0, 48).map((row) => row.model), "m100"])
})

// Review 9 P3: the saved row inside the first 50 takes a slot (50, not 51);
// a date-like number is not a version.
test("a saved row inside the cap takes a slot; only one further down makes 51", () => {
  const rows = Array.from({ length: 120 }, (_, index) => ({ model: `m${index}`, name: `Row` }))
  expect(cappedModelList(rows, [], "m10")).toHaveLength(50)
  expect(cappedModelList(rows, [], "m100").map((row) => row.model).at(-1)).toBe("m100")
  expect(cappedModelList(rows, [], "m100")).toHaveLength(51)
})

test("a long date-like number in a name is not a version", () => {
  const rows = ["exp-20251101", "Opus 5.5", "Sonnet 4.6", "Default"].map((name) => ({ model: name, name }))
  expect(favouriteModelsFirst(rows, []).map((row) => row.name)).toEqual(["Opus 5.5", "Sonnet 4.6", "exp-20251101", "Default"])
})
