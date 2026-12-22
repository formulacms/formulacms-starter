import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import ts from "typescript"
import { hasAiValue, readAiValue } from "./saved-values"
import { resolveAssistantInstructions } from "./task-profiles"
import en from "../../messages/admin/en.json"
import fr from "../../messages/admin/fr.json"

describe("AI defaults ownership boundary", () => {
  test("seeded EN and FR instructions contain no repeated sentence or superseded fact rule", async () => {
    const { aiDefaultOffers } = await import("./default-offers")
    for (const locale of ["en", "fr"] as const) {
      const mergedRule = locale === "en"
        ? "Never invent prices, dates, people, quotes or facts."
        : "N’inventez jamais de prix, de dates, de personnes, de citations ni de faits."
      const supersededRules = locale === "en"
        ? ["Never invent prices, dates or facts.", "Never invent prices, dates, people or quotes."]
        : ["N’inventez jamais de prix, de dates ni de faits.", "N’inventez jamais de prix, de dates, de personnes ni de citations."]
      for (const [id, text] of Object.entries(aiDefaultOffers(locale).instructions)) {
        const sentences = text.split(/(?<=[.!?])\s+/u)
        expect(sentences, `${locale}/${id}`).toEqual([...new Set(sentences)])
        for (const rule of supersededRules) expect(text).not.toContain(rule)
        if (id === "writing" || id === "pageCreator") {
          expect(sentences.filter((sentence) => sentence === mergedRule)).toHaveLength(1)
        }
      }
    }
  })

  test.each(["en", "fr"])("%s offers omit missing quotes instead of asking for placeholders", async (locale) => {
    const { aiDefaultOffers } = await import("./default-offers")
    const offers = aiDefaultOffers(locale)
    const quoteRule = locale === "en"
      ? "Do not invent a quote; leave it out if none is given."
      : "N’inventez pas de citation ; omettez-la si aucune n’est fournie."
    for (const presets of [offers.agents.content.writeBriefs, offers.agents.content.pageBriefs]) {
      expect(presets?.some((preset) => preset.body.includes(quoteRule))).toBe(true)
    }
    // Instructions prohibit placeholders; no template or preset may request one.
    for (const agent of Object.values(offers.agents)) {
      const texts = [agent.userPromptTemplate, ...[
        ...(agent.writeBriefs ?? []), ...(agent.refinePresets ?? []), ...(agent.pageBriefs ?? []),
      ].flatMap((preset) => [preset.label, preset.body])]
      for (const text of texts) expect(text).not.toMatch(/placeholder|texte de remplacement|citations? à fournir/iu)
    }
  })

  test("only the transactional seed and Reset screen import mother offers", () => {
    const paths = execFileSync("git", ["ls-files", "-z", "--", "*.ts", "*.tsx"], { encoding: "utf8" }).split("\0").filter(Boolean)
    const importers: string[] = []
    for (const path of paths) {
      if (path.startsWith("archive/")) continue
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
      for (const node of source.statements) {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /(?:^|\/)default-offers$/.test(node.moduleSpecifier.text)) importers.push(path)
      }
    }
    expect(importers.sort()).toEqual(["components/admin/ai-settings-screen.tsx", "convex/lib/ai/seedDefaults.ts"])
  })

  test("the registry owns no editable defaults and runners never read them", () => {
    const forbidden = /default(?:UserPromptTemplate|WriteBriefs|RefinePresets|PageBriefs)/
    expect(readFileSync("convex/lib/agents/registry.ts", "utf8")).not.toMatch(forbidden)
    for (const path of ["convex/agents/contentWriter.ts", "convex/agents/helpAssistant.ts", "convex/agents/localizer.ts", "convex/agents/localGeneration.ts", "convex/cms/aiJobs.ts"]) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(forbidden)
    }
    for (const messages of [en, fr]) for (const task of Object.values(messages.settings.aiScreen.tasks)) expect(task).not.toHaveProperty("prompt")
    expect(readFileSync("lib/ai/default-offers.ts", "utf8")).not.toMatch(/\bsection\b/i)
  })

  test("undefined alone is absent; saved empties and structured-looking text stay owner values", () => {
    expect(hasAiValue(undefined)).toBe(false)
    for (const value of ["", [], 0]) expect(hasAiValue(value)).toBe(true)
    expect(readAiValue(undefined, "")).toBe("")
    const empty: string[] = []
    expect(readAiValue(empty, ["fallback"])).toBe(empty)
    expect(readAiValue(0, 42)).toBe(0)
    for (const text of [undefined, "", " \n\t "]) expect(resolveAssistantInstructions("writing", text)).toBe("")
    const text = '<p>{"key": "value"}</p>\n\n[first](https://example.test)'
    expect(resolveAssistantInstructions("writing", text)).toBe(text)
  })
})
