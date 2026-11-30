/// <reference types="vite/client" />
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { api, internal } from "./_generated/api"
import {
  ASSISTANT_DEFAULT_INSTRUCTIONS,
  ASSISTANT_IDS,
  assistantForProfile,
  taskProfileTuple,
  type AssistantId,
} from "../lib/ai/task-profiles"
import { composeRuntimeAssistant } from "./lib/ai"
import { resolveAssistantConfiguration } from "./lib/aiConfig"
import schema from "./schema"
import { signLocalAiAudit } from "./lib/localAiAuditProof"
import { seedCommunityOwner } from "../convexTestWithExplicitAdmin"
import { auditKindsForProfile } from "./agents/localGeneration"
import { DEV_TASK_PROFILE_KEYS } from "../scripts/lib/dev-ai-selection"

const modules = import.meta.glob("./**/*.ts")

/**
 * The one durable Community owner. Both identity fields are explicit and
 * shared, so `withIdentity(OWNER)` matches the seeded `cmsOwner` binding
 * exactly rather than relying on convex-test's `<issuer>|<subject>` default.
 */
const OWNER = {
  subject: "owner-1",
  tokenIdentifier: "owner-1",
  email: "owner@example.test",
}

async function setup(multilingual = false) {
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  await seedCommunityOwner(t, OWNER)
  await t.run((ctx) =>
    ctx.db.insert("cmsModuleState", {
      key: "owner",
      configurationVersion: 1,
      enabledModules: [
        { moduleId: "ai", configVersion: 1 },
        ...(multilingual ? [{ moduleId: "multilingual", configVersion: 1 }] : []),
      ],
    })
  )
  return t
}

describe("local generation preflight", () => {
  test.each(["field-translate", "page-translate"] as const)(
    "%s refuses when Multilingual is off, using the remote path's code",
    async (kind) => {
      const t = await setup()
      await expect(
        t.withIdentity(OWNER).action(api.agents.localGeneration.preflight, { kind })
      ).rejects.toThrow("CMS_MODULE_NOT_READY")
    }
  )

  test.each(["field-translate", "page-translate"] as const)(
    "%s is allowed when Multilingual is on without a ready provider",
    async (kind) => {
      const t = await setup(true)
      await expect(
        t.withIdentity(OWNER).action(api.agents.localGeneration.preflight, { kind })
      ).resolves.toMatchObject({ phase: "translation" })
    }
  )

  test.each([false, true])(
    "writing does not depend on Multilingual (enabled: %s)",
    async (multilingual) => {
      const t = await setup(multilingual)
      await expect(
        t.withIdentity(OWNER).action(api.agents.localGeneration.preflight, {
          kind: "field-generate",
        })
      ).resolves.toMatchObject({ profile: "editorial-copy" })
    }
  )

  test.each(["mechanical-translation", "brand-translation"] as const)(
    "direct local admission for %s refuses when Multilingual is off before writes",
    async (profile) => {
      const t = await setup()
      await expect(
        t.withIdentity(OWNER).mutation(api.cms.ai.admitLocalAttempt, {
          request: {
            attemptKey: `multilingual-off-${profile}`,
            provider: "openai",
            modelId: taskProfileTuple("openai", profile).model,
            lane: "local-build",
            profile,
            phase: "translation",
            inputTokens: 1,
            imageTokens: 0,
            maxOutputTokens: 1,
          },
        })
      ).rejects.toThrow("CMS_MODULE_NOT_READY")
      expect(
        await t.run((ctx) => ctx.db.query("aiSpendingAttempts").first())
      ).toBeNull()
      expect(
        await t.run((ctx) => ctx.db.query("aiSpendingMonths").first())
      ).toBeNull()
    }
  )

  test("returns only task-scoped prompt and brand configuration", async () => {
    const t = await setup()
    await t.run(async (ctx) => {
      await ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        brandVoice: "Warm, direct, and specific.",
        aiProvider: "legacy-provider",
        aiDefaultModel: "production-only-model",
        aiRuntime: {
          selectedProvider: "openrouter",
          providerDefaults: {
            openrouter: {
              mode: "catalog",
              provider: "openrouter",
              model: "production/provider-model",
            },
          },
        },
        updatedAt: 1,
      })
      await ctx.db.insert("agentConfigs", {
        agent: "content",
        model: "production-agent-model",
        userPromptTemplate: "Saved brief: {brief}",
        updatedAt: 1,
      })
    })

    const asOwner = t.withIdentity(OWNER)
    const result = await asOwner.action(api.agents.localGeneration.preflight, {
      kind: "field-generate",
    })

    expect(result).toEqual({
      profile: "editorial-copy",
      phase: "content-generation",
      userPromptTemplate: "Saved brief: {brief}",
      brandVoice: "Warm, direct, and specific.",
      // Nothing saved: the same code default the Convex jobs send.
      assistantInstructions: ASSISTANT_DEFAULT_INSTRUCTIONS.writing,
    })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain("production-only-model")
    expect(serialized).not.toContain("production-agent-model")
    expect(serialized).not.toContain("production/provider-model")
    expect(serialized).not.toContain("selectedProvider")
    expect(serialized).not.toContain("modelOverrides")
  })

  test("derives every owner task profile and phase from the operation", async () => {
    const t = await setup(true)
    await t.run(async (ctx) => {
      await ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        brandVoice: "Use the configured brand voice.",
        aiProvider: "legacy-provider",
        updatedAt: 1,
      })
      await Promise.all([
        ctx.db.insert("agentConfigs", {
          agent: "translation",
          userPromptTemplate: "Translate saved: {text}",
          updatedAt: 1,
        }),
        ctx.db.insert("agentConfigs", {
          agent: "content",
          userPromptTemplate: "Content saved: {brief}",
          updatedAt: 1,
        }),
        ctx.db.insert("agentConfigs", {
          agent: "page-creator",
          userPromptTemplate: "Page saved: {brief}",
          updatedAt: 1,
        }),
        ctx.db.insert("agentConfigs", {
          agent: "help-assistant",
          userPromptTemplate: "Help saved: {question}",
          updatedAt: 1,
        }),
      ])
    })

    const asOwner = t.withIdentity(OWNER)
    const cases = [
      [
        "field-translate",
        "mechanical-translation",
        "translation",
        "Translate saved: {text}",
        null,
      ],
      [
        "page-translate",
        "brand-translation",
        "translation",
        "Translate saved: {text}",
        null,
      ],
      [
        "field-refine",
        "editorial-copy",
        "content-refinement",
        null,
        "Use the configured brand voice.",
      ],
      [
        "block-generate",
        "editorial-copy",
        "content-generation",
        "Content saved: {brief}",
        "Use the configured brand voice.",
      ],
      [
        "page-generate-fill",
        "page-creation",
        "page-fill",
        "Page saved: {brief}",
        "Use the configured brand voice.",
      ],
      [
        "page-generate-meta",
        "structured-outline-meta",
        "page-meta",
        null,
        "Use the configured brand voice.",
      ],
      [
        "page-generate-outline",
        "page-creation",
        "page-outline",
        "Page saved: {brief}",
        "Use the configured brand voice.",
      ],
      [
        "help-answer",
        "grounded-help",
        "help-answer",
        "Help saved: {question}",
        null,
      ],
    ] as const

    for (const [
      kind,
      profile,
      phase,
      userPromptTemplate,
      brandVoice,
    ] of cases) {
      const result = await asOwner.action(
        api.agents.localGeneration.preflight,
        { kind }
      )
      expect(result).toMatchObject({
        profile,
        phase,
        userPromptTemplate,
        brandVoice,
      })
      expect(result).not.toHaveProperty("audit")
      // Only the page planner reads the archived blocks (batch 3t).
      expect(Object.hasOwn(result, "archivedBlockTypes"), kind).toBe(kind === "page-generate-outline")
    }
  })

  const KINDS = [
    "field-translate",
    "page-translate",
    "field-generate",
    "field-refine",
    "block-generate",
    "page-generate-fill",
    "page-generate-meta",
    "page-generate-outline",
    "help-answer",
  ] as const

  const SAVED_INSTRUCTIONS: Record<AssistantId, string> = {
    pageCreator: "Page style.",
    writing: "  Write for local families.  ",
    translation: "Keep the tone formal.",
    help: "Answer in two sentences.",
  }

  test("returns the saved Instructions of the assistant the Convex route uses", async () => {
    const t = await setup(true)
    const runtime = {
      assistants: {
        pageCreator: { instructions: SAVED_INSTRUCTIONS.pageCreator },
        writing: { instructions: SAVED_INSTRUCTIONS.writing },
        translation: { instructions: SAVED_INSTRUCTIONS.translation },
        help: { instructions: SAVED_INSTRUCTIONS.help },
      },
    }
    await t.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        aiRuntime: runtime,
        updatedAt: 1,
      })
    )
    const configuration = resolveAssistantConfiguration(
      runtime,
      [],
      new Set(ASSISTANT_IDS)
    )
    const asOwner = t.withIdentity(OWNER)

    for (const kind of KINDS) {
      const result = await asOwner.query(
        internal.agents.localGeneration.prepare,
        { kind }
      )
      const id = assistantForProfile(result.profile)!
      const viaJobs = composeRuntimeAssistant(
        runtime,
        configuration.assistants.find((entry) => entry.id === id)!,
        false,
        false
      ).instructions
      expect(result.assistantInstructions).toBe(viaJobs)
      expect(result.assistantInstructions).toBe(SAVED_INSTRUCTIONS[id].trim())
    }
  })

  test("returns null when the saved Instructions are empty", async () => {
    const t = await setup()
    await t.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        aiRuntime: { assistants: { help: { instructions: "   " } } },
        updatedAt: 1,
      })
    )
    const result = await t
      .withIdentity(OWNER)
      .action(api.agents.localGeneration.preflight, { kind: "help-answer" })
    expect(result.assistantInstructions).toBeNull()
  })

  test("does not return Instructions to a caller who is not the owner", async () => {
    const t = await setup()
    await t.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        aiRuntime: { assistants: { help: { instructions: "Private text." } } },
        updatedAt: 1,
      })
    )
    await expect(
      t.action(api.agents.localGeneration.preflight, { kind: "help-answer" })
    ).rejects.toThrow()
    await expect(
      t
        .withIdentity({
          subject: "someone-else",
          tokenIdentifier: "someone-else",
          email: "other@example.test",
        })
        .action(api.agents.localGeneration.preflight, { kind: "help-answer" })
    ).rejects.toThrow()
  })

  test("refuses the Block creator kinds, which have their own Instructions", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    for (const kind of ["block-spec", "block-renderer"] as const) {
      await expect(
        asOwner.action(api.agents.localGeneration.preflight, { kind })
      ).rejects.toThrow(/Block creator does not use preflight/)
    }
    // A caller who is not the owner is refused before that message.
    await expect(
      t.action(api.agents.localGeneration.preflight, { kind: "block-spec" })
    ).rejects.toThrow()
  })

  // Frozen Team role evidence; re-home under T01/F04 without weakening it
  // into Community owner-only assertions. The preserved intent is that an
  // *editor* tier — not the installation owner — reaches preflight and gets
  // the same task-scoped envelope. Community resolves no editor role, so
  // there is no Community authority this can assert against today.
  test.skip("derives every editor task profile and phase from the operation", async () => {
    const t = convexTest(schema, modules)
    rateLimiterTest.register(t)
    await t.run(async (ctx) => {
      await ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        brandVoice: "Use the configured brand voice.",
        updatedAt: 1,
      })
      await ctx.db.insert("agentConfigs", {
        agent: "content",
        userPromptTemplate: "Content saved: {brief}",
        updatedAt: 1,
      })
    })

    const asEditor = t.withIdentity({
      subject: "editor-1",
      tokenIdentifier: "editor-1",
      email: "editor@example.test",
    })

    await expect(
      asEditor.action(api.agents.localGeneration.preflight, {
        kind: "block-generate",
      })
    ).resolves.toMatchObject({
      profile: "editorial-copy",
      phase: "content-generation",
      userPromptTemplate: "Content saved: {brief}",
      brandVoice: "Use the configured brand voice.",
    })
  })
})

describe("local generation audit ingress", () => {
  beforeEach(() => {
    vi.stubEnv("CONTACT_IP_PROOF_SECRET", "test-local-ai-audit-proof-secret")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test("rejects direct authenticated audit calls with forged valid-looking identity", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)

    const forgedEvent = {
      kind: "help-answer" as const,
      selectedEngine: "claude-cli" as const,
      selectedModel: "private-customer-identifier",
      selectedReasoning: "low" as const,
      actualEngine: "claude-cli" as const,
      actualModel: "claude-haiku-4-5",
      actualReasoning: "low" as const,
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
    }

    await expect(
      asOwner.mutation(api.agents.localGeneration.recordAudit, forgedEvent)
    ).rejects.toThrow(/server proof/i)

    const signedLegitimateEvent = await signLocalAiAudit({
      ...forgedEvent,
      selectedModel: "haiku",
    })
    await expect(
      asOwner.mutation(api.agents.localGeneration.recordAudit, {
        ...signedLegitimateEvent,
        selectedModel: forgedEvent.selectedModel,
      })
    ).rejects.toThrow(/server proof/i)

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(0)
  })

  test("records a same-locale page translation without fabricated generation identity", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const noGeneration = {
      kind: "page-translate" as const,
      selectedEngine: "openrouter-api" as const,
      selectedReasoning: "medium" as const,
      attempts: 0 as const,
      tokenUsage: {},
      success: true,
    }

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit(noGeneration)
      )
    ).resolves.toBeNull()

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: "page-translate",
      profile: "brand-translation",
      selectedEngine: "openrouter-api",
      selectedReasoning: "medium",
      attempts: 0,
      tokenUsage: {},
      success: true,
    })
    expect(rows[0]!.actualEngine).toBeUndefined()
    expect(rows[0]!.identityEvidence).toBeUndefined()

    for (const invalid of [
      { ...noGeneration, kind: "field-translate" as const },
      { ...noGeneration, attempts: 1 as const },
      { ...noGeneration, actualEngine: "openrouter-api" as const },
      { ...noGeneration, actualReasoning: "medium" as const },
      { ...noGeneration, identityEvidence: "runtime-observed" as const },
      { ...noGeneration, tokenUsage: { totalTokens: 0 } },
      { ...noGeneration, errorCode: "TIMEOUT" as const },
    ]) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit(invalid)
        )
      ).rejects.toThrow(/identity|no-generation|zero-attempt/i)
    }
  })

  test("persists only a page-fill SHA-256 brief hash", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const briefHash =
      "a7be5022f2a7eb55fe155382755b81370041a163fa0199e921c23b923f78b554"
    const event = {
      kind: "page-generate-fill" as const,
      briefHash,
      blockCount: 1,
      selectedEngine: "codex-cli" as const,
      selectedReasoning: "medium" as const,
      identityEvidence: "selected-only" as const,
      attempts: 1 as const,
      tokenUsage: { promptTokens: 30, completionTokens: 8, totalTokens: 38 },
      success: true,
    }

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit(event)
      )
    ).resolves.toBeNull()
    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: "page-generate-fill",
      briefHash,
      blockCount: 1,
    })

    for (const invalid of [
      { ...event, briefHash: "private customer brief" },
      { ...event, briefHash: briefHash.toUpperCase() },
      { ...event, kind: "field-generate" as const },
    ]) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit(invalid)
        )
      ).rejects.toThrow(/brief hash|sha-256|page fill/i)
    }
  })

  test("persists a lowercase SHA-256 outline brief hash", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const briefHash =
      "76f5e757fd4613caa049ba941e198dad51ecfda0ea0dc3d768a9727c4b575470"
    const event = {
      kind: "page-generate-outline" as const,
      briefHash,
      blockCount: 2,
      selectedEngine: "claude-cli" as const,
      selectedReasoning: "medium" as const,
      actualEngine: "claude-cli" as const,
      actualReasoning: "medium" as const,
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: { promptTokens: 40, completionTokens: 25, totalTokens: 65 },
      success: true,
    }

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit(event)
      )
    ).resolves.toBeNull()
    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: "page-generate-outline",
      briefHash,
      blockCount: 2,
    })

    const { briefHash: removedBriefHash, ...withoutHash } = event
    expect(removedBriefHash).toBe(briefHash)
    for (const invalid of [
      withoutHash,
      { ...event, briefHash: "private customer brief" },
      { ...event, briefHash: briefHash.toUpperCase() },
    ]) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit(invalid)
        )
      ).rejects.toThrow(/brief hash|sha-256|page outline/i)
    }
  })

  test("derives authenticated local metadata and rejects customer content", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const event = {
      kind: "help-answer" as const,
      selectedEngine: "claude-cli" as const,
      selectedModel: "haiku",
      selectedReasoning: "low" as const,
      actualEngine: "claude-cli" as const,
      actualModel: "claude-haiku-4-5",
      actualReasoning: "low" as const,
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: { promptTokens: 12, completionTokens: 18, totalTokens: 30 },
      success: true,
    }

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit(event)
      )
    ).resolves.toBeNull()

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      authId: "owner-1",
      kind: "help-answer",
      profile: "grounded-help",
      phase: "help-answer",
      selectedLane: "local-build",
      selectedEngine: "claude-cli",
      selectedModel: "haiku",
      selectedReasoning: "low",
      actualEngine: "claude-cli",
      actualModel: "claude-haiku-4-5",
      actualReasoning: "low",
      identityEvidence: "transcript-observed",
      attempts: 1,
      tokenUsage: { promptTokens: 12, completionTokens: 18, totalTokens: 30 },
      success: true,
      blockCount: 0,
      modelId: "claude-cli",
    })
    expect(rows[0]!.selectedProvider).toBeUndefined()
    expect(rows[0]!.actualProvider).toBeUndefined()

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit({
          ...event,
          prompt: "private customer prompt",
          output: "private generated output",
        } as typeof event)
      )
    ).rejects.toThrow(/ArgumentValidationError|Validator error/)

    for (const injected of [
      { selectedModel: "private customer prompt" },
      { briefHash: "private-customer-prompt" },
      { errorCode: "private-customer-prompt" },
    ]) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit({
            ...event,
            ...injected,
          } as typeof event)
        )
      ).rejects.toThrow(
        /ArgumentValidationError|Validator error|Only page fill|bounded model identifier/
      )
    }

    const serialized = JSON.stringify(
      await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    )
    expect(serialized).not.toContain("private customer prompt")
    expect(serialized).not.toContain("private generated output")
  })

  test("records how a local tool run was funded and refuses funding on API engines", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const claudeRun = {
      kind: "help-answer" as const,
      selectedEngine: "claude-cli" as const,
      selectedModel: "haiku",
      actualEngine: "claude-cli" as const,
      actualModel: "claude-haiku-4-5",
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
    }
    const codexRun = {
      kind: "help-answer" as const,
      selectedEngine: "codex-cli" as const,
      identityEvidence: "selected-only" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
    }

    for (const funding of ["plan", "api-key", "unknown"] as const) {
      await asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit({ ...claudeRun, funding })
      )
    }
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({ ...codexRun, funding: "api-key" as const })
    )
    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(
      rows.map((row) => [row.selectedEngine, row.funding])
    ).toEqual([
      ["claude-cli", "plan"],
      ["claude-cli", "api-key"],
      ["claude-cli", "unknown"],
      ["codex-cli", "api-key"],
    ])

    // An API engine has spending records; its audit row never carries funding.
    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit({
          kind: "help-answer" as const,
          selectedEngine: "openrouter-api" as const,
          actualEngine: "openrouter-api" as const,
          identityEvidence: "runtime-observed" as const,
          attempts: 1 as const,
          tokenUsage: {},
          success: true,
          funding: "plan" as const,
        })
      )
    ).rejects.toThrow(/may record its funding/)

    // Funding is part of the signed event: it cannot be changed afterwards.
    const signed = await signLocalAiAudit({
      ...claudeRun,
      funding: "api-key" as const,
    })
    await expect(
      asOwner.mutation(api.agents.localGeneration.recordAudit, {
        ...signed,
        funding: "plan" as const,
      })
    ).rejects.toThrow(/server proof/i)
    await expect(
      asOwner.mutation(api.agents.localGeneration.recordAudit, {
        ...signed,
        funding: "free" as never,
      })
    ).rejects.toThrow(/ArgumentValidationError|Validator error/)
    expect(
      await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    ).toHaveLength(4)
  })

  test("records Block creator runs for local tools with funding, and for API engines without it", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const claudeRun = {
      selectedEngine: "claude-cli" as const,
      selectedModel: "haiku",
      actualEngine: "claude-cli" as const,
      actualModel: "claude-haiku-4-5",
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
      funding: "plan" as const,
    }
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({ ...claudeRun, kind: "block-spec" as const })
    )
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({
        ...claudeRun,
        kind: "block-renderer" as const,
        funding: "api-key" as const,
      })
    )
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({
        kind: "block-spec" as const,
        selectedEngine: "codex-cli" as const,
        identityEvidence: "selected-only" as const,
        attempts: 1 as const,
        tokenUsage: {},
        success: true,
        funding: "unknown" as const,
      })
    )
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({
        kind: "block-renderer" as const,
        selectedEngine: "openrouter-api" as const,
        actualEngine: "openrouter-api" as const,
        identityEvidence: "runtime-observed" as const,
        attempts: 1 as const,
        tokenUsage: {},
        success: true,
      })
    )
    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(
      rows.map((row) => [row.kind, row.phase, row.selectedEngine, row.funding])
    ).toEqual([
      ["block-author-propose", "block-spec", "claude-cli", "plan"],
      ["block-author-propose", "renderer-jsx", "claude-cli", "api-key"],
      ["block-author-propose", "block-spec", "codex-cli", "unknown"],
      ["block-author-propose", "renderer-jsx", "openrouter-api", undefined],
    ])
    // The audit table has no Block creator profile; the phase names the step.
    expect(rows.every((row) => row.profile === undefined)).toBe(true)
    expect(rows.every((row) => row.selectedLane === "local-build")).toBe(true)

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit({
          kind: "block-spec" as const,
          selectedEngine: "openrouter-api" as const,
          actualEngine: "openrouter-api" as const,
          identityEvidence: "runtime-observed" as const,
          attempts: 1 as const,
          tokenUsage: {},
          success: true,
          funding: "plan" as const,
        })
      )
    ).rejects.toThrow(/may record its funding/)
  })

  test("refuses a Block creator audit without the owner", async () => {
    const t = await setup()
    const signed = await signLocalAiAudit({
      kind: "block-renderer" as const,
      selectedEngine: "claude-cli" as const,
      actualEngine: "claude-cli" as const,
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
      funding: "plan" as const,
    })
    await expect(
      t.mutation(api.agents.localGeneration.recordAudit, signed)
    ).rejects.toThrow()
    await expect(
      t
        .withIdentity({
          subject: "someone-else",
          tokenIdentifier: "someone-else",
          email: "other@example.test",
        })
        .mutation(api.agents.localGeneration.recordAudit, signed)
    ).rejects.toThrow()
    expect(
      await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    ).toHaveLength(0)
  })

  describe("audit after the access token expired (signed owner authorization)", () => {
    const run = {
      kind: "block-spec" as const,
      selectedEngine: "claude-cli" as const,
      selectedModel: "haiku",
      actualEngine: "claude-cli" as const,
      actualModel: "claude-haiku-4-5",
      identityEvidence: "transcript-observed" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
      funding: "plan" as const,
    }
    const signedRun = (extra: Record<string, unknown>) =>
      signLocalAiAudit({ ...run, ...extra })

    test("accepts a fresh signed owner authorization with no session, once per attempt", async () => {
      const t = await setup()
      const ownerAuthId = await t.run(async (ctx) => {
        const rows = await ctx.db.query("cmsOwner").collect()
        return rows[0]!.authId
      })
      const signed = await signedRun({
        authId: ownerAuthId,
        authorizedAt: Date.now() - 4 * 60 * 1000,
        attemptId: "run-1",
      })
      await t.mutation(api.agents.localGeneration.recordAudit, signed)
      const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        authId: ownerAuthId,
        attemptId: "run-1",
        selectedLane: "local-build",
        funding: "plan",
      })
      // The same signed audit cannot be replayed.
      await expect(
        t.mutation(api.agents.localGeneration.recordAudit, signed)
      ).rejects.toThrow(/already recorded/)
      expect(
        await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
      ).toHaveLength(1)
    })

    test("refuses a stale, non-owner, unsigned, unbound or forged authorization", async () => {
      const t = await setup()
      const ownerAuthId = await t.run(
        async (ctx) => (await ctx.db.query("cmsOwner").collect())[0]!.authId
      )
      const record = (event: object) =>
        t.mutation(api.agents.localGeneration.recordAudit, event as never)
      // Older than 10 minutes.
      await expect(
        record(
          await signedRun({
            authId: ownerAuthId,
            authorizedAt: Date.now() - 11 * 60 * 1000,
            attemptId: "stale",
          })
        )
      ).rejects.toThrow(/recent owner authorization/)
      // Signed for someone who is not the owner.
      await expect(
        record(
          await signedRun({
            authId: "someone-else",
            authorizedAt: Date.now(),
            attemptId: "other",
          })
        )
      ).rejects.toThrow(/not the owner's/)
      // No attempt identifier, so no replay guard.
      await expect(
        record(
          await signedRun({ authId: ownerAuthId, authorizedAt: Date.now() })
        )
      ).rejects.toThrow(/attempt identifier/)
      // Only half of the authorization.
      await expect(
        record(await signedRun({ authId: ownerAuthId, attemptId: "half" }))
      ).rejects.toThrow(/both the owner and its time/)
      // Anonymous with no signed fields: the unchanged public refusal.
      await expect(
        record(await signedRun({ attemptId: "anon" }))
      ).rejects.toMatchObject({ data: "UNAUTHENTICATED" })
      // Bad signature: authorization changed after signing.
      const signed = await signedRun({
        authId: ownerAuthId,
        authorizedAt: Date.now(),
        attemptId: "forged",
      })
      await expect(
        record({ ...signed, authorizedAt: Date.now() + 1000 })
      ).rejects.toThrow(/server proof/i)
      expect(
        await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
      ).toHaveLength(0)
    })

    test("stores one tool-run audit per attempt on both paths, and leaves API engines unchanged", async () => {
      const kinds = [
        { kind: "help-answer" as const },
        { kind: "block-spec" as const },
        { kind: "block-renderer" as const },
        {
          kind: "field-generate" as const,
        },
      ]
      const t = await setup()
      const asOwner = t.withIdentity(OWNER)
      const ownerAuthId = await t.run(
        async (ctx) => (await ctx.db.query("cmsOwner").collect())[0]!.authId
      )
      const count = () =>
        t.run(async (ctx) => (await ctx.db.query("aiAuditLog").collect()).length)
      let expected = 0
      for (const { kind } of kinds) {
        // (a) live session + attemptId, no admitted attempt: one row; replay refused.
        const live = await signedRun({ kind, attemptId: `live-${kind}` })
        await asOwner.mutation(api.agents.localGeneration.recordAudit, live)
        expected += 1
        expect(await count()).toBe(expected)
        await expect(
          asOwner.mutation(api.agents.localGeneration.recordAudit, live)
        ).rejects.toThrow(/already recorded/)
        // (b) no session + signed authorization: one row; replay refused.
        const signed = await signedRun({
          kind,
          authId: ownerAuthId,
          authorizedAt: Date.now(),
          attemptId: `signed-${kind}`,
        })
        await t.mutation(api.agents.localGeneration.recordAudit, signed)
        expected += 1
        expect(await count()).toBe(expected)
        await expect(
          t.mutation(api.agents.localGeneration.recordAudit, signed)
        ).rejects.toThrow(/already recorded/)
        expect(await count()).toBe(expected)
      }
      // API engine, unadmitted attempt: dropped as before (no row, no error).
      const recordAuditRef = api.agents.localGeneration.recordAudit
      const apiRun = {
        kind: "help-answer" as const,
        selectedEngine: "openrouter-api" as const,
        actualEngine: "openrouter-api" as const,
        identityEvidence: "runtime-observed" as const,
        attempts: 1 as const,
        tokenUsage: {},
        success: true,
        attemptId: "api-unadmitted",
      }
      await asOwner.mutation(
        recordAuditRef,
        await signLocalAiAudit(apiRun)
      )
      expect(await count()).toBe(expected)
    })

    test("keeps the live-session behavior and checks a signed owner against it", async () => {
      const t = await setup()
      const asOwner = t.withIdentity(OWNER)
      const ownerAuthId = await t.run(
        async (ctx) => (await ctx.db.query("cmsOwner").collect())[0]!.authId
      )
      // Unsigned authorization with a session: as before.
      await asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signedRun({})
      )
      // Matching signed owner with a session: accepted.
      await asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signedRun({ authId: ownerAuthId, authorizedAt: Date.now() })
      )
      // A signed owner that differs from the session is refused.
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signedRun({ authId: "someone-else", authorizedAt: Date.now() })
        )
      ).rejects.toThrow(/does not match the session/)
      expect(
        await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
      ).toHaveLength(2)
    })
  })

  test("keeps existing kinds stored under their own name and profile", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    await asOwner.mutation(
      api.agents.localGeneration.recordAudit,
      await signLocalAiAudit({
        kind: "help-answer" as const,
        selectedEngine: "codex-cli" as const,
        identityEvidence: "selected-only" as const,
        attempts: 1 as const,
        tokenUsage: {},
        success: true,
      })
    )
    const [row] = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(row).toMatchObject({
      kind: "help-answer",
      profile: "grounded-help",
      phase: "help-answer",
    })
  })

  test("every profile a local tool can run has an audit kind", () => {
    for (const profile of DEV_TASK_PROFILE_KEYS) {
      expect(auditKindsForProfile(profile).length, profile).toBeGreaterThan(0)
    }
  })

  test("still reads audit rows written before funding existed", async () => {
    const t = await setup()
    await t.run(async (ctx) => {
      await ctx.db.insert("aiAuditLog", {
        authId: "owner-1",
        kind: "help-answer",
        blockCount: 0,
        modelId: "claude-cli",
        selectedEngine: "claude-cli",
        tokenUsage: {},
        success: true,
        createdAt: 1,
      })
    })
    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]!.funding).toBeUndefined()
  })

  test("rejects identity evidence that the selected engine cannot provide", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)

    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit({
          kind: "help-answer",
          selectedEngine: "codex-cli",
          selectedReasoning: "low",
          identityEvidence: "transcript-observed",
          attempts: 1,
          tokenUsage: {},
          success: true,
        })
      )
    ).rejects.toThrow(/selected-only/i)

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(0)
  })

  test("rejects unbounded or non-integer audit counts", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const event = {
      kind: "help-answer" as const,
      selectedEngine: "codex-cli" as const,
      selectedReasoning: "low" as const,
      identityEvidence: "selected-only" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
    }

    for (const invalid of [
      { blockCount: -1 },
      { blockCount: 1.5 },
      { tokenUsage: { promptTokens: Number.NaN } },
      { tokenUsage: { totalTokens: 1_000_000_001 } },
    ]) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit({
            ...event,
            ...invalid,
          })
        )
      ).rejects.toThrow(/bounded non-negative integers/i)
    }

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(0)
  })

  test("rate-limits the independently callable audit ingress", async () => {
    const t = await setup()
    const asOwner = t.withIdentity(OWNER)
    const event = {
      kind: "help-answer" as const,
      selectedEngine: "codex-cli" as const,
      selectedReasoning: "low" as const,
      identityEvidence: "selected-only" as const,
      attempts: 1 as const,
      tokenUsage: {},
      success: true,
    }

    for (let index = 0; index < 20; index += 1) {
      await expect(
        asOwner.mutation(
          api.agents.localGeneration.recordAudit,
          await signLocalAiAudit(event)
        )
      ).resolves.toBeNull()
    }
    await expect(
      asOwner.mutation(
        api.agents.localGeneration.recordAudit,
        await signLocalAiAudit(event)
      )
    ).rejects.toThrow(/RateLimited|aiAuditPerUser/)

    const rows = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
    expect(rows).toHaveLength(20)
  })
})
