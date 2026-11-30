import { describe, expect, test } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

describe.each(["en", "fr"] as const)("Environment command guidance (%s)", (locale) => {
  const messages = locale === "en" ? en : fr
  test("every API setup guide explains interactive input and the site target", () => {
    const guides = messages.settings.ai.workbench.setupGuidance.production
    for (const guide of Object.values(guides)) {
      expect(guide).toMatch(/`npx convex env set [A-Z_]+`/)
      expect(guide).toContain(locale === "en" ? "asks for the value" : "demande la valeur")
      expect(guide).toContain(locale === "en" ? "development site" : "site de développement")
      expect(guide).toContain("--prod")
    }
  })
})
