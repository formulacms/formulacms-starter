import { extractAuthorResult } from "./authoring/author-result"
import type { BlockVerificationScenario } from "./verification"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"

const MODEL_ID = "deterministic-verification-fixture"

export const BLOCK_VERIFICATION_DISPOSABLE_TYPE =
  "verification-disposable" as const

export const BLOCK_VERIFICATION_DISPOSABLE_SPEC_JSON = JSON.stringify({
  type: BLOCK_VERIFICATION_DISPOSABLE_TYPE,
  label: "Verification disposable",
  description:
    "Disposable Block Type used only by the local lifecycle verification harness.",
  icon: "TestTube2",
  group: "misc",
  primary: {
    kind: "group",
    fields: {
      title: {
        kind: "text",
        config: { placeholder: "Disposable verification fixture" },
      },
    },
  },
  aiHint: {
    purpose: "Render one disposable verification heading.",
    fields: ["Return [title]Disposable verification fixture[/title]."],
  },
})

function decomposition() {
  const existing = INSTALLED_BLOCK_TYPES[0]
  if (!existing) throw new Error("Verification requires an installed block.")
  return [
  {
    slug: "existing-body",
    purpose: "Reuse an existing block contract.",
    order: 0,
    triage: { decision: "reuse", type: existing },
  },
  {
    slug: "structural-sibling",
    purpose: "Author a structurally distinct sibling.",
    order: 1,
    triage: { decision: "new-sibling", family: existing },
  },
  {
    slug: "standalone-proof-points",
    purpose: "Author one independently placeable proof-points section.",
    order: 2,
    triage: { decision: "new-block" },
  },
  {
    slug: "site-header",
    purpose: "Keep shared site navigation in the application shell.",
    order: 3,
    triage: { decision: "app-shell" },
  },
  ]
}

export type BlockVerificationProposal = {
  proposal: string
  specJson: string | null
  decomposition: ReturnType<typeof parseDecomposition> | null
  modelId: string
}

function parseDecomposition() {
  const parsed = extractAuthorResult(
    "```json\n" + JSON.stringify({ sections: decomposition() }) + "\n```"
  )
  if (parsed?.kind !== "decomposition")
    throw new Error("Invalid verification decomposition fixture.")
  return parsed.sections
}

export function getBlockVerificationProposal(
  scenario: BlockVerificationScenario
): BlockVerificationProposal {
  if (scenario === "decomposition") {
    return {
      proposal: "Deterministic page decomposition fixture.",
      specJson: null,
      decomposition: parseDecomposition(),
      modelId: MODEL_ID,
    }
  }
  if (scenario === "proposal" || scenario === "renderer-failure") {
    return {
      proposal: "Deterministic disposable BlockSpec fixture.",
      specJson: BLOCK_VERIFICATION_DISPOSABLE_SPEC_JSON,
      decomposition: null,
      modelId: MODEL_ID,
    }
  }
  throw new Error(`Scenario "${scenario}" has no authoring proposal fixture.`)
}

export function getBlockVerificationRenderer(
  scenario: BlockVerificationScenario
): { proposal: string; rendererBody: string | null; modelId: string } {
  if (scenario !== "renderer-failure") {
    throw new Error(`Scenario "${scenario}" has no renderer fixture.`)
  }
  return {
    proposal: "Deterministic renderer failure fixture.",
    rendererBody: null,
    modelId: MODEL_ID,
  }
}
