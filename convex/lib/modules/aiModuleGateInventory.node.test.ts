/// <reference types="vite/client" />
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, test } from "vitest"

// Exact reviewed inventory; behavioral module-off coverage lives in the
// authorization matrix. This seam catches additions, not arbitrary auth bugs.
// Generated apps may omit source-only modules.
const groups = {
  G: {
    "agents/contentWriter": [
      "refineField",
      "refineRichText",
      "generateField",
      "generateBlock",
      "generateRichText",
      "generatePageMeta",
      "generatePageOutline",
      "generatePageBlock",
    ],
    "agents/localizer": ["translateField", "translateRichText", "localizePage"],
    "agents/helpAssistant": ["answer"],
    "cms/aiJobs": ["startPageJob", "resumePageJob"],
  },
  S: {
    "cms/ai": ["isConfigured", "getModelsSettings"],
    "cms/aiSettings": [
      "setProductionAiConfiguration",
      "status",
      "providerModels",
      "setAssistant",
      "setAssistantLocalTool",
      "blockCreator",
      "setBlockCreator",
    ],
    "cms/aiConnections": ["validateProductionConnection"],
    "cms/agents": ["listAgents", "updateAgent", "getContentPresets"],
    // Owner session; null while AI is off, like getContentPresets.
    "agents/contentWriter": ["pageCreatorOfferedBlockTypes"],
    // Owner session, AI module effective; no API connection needed.
    "cms/aiLocalJobs": ["startLocalPageJob", "resumeLocalPageJob", "localPageJobRoute"],
    // A job waiting for review stays listed, reviewable, acceptable,
    // cancelable and dismissable while the AI key is gone.
    "cms/aiJobs": [
      "cancelPageJob",
      "dismissPageJob",
      "pageJobProgress",
      "pageJobResult",
      "acceptPageJob",
    ],
  },
  L: {
    "cms/ai": ["admitLocalAttempt"],
    "agents/localGeneration": ["preflight"],
  },
  X: {
    "cms/aiAuditLog": ["deleteAuditLogForUser"],
    "cms/ai": ["settleLocalAttempt"],
    "agents/localGeneration": ["recordAudit"],
    "agents/blockAuthor": ["canAuthorBlocks"],
    // The local runner has no session: the job's runner secret authorizes it.
    "cms/aiLocalJobs": [
      "localClaimUnit",
      "localHeartbeat",
      "localJobState",
      "localSaveUnit",
      "localFailUnit",
      "localReleaseUnit",
    ],
  },
} as const

// Same registration metadata seam as publicAuthorizationMatrix.test.ts;
// wrappers, namespace imports and re-exports are discovered by their value.
const functionModules = import.meta.glob([
  "../../cms/ai.ts",
  "../../cms/aiSettings.ts",
  "../../cms/aiJobs.ts",
  "../../cms/aiLocalJobs.ts",
  "../../cms/aiConnections.ts",
  "../../cms/aiAuditLog.ts",
  "../../cms/agents.ts",
  "../../agents/*.ts",
  "!../../agents/*.test.ts",
])
function publicFunctions(
  path: string,
  exports: Record<string, unknown>
): string[] {
  const found: string[] = []
  for (const [name, value] of Object.entries(exports)) {
    if (typeof value !== "function") continue
    const registered = value as {
      isPublic?: boolean
      isQuery?: boolean
      isMutation?: boolean
      isAction?: boolean
    }
    if (registered.isPublic !== true) continue
    if (!registered.isQuery && !registered.isMutation && !registered.isAction)
      throw new Error(`Unclassified registration: ${path}:${name}`)
    found.push(`${path}:${name}`)
  }
  return found
}
const root = process.cwd()
async function inventory(): Promise<string[]> {
  const found: string[] = []
  for (const [path, load] of Object.entries(functionModules)) {
    found.push(
      ...publicFunctions(
        path.slice("../../".length, -3),
        (await load()) as Record<string, unknown>
      )
    )
  }
  return found.sort()
}

function presentClassifications(
  classified: readonly string[],
  modulePaths: readonly string[]
): string[] {
  const presentModules = new Set(
    modulePaths.map((path) => path.slice("../../".length, -3))
  )
  return classified.filter((name) =>
    presentModules.has(name.slice(0, name.lastIndexOf(":")))
  )
}

test("every public AI function has exactly one C6 classification (32 plus S2a setup, the local job runner and the Page creator menu)", async () => {
  const classified = Object.values(groups)
    .flatMap((group) =>
      Object.entries(group).flatMap(([path, names]) =>
        names.map((name: string) => `${path}:${name}`)
      )
    )
    .sort()
  expect(classified).toHaveLength(48)
  expect(new Set(classified).size).toBe(48)
  expect(await inventory()).toEqual(
    presentClassifications(classified, Object.keys(functionModules))
  )
})

test("an unclassified public registration changes the inventory", () => {
  const surprise = Object.assign(() => null, { isPublic: true, isAction: true })
  expect(publicFunctions("cms/ai", { surprise })).toEqual(["cms/ai:surprise"])
})

test("absent modules are accepted but unclassified callables in present modules are rejected", () => {
  const classified = ["agents/sourceOnly:allowed", "cms/ai:known"]
  const expected = presentClassifications(classified, ["../../cms/ai.ts"])
  const known = Object.assign(() => null, { isPublic: true, isQuery: true })
  expect(publicFunctions("cms/ai", { known })).toEqual(expected)

  const surprise = Object.assign(() => null, { isPublic: true, isAction: true })
  expect(() =>
    expect(publicFunctions("cms/ai", { known, surprise })).toEqual(expected)
  ).toThrow()
})

test("S2b guarded action preparations use the signed AI gate", () => {
  for (const path of [
    "agents/contentWriter",
    "agents/localizer",
    "agents/helpAssistant",
    "agents/localGeneration",
    "cms/aiConnections",
  ]) {
    const source = readFileSync(join(root, `convex/${path}.ts`), "utf8")
    expect(source, path).toMatch(/requireOwnerAndOptionalModule\(ctx, "ai"/)
  }
})
