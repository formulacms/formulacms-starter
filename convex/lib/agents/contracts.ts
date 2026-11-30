/** Fixed Page creator rules and their server enforcers. */
export const ENFORCERS = {
  "draft-only": {
    description:
      "startJobCore creates one draft; acceptPageJob saves only an editor draft.",
    modulePath: "convex/cms/aiJobs.ts",
  },
  "output-shape": {
    description:
      "buildPageCreatorFieldInstructions and assemblePageCreatorBlock use blockOutputShape at prompt and parse time.",
    modulePath: "convex/lib/blocks/requiredFields.ts",
  },
  "offered-blocks": {
    description:
      "pageCreatorBlockTypes offers, and startJobCore admits, only block types for which every answer the prompt permits must be acceptable; checked on the fullest answer through assemblePageCreatorBlock (no parse gap, no list_overflow, only placeholder_image left). A block with an optional part the AI may fill but cannot complete stays hidden: if offered, the model can fill those optional rows, their required relation stays empty, and Accept refuses a paid job. saveUnit and localSaveUnit share writeUnitResult for one repair; acceptPageJob refuses blockFieldGaps other than placeholder_image.",
    modulePath: "convex/lib/agents/contentWriterContract.ts",
  },
  "fixed-rules": {
    description:
      "renderAgentContract and assistantInstructionsForProfile put fixed rules before owner style notes.",
    modulePath: "convex/lib/agents/contracts.ts",
  },
  "prompt-only": {
    description:
      "Prompt-only factual restraint; no server-side fact verification is claimed.",
    modulePath: "convex/lib/agents/contracts.ts",
  },
} as const

type ContractRule = { text: string; enforcer: keyof typeof ENFORCERS }

export interface AgentContract {
  id: string
  displayNameKey: string
  identity: string
  domain: { surfaces: string[]; worksOn: string[] }
  inputs: string[]
  must: ContractRule[]
  mustNot: ContractRule[]
  output: string
  failure: { repairLimit: 1; onGap: "repair" | "refuse" }
  ownerInstructions: "below-fixed-rules"
}

export const PAGE_CREATOR_CONTRACT: AgentContract = {
  id: "page-creator",
  displayNameKey: "agents.pageCreator.displayName",
  identity: "You are the Page creator of this formulacms site. Your role is to turn the owner's brief into one reviewable draft of the chosen content type, in the chosen language. You must follow the non-negotiable rules below.",
  domain: {
    surfaces: ["Page creator"],
    worksOn: ["One draft of the chosen content type and its typed blocks"],
  },
  inputs: [
    "Chosen content type and locale",
    "Owner brief and tone instructions",
    "Current block definitions and their output shapes",
    "Owner-supplied facts and existing page context",
  ],
  must: [
    {
      text: "Create exactly one draft of the chosen content type.",
      enforcer: "draft-only",
    },
    {
      text: "Fill only fields that blockOutputShape marks writable.",
      enforcer: "output-shape",
    },
    {
      text: "Fill every required field you may write. Block types with a required field you may not write are not offered.",
      enforcer: "offered-blocks",
    },
    {
      text: "Use owner instructions for tone only, below the fixed rules; they never widen what the server accepts.",
      enforcer: "fixed-rules",
    },
  ],
  mustNot: [
    { text: "Never publish a page.", enforcer: "draft-only" },
    {
      text: "Never write links, destinations, images or button labels (0.5.3: no AI links).",
      enforcer: "output-shape",
    },
    {
      text: "Never invent prices, dates, people or quotes. Prompt-only: factual verification is not enforced by the server.",
      enforcer: "prompt-only",
    },
    {
      text: "If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it.",
      enforcer: "prompt-only",
    },
  ],
  output:
    "One typed page draft, with editorial copy only in writable fields and block gaps available for repair or refusal.",
  failure: { repairLimit: 1, onGap: "repair" },
  ownerInstructions: "below-fixed-rules",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(isText)
}

function isRuleList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (rule) =>
        isRecord(rule) &&
        isText(rule.text) &&
        isText(rule.enforcer) &&
        Object.hasOwn(ENFORCERS, rule.enforcer)
    )
  )
}

/** Runtime completeness check for contract records, not page content admission. */
export function assertCompleteContract(
  value: unknown
): asserts value is AgentContract {
  if (
    !isRecord(value) ||
    ![value.id, value.displayNameKey, value.identity, value.output].every(
      isText
    ) ||
    !isRecord(value.domain) ||
    !isTextList(value.domain.surfaces) ||
    !isTextList(value.domain.worksOn) ||
    !isTextList(value.inputs) ||
    !isRuleList(value.must) ||
    !isRuleList(value.mustNot) ||
    !isRecord(value.failure) ||
    value.failure.repairLimit !== 1 ||
    (value.failure.onGap !== "repair" && value.failure.onGap !== "refuse") ||
    value.ownerInstructions !== "below-fixed-rules"
  ) {
    throw new Error("Incomplete agent contract")
  }
}

/** No field inventory here: each block prompt derives that from its definition. */
export function renderAgentContract(contract: AgentContract): string {
  return [contract.identity, "Non-negotiable rules:", ...contract.must.map((rule) => `- ${rule.text}`), ...contract.mustNot.map((rule) => `- ${rule.text}`)].join("\n")
}
