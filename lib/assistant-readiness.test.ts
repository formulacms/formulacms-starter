import { describe, expect, test } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import {
  assistantCardHref,
  assistantRecovery,
  assistantTitleKey,
  localToolRecovery,
  setupRecovery,
} from "./assistant-readiness"

// fix12 (owner, 2026-11-29): every "choose a provider" recovery names the
// assistant that needs it and opens that assistant's card.
describe("choose-provider recovery names its assistant", () => {
  test.each(["translation", "help", "pageCreator", "writing"] as const)("%s", (assistant) => {
    const recovery = assistantRecovery({ assistant, provider: "openrouter", providerRequired: true })
    expect(recovery).toEqual({
      action: "chooseProvider",
      provider: "openrouter",
      assistant,
      href: `/admin/settings/ai?tab=assistants#assistant-title-${assistant}`,
    })
    expect(assistantCardHref(assistant)).toBe(recovery.href)
  })

  test("other actions keep their own tab", () => {
    expect(assistantRecovery({ assistant: "translation", provider: "openrouter", word: "notSetUp" }).href).toBe(
      "/admin/settings/ai?tab=openrouter-api"
    )
    expect(localToolRecovery("claude", { status: "plan", modelsReady: true })).toEqual({
      action: "chooseModel",
      provider: "claude",
      href: "/admin/settings/ai?tab=assistants",
    })
  })

  test("a refusal keeps its assistant across the boundary", () => {
    const sent = assistantRecovery({ assistant: "help", provider: "anthropic", providerRequired: true })
    expect(setupRecovery({ data: { recovery: sent } })).toEqual(sent)
    // An unknown assistant is not trusted; a choose-provider refusal needs one.
    expect(setupRecovery({ data: { recovery: { ...sent, assistant: "other" } } })).toBeUndefined()
    expect(setupRecovery({ data: { recovery: { action: "chooseProvider", provider: "anthropic" } } })).toBeUndefined()
    expect(setupRecovery({ data: { recovery: { action: "addKey", provider: "anthropic" } } })).toEqual({
      action: "addKey",
      provider: "anthropic",
      href: "/admin/settings/ai?tab=anthropic-api",
    })
  })

  test.each([
    ["en", en, "Translation assistant: choose a provider in Settings › AI › Assistants"],
    ["fr", fr, "Assistant de traduction : choisissez un fournisseur dans Paramètres › IA › Assistants"],
  ] as const)("%s wording uses the card title", (_language, messages, expected) => {
    expect(assistantTitleKey("translation")).toBe("tasks.translation.title")
    const assistant = messages.settings.aiScreen.tasks.translation.title
    expect(messages.settings.aiScreen.recovery.chooseProvider.replace("{assistant}", assistant)).toBe(expected)
  })

  test("the Block creator title has its own key", () => {
    expect(assistantTitleKey("blockCreator")).toBe("blockCreator.title")
    expect(assistantTitleKey("help")).toBe("tasks.help.title")
  })
})
