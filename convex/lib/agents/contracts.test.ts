import { describe, expect, test } from "vitest"
import en from "../../../messages/admin/en.json"
import fr from "../../../messages/admin/fr.json"
import { assistantInstructionsForProfile, ASSISTANT_DEFAULT_INSTRUCTIONS } from "../../../lib/ai/task-profiles"
import { jobGenerationInput, jobGenerationProfile } from "../../cms/aiJobs"
import { INSTALLED_BLOCK_TYPES } from "../blocks"
import { HELP_CORPUS } from "../help/corpus"
import { HELP_INTENTS } from "../help/intents"
import { buildPageOutlineGenerationInput } from "./contentWriterContract"
import {
  assertCompleteContract,
  ENFORCERS,
  PAGE_CREATOR_CONTRACT,
} from "./contracts"
import { AGENTS } from "./registry"

const NO_GUESS =
  "If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it."

describe("Page creator contract record", () => {
  test.each([
    ["en", en, "Page creator"],
    ["fr", fr, "Créateur de pages"],
  ] as const)("%s resolves the contract name used by Settings, New and Help", (_locale, messages, name) => {
    const resolved = PAGE_CREATOR_CONTRACT.displayNameKey.split(".").reduce<unknown>(
      (value, key) => value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined,
      messages
    )
    expect(resolved).toBe(name)
    expect(messages.settings.aiScreen.tasks.pageCreator.title).toBe(resolved)
    expect(messages.pages.aiWrite.button).toContain(name)
    expect(messages.pages.aiWrite.wizard.title).toContain(name)
    expect(messages.pages.aiWrite.localElsewhere).toContain(name)
    expect(messages.settings.aiScreen.redesign.keys.deploymentNote).toContain(name)
    expect(messages.help.questions.writeWithAi).toContain(name)
    for (const id of ["create-page", "write-with-ai"]) {
      expect(HELP_CORPUS.find((entry) => entry.id === id)!.body).toContain(name)
    }
  })

  test("Help offers Page creator from New for both capable types", () => {
    for (const id of ["create-page", "write-with-ai"]) {
      const body = HELP_CORPUS.find((entry) => entry.id === id)!.body
      expect(body).toContain(en.pages.aiWrite.button)
      expect(body).toContain("Page and Landing page")
      expect(body).not.toMatch(/Write page with AI|in.editor.*[Ww]rite/)
    }
    expect(HELP_INTENTS["create-page"].hint).toContain(en.pages.aiWrite.button)
  })

  test("is complete and every fixed rule names a registered enforcer", () => {
    expect(() => assertCompleteContract(PAGE_CREATOR_CONTRACT)).not.toThrow()
    for (const rule of [
      ...PAGE_CREATOR_CONTRACT.must,
      ...PAGE_CREATOR_CONTRACT.mustNot,
    ]) {
      expect(Object.hasOwn(ENFORCERS, rule.enforcer)).toBe(true)
      expect(ENFORCERS[rule.enforcer].description).not.toBe("")
      expect(ENFORCERS[rule.enforcer].modulePath).toMatch(/^convex\//)
    }
    expect(PAGE_CREATOR_CONTRACT.failure).toEqual({
      repairLimit: 1,
      onGap: "repair",
    })
    expect(PAGE_CREATOR_CONTRACT.ownerInstructions).toBe("below-fixed-rules")
    expect(ENFORCERS["prompt-only"].description).toContain("Prompt-only")
  })

  test("the no-guess rule follows Never invent and reaches the model's system prompt", () => {
    // Same composition as the runtime worker (convex/cms/aiJobs.ts): job input, then fixed rules before owner notes.
    const job = { kind: "write", outputContract: "page-creator", brief: "A bakery in Lyon", locale: "fr", title: "Bakery" } as const
    const unit = { index: 0, blockType: INSTALLED_BLOCK_TYPES[0], purpose: "Open the page" }
    const fixed = jobGenerationInput(job, unit, []).instructions
    for (const notes of [ASSISTANT_DEFAULT_INSTRUCTIONS.pageCreator, undefined]) {
      const sent = assistantInstructionsForProfile(jobGenerationProfile(job), notes, fixed)
      expect(sent).toContain(`\n- ${NO_GUESS}\n`)
      if (notes) expect(sent.indexOf(NO_GUESS)).toBeLessThan(sent.indexOf("Owner style notes"))
    }
    const outline = buildPageOutlineGenerationInput({ systemTemplate: AGENTS["page-creator"].defaultSystemPrompt, userTemplate: "{brief}", language: "French", brief: "A bakery", blockTypes: INSTALLED_BLOCK_TYPES })
    expect(outline.instructions).toContain(`\n- ${NO_GUESS}\n`)
    const at = PAGE_CREATOR_CONTRACT.mustNot.findIndex((rule) => rule.text.startsWith("Never invent"))
    expect(PAGE_CREATOR_CONTRACT.mustNot[at + 1]).toEqual({ text: NO_GUESS, enforcer: "prompt-only" })
  })

  test("the required-field rule is plain words and names the offered-block enforcer", () => {
    const rule = PAGE_CREATOR_CONTRACT.must.find((entry) => entry.text.includes("required field"))!
    expect(rule.text).toBe("Fill every required field you may write. Block types with a required field you may not write are not offered.")
    expect(rule.text).not.toMatch(/[a-z][A-Z]|_/)
    expect(rule.enforcer).toBe("offered-blocks")
    expect(ENFORCERS[rule.enforcer].description).toContain("pageCreatorBlockTypes")
    expect(ENFORCERS[rule.enforcer].description).toContain("every answer the prompt permits must be acceptable; checked on the fullest answer")
    expect(ENFORCERS[rule.enforcer].modulePath).toBe("convex/lib/agents/contentWriterContract.ts")
  })

  test.each([
    ["en", en],
    ["fr", fr],
  ] as const)("%s: no two task profiles share a label", (_locale, messages) => {
    const tasks = Object.values(messages.settings.ai.tasks).map((task) => task.label)
    const profiles = Object.values(messages.settings.ai.profiles)
    expect(new Set(tasks).size).toBe(tasks.length)
    expect(new Set(profiles).size).toBe(profiles.length)
    expect(messages.settings.ai.tasks["page-creation"].label).toBe(messages.settings.ai.profiles["page-creation"])
  })

  test.each(Object.keys(PAGE_CREATOR_CONTRACT))(
    "rejects a contract missing %s",
    (key) => {
      const incomplete = { ...PAGE_CREATOR_CONTRACT } as Record<string, unknown>
      delete incomplete[key]
      expect(() => assertCompleteContract(incomplete)).toThrow(
        "Incomplete agent contract"
      )
    }
  )

  test.each([
    { domain: { surfaces: ["Creator"] } },
    { domain: { worksOn: ["Draft"] } },
    { domain: { surfaces: [], worksOn: ["Draft"] } },
    { inputs: [" "] },
    { must: [{ text: "A rule" }] },
    { mustNot: [{ enforcer: "draft-only" }] },
    { must: [{ text: "A rule", enforcer: "unknown" }] },
    { must: [{ text: "A rule", enforcer: "toString" }] },
    { must: [] },
    { failure: { repairLimit: 2, onGap: "repair" } },
    { failure: { repairLimit: 1, onGap: "ignore" } },
    { failure: { repairLimit: 1 } },
    { ownerInstructions: "above-fixed-rules" },
    { displayNameKey: { en: "Creator" } },
  ])("rejects incomplete or invalid nested parts: %j", (change) => {
    expect(() =>
      assertCompleteContract({ ...PAGE_CREATOR_CONTRACT, ...change })
    ).toThrow()
  })

  test("allows a refusal contract and rejects non-record inputs", () => {
    expect(() =>
      assertCompleteContract({
        ...PAGE_CREATOR_CONTRACT,
        failure: { repairLimit: 1, onGap: "refuse" },
      })
    ).not.toThrow()
    for (const input of [null, undefined, [], "page-creator"]) {
      expect(() => assertCompleteContract(input)).toThrow()
    }
  })
})
