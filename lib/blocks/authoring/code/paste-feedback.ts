import { BLOCK_NAME_LIMIT } from "../admission-feedback"
import { CODE_NAME_LIMIT, toCamel } from "../naming"
import type { PromptRefusal } from "../paste-prompts"
import { blockWriteProblem } from "../write-messages"

export type Reason = {
  key: "code.referenceExists" | "code.labelLimit" | "code.nameLimit"
    | "code.pasteLimit" | "code.syntax" | "code.cannotAdapt" | "code.invalidType" | "code.emptyLabel"
    | "code.protectedBlock" | "code.registered" | keyof typeof pasteRefusals | "code.noAnswer" | "code.valuesElsewhere" | "code.unreadLine" | "code.missingParts" | "code.partNotKept" | "code.partInSeveral" | "code.descriptorExists"
    | "code.rendererExists" | "code.styleExists" | "code.tooLargeToPublish"
    | `prompt.refused.${PromptRefusal | "notCreated"}`
  values?: Record<string, string | number>
} | { key: "code.diagnostic"; values: { detail: string } }
  /** Of `blocks`, not of `blocks.create`: what every write to a block says about a change that stopped before its end. */
  | { key: "write.pending"; values: { block: string } }

// The plain sentences of persistence and of the style checks, as words that the screen can translate.
export function diagnostic(detail: string): Reason {
  if (detail === "Invalid BlockSpec: type must be kebab-case") return { key: "code.invalidType" }
  if (detail === "Invalid BlockSpec: label must be a non-empty string") return { key: "code.emptyLabel" }
  const protectedBlock = /^Block "([^"]+)" cannot be changed: its files belong to formulacms\.$/.exec(detail)
  if (protectedBlock) return { key: "code.protectedBlock", values: { name: protectedBlock[1] } }
  const registered = /^Block "([^"]+)" is already registered\.$/.exec(detail)
  if (registered) return { key: "code.registered", values: { name: registered[1] } }
  for (const [prefix, key] of [
    ["Descriptor already exists: ", "code.descriptorExists"],
    ["Renderer already exists: ", "code.rendererExists"],
    ["Style file already exists: ", "code.styleExists"],
  ] as const) {
    if (detail.startsWith(prefix)) return { key, values: { path: detail.slice(prefix.length) } }
  }
  return { key: "code.diagnostic", values: { detail } }
}
/** The reason of an error that was thrown. */
export function reasonOf(error: Error): Reason {
  const problem = blockWriteProblem(error)
  return problem?.kind === "pending" && problem.block ? { key: "write.pending", values: { block: problem.block } } : diagnostic(error.message)
}

export const linkReason = "Link destination with a separately bound text label."

/** The refusals of a paste before AI reads it (paste-refusal.ts). `code.noTailwind`: also when AI could not make the block. */
export const pasteRefusals = {
  "code.siteHeaderOrFooter": "This is a site header or footer, not a block. Paste or describe one page section.",
  "code.onlyTable": "Tables can't be copied yet.",
  "code.mostlyForm": "Forms can't be copied yet.",
  "code.formWithoutButton": "Visitors can't send this form because it has no button. Add a button that sends it inside the form, then paste again.",
  "code.severalBlocks": "Please paste one block at a time.",
  "code.noLook": "The look of this section is not in the paste. Paste its CSS too, inside a style tag.",
  "code.noTailwind": "This section can't be copied. Use Snapshot instead.",
} as const
/** AI failed or took too long. The paste is kept. */
export const noAnswer = "AI did not answer. Try again."
// sizeWarning: a paste that the server cannot receive (lib/server-action-body-limit.ts). The lower limit of 80,000 characters is in ai-paste-round.ts.
export const syntaxWarning = "Check the syntax of this section before creating the block."
export const sizeWarning = "This section is too large to send to the server. Paste a smaller section."

const slugOf = (name: string) => name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
/** Whether a name gives its block a code name. One in Japanese, Arabic, Russian or Greek has no letter for it. */
export const hasCodeName = (name: string) => /[a-z]/.test(slugOf(name))
/** Without such a letter it is `section`, with the numbers of the name: `section-2`. */
const codeName = (name: string) => hasCodeName(name) ? slugOf(name) : `section-${slugOf(name)}`.replace(/-$/, "")
/** The label and the code name of a block, or why no block can have this name. */
export function checkBlockName(input: string) {
  const label = input.trim()
  if (label.length > BLOCK_NAME_LIMIT)
    return refusedName(`Invalid block operation: label must be ${BLOCK_NAME_LIMIT} characters or less`,
      { key: "code.labelLimit", values: { limit: BLOCK_NAME_LIMIT } })
  const type = codeName(label)
  if (toCamel(type).length > CODE_NAME_LIMIT)
    return refusedName(`Invalid block operation: code name must be ${CODE_NAME_LIMIT} characters or less`,
      { key: "code.nameLimit", values: { limit: CODE_NAME_LIMIT } })
  return { label, type }
}

const refusedName = (reason: string, reasonInfo: Reason) => ({ reason, reasonInfo })
