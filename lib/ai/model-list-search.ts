export interface SearchableModel {
  readonly model: string
  readonly name: string
}

/** Pure provider-local search. `count` is the unfiltered, unique placeholder count. */
export function searchModelList<T extends SearchableModel>(
  models: readonly T[],
  query: string,
  savedModelIds: readonly string[] = [],
  newModelIds: readonly string[] = []
): { models: T[]; count: number } {
  const unique = new Map<string, T>()
  for (const model of models) {
    if (!unique.has(model.model)) unique.set(model.model, model)
  }
  const rows = [...unique.values()]
  const search = query.trim().toLowerCase()
  if (search) {
    return {
      models: rows.filter((row) =>
        row.name.toLowerCase().includes(search) || row.model.toLowerCase().includes(search)
      ),
      count: rows.length,
    }
  }
  const saved = new Set(savedModelIds)
  const added = new Set(newModelIds)
  const rank = (model: T) => saved.has(model.model) ? 0 : added.has(model.model) ? 1 : 2
  return { models: rows.sort((a, b) => rank(a) - rank(b)), count: rows.length }
}

/** Newest first by the provider's own date (owner, 2026-11-26: "filter by
 * model age descending"); rows without a date follow in the order given,
 * which is the provider's or the tool's own list order. Stable for equal dates. */
export function newestModelsFirst<T extends { readonly releasedAt?: number; readonly name?: string }>(models: readonly T[]): T[] {
  const dated = models.filter((model) => model.releasedAt !== undefined)
  // A list with no dates at all (Claude Code, Codex): the version in the name,
  // newest first (5.5 > 5.2 > 5.1 > 5 > 4.8). One version keeps the tool's
  // order; names without a version follow in the tool's order.
  if (dated.length === 0) {
    const versioned = models.flatMap((model) => {
      const version = versionOf(model.name)
      return version ? [{ model, version }] : []
    })
    return [
      ...versioned.sort((a, b) => compareVersions(b.version, a.version)).map((entry) => entry.model),
      ...models.filter((model) => !versionOf(model.name)),
    ]
  }
  return [...dated.sort((a, b) => b.releasedAt! - a.releasedAt!), ...models.filter((model) => model.releasedAt === undefined)]
}

/** The first version in a display name: "GPT-6.2 Sol" → [6, 2]. Only short
 *  digit groups count, so a date such as "exp-20251101" is not a version. */
function versionOf(name: string | undefined): number[] | undefined {
  const match = name?.match(/(?<!\d)\d{1,2}(?:\.\d{1,2})*(?![\d.])/)
  return match ? match[0].split(".").map(Number) : undefined
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** Compare actual freshness, allowing ties. Like newestModelsFirst, use dates
 * when the candidate list has any; otherwise use versions in the names. Menu
 * ties stay stable; callers ranking prices can add a final model-ID tie-break. */
export function compareModelFreshness(
  a: { readonly releasedAt?: number; readonly name?: string },
  b: { readonly releasedAt?: number; readonly name?: string },
  useDates: boolean
): number {
  if (useDates) return a.releasedAt === b.releasedAt ? 0 : a.releasedAt === undefined ? 1 : b.releasedAt === undefined ? -1 : b.releasedAt - a.releasedAt
  const aVersion = versionOf(a.name)
  const bVersion = versionOf(b.name)
  return aVersion && bVersion ? compareVersions(bVersion, aVersion) : aVersion ? -1 : bVersion ? 1 : 0
}

/** Stable favourites first, newest first within each group. */
export function favouriteModelsFirst<T extends SearchableModel & { readonly releasedAt?: number }>(models: readonly T[], favourites: readonly string[]): T[] {
  const ids = new Set(favourites)
  const ordered = newestModelsFirst(models)
  return [...ordered.filter((model) => ids.has(model.model)), ...ordered.filter((model) => !ids.has(model.model))]
}

/** An OpenRouter model offered at no cost: a zero price or a ":free" variant.
 *  The menus and the pane keep it, labelled Free (owner, 2026-11-26: "leave
 *  free in openrouter models, owner can use them free of cost"); the first
 *  model a card fills in is never one (lib/ai/default-model.ts). */
export function isFreeModel(model: { readonly model: string; readonly costPerM?: number }): boolean {
  return model.costPerM === 0 || model.model.endsWith(":free")
}

/** A card's model menu: text and image models only (owner, 2026-11-26: "yes
 *  filter by text +image only"). A saved text-only model stays listed and is
 *  never replaced. The rows are already the card's own choices, so the
 *  assistant's capability rule (structured output for Writing and the Block
 *  creator) has applied. */
export function menuModels<T extends { readonly model: string; readonly textAndImage?: boolean }>(models: readonly T[], saved?: string): T[] {
  return models.filter((model) => model.textAndImage !== false || model.model === saved)
}

/** Rows a long list renders at once; search reaches every row. */
export const MODEL_LIST_CAP = 50

/** Favourites always, then the first matches up to the cap in all; a saved
 * row (`keep`) stays visible wherever it falls. */
export function cappedModelList<T extends SearchableModel>(ordered: readonly T[], favourites: readonly string[], keep?: string): T[] {
  const ids = new Set(favourites)
  let room = MODEL_LIST_CAP - ordered.filter((model) => ids.has(model.model)).length
  // The saved row takes a slot when it is inside the cap; it is added past the
  // cap only when it sits further down.
  return ordered.filter((model) => ids.has(model.model) || room-- > 0 || model.model === keep)
}

/** A model is New for fourteen days from its provider-reported creation time. */
export function isNewModel(releasedAt: number | undefined, now: number): boolean {
  return releasedAt !== undefined && releasedAt <= now && now - releasedAt < 14 * 24 * 60 * 60 * 1000
}
