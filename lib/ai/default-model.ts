import { REASONING_EFFORTS, type ReasoningEffort } from "./execution-contract"
import { compareModelFreshness, isFreeModel, menuModels, newestModelsFirst } from "./model-list-search"

/** Which end of a provider's list an assistant starts on. */
export type ModelTier = "middle" | "cheapest"

/** Writing and the Block creator start on the middle tier; Translation and
 *  Help on the cheapest (owner, 2026-11-26). */
export const ASSISTANT_TIER = {
  pageCreator: "middle",
  writing: "middle",
  blockCreator: "middle",
  translation: "cheapest",
  help: "cheapest",
} as const satisfies Record<string, ModelTier>

/** The vendors that name their tiers: one family word per tier. */
const TIER_FAMILIES: Readonly<Record<string, Readonly<Record<ModelTier, string>>>> = {
  claude: { middle: "sonnet", cheapest: "haiku" },
  anthropic: { middle: "sonnet", cheapest: "haiku" },
  codex: { middle: "sol", cheapest: "luna" },
  openai: { middle: "sol", cheapest: "luna" },
}

/** API vendors also sell qualified variants under the same family word
 *  ("GPT-6.1 Sol Pro", "GPT-6 Luna Mini"): not the tier's own model (review
 *  10). The local tools' own lists keep their names ("GPT-6.1-Sol-Codex"). */
const API_VARIANT = /^[\s-]+(pro|max|ultra|mini)\b/i
const API_PROVIDERS = new Set(["anthropic", "openai"])

function inFamily(provider: string, family: string, name: string): boolean {
  const match = new RegExp(`\\b${family}\\b`, "i").exec(name)
  return match !== null && !(API_PROVIDERS.has(provider) && API_VARIANT.test(name.slice(match.index + match[0].length)))
}

export interface DefaultModelCandidate {
  readonly model: string
  readonly name: string
  readonly efforts: readonly ReasoningEffort[]
  /** False: a local tool listed no efforts for the model; `efforts` is the
   *  runtime fallback and the card hides Effort. */
  readonly effortsDeclared?: boolean
  readonly providerDefault?: ReasoningEffort | null
  readonly releasedAt?: number
  /** Input plus output price per million tokens, from the catalog. */
  readonly costPerM?: number
  readonly textAndImage?: boolean
  /** Listed but not choosable (Fable without a Max or Ultra plan). */
  readonly unavailable?: string
}

/**
 * THE rule for the model and effort a card fills in when the owner chooses a
 * provider (owner, 2026-11-26). It never replaces a saved choice: the caller
 * uses it only for a provider the card has not saved.
 *
 * Candidates are exactly the card's menu: `models` are the card's own choices
 * (`assistantModelChoices` for its profiles, so Writing and the Block creator
 * need structured output), filtered by the same `menuModels` as the picker
 * (text and image), minus rows that cannot be chosen (Fable without a Max or
 * Ultra plan).
 * - Claude Code and the Anthropic API, Codex and the OpenAI API name their
 *   tiers: middle is Sonnet or Sol, cheapest is Haiku or Luna. The newest
 *   version of that family wins (the menus' own newest-first order).
 * - Any other provider (OpenRouter) has no tier names: the candidates with a
 *   price above zero, except ":free" variants (rate-limited, other data terms),
 *   are ranked by input plus output price per million tokens (ties: newest,
 *   then model id). Cheapest is the first; middle is the lower median.
 * - API vendors' qualified variants (Pro, Max, Ultra, Mini after the family
 *   word) are not the tier's model.
 * The effort is the lowest the model declares at or above Low (owner: "mid
 * tier low", "cheapest low"); below Low only when it declares nothing at or
 * above Low, and None only when it is the only one (seat, review 10). A model
 * that declares none (Effort hidden) keeps `fallbackEffort`, as when the owner
 * picks it. No candidate: undefined; the card's Model stays empty and its line
 * says "Choose a model".
 */
export function defaultModelFor<T extends DefaultModelCandidate>(
  provider: string,
  tier: ModelTier,
  models: readonly T[]
): { readonly choice: T; readonly effort: ReasoningEffort | undefined } | undefined {
  const candidates = menuModels(models).filter((model) => !model.unavailable)
  const families = TIER_FAMILIES[provider]
  const choice = families ? newestModelsFirst(candidates.filter((model) => inFamily(provider, families[tier], model.name)))[0] : byPrice(candidates, tier)
  if (!choice) return undefined
  return { choice, effort: choice.effortsDeclared === false ? fallbackEffort(choice) : lowestEffort(choice.efforts) }
}

const LOW = REASONING_EFFORTS.indexOf("low")

/** The lowest declared effort at or above Low, else the lowest other than
 *  None, else None. */
function lowestEffort(efforts: readonly ReasoningEffort[]): ReasoningEffort | undefined {
  const declared = REASONING_EFFORTS.filter((effort) => efforts.includes(effort))
  return declared.find((effort) => REASONING_EFFORTS.indexOf(effort) >= LOW) ?? declared.find((effort) => effort !== "none") ?? declared[0]
}

/** The effort a model starts at when none is carried over: the provider's
 *  default, else Medium, else the first it accepts. A model without declared
 *  efforts always starts here (its Effort field is hidden). */
export function fallbackEffort(choice: Pick<DefaultModelCandidate, "efforts" | "providerDefault">): ReasoningEffort | undefined {
  const { efforts, providerDefault } = choice
  return providerDefault && efforts.includes(providerDefault) ? providerDefault : efforts.includes("medium") ? "medium" : efforts[0]
}

function byPrice<T extends DefaultModelCandidate>(candidates: readonly T[], tier: ModelTier): T | undefined {
  const priced = candidates.filter((model) => model.costPerM !== undefined && !isFreeModel(model))
  const useDates = priced.some((model) => model.releasedAt !== undefined)
  priced.sort((a, b) => a.costPerM! - b.costPerM! || compareModelFreshness(a, b, useDates) || a.model.localeCompare(b.model))
  return priced[tier === "cheapest" ? 0 : Math.floor((priced.length - 1) / 2)]
}
