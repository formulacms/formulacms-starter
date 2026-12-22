import { describe, expect, test } from "vitest"
import { appearanceError } from "./spacing-batch"

describe("spacing save failures", () => {
  test.each([
    ["unsafe-spacing", "This spacing change could affect other screen sizes. Discard it or ask your developer for help.", "Cette modification de l’espacement pourrait toucher d’autres tailles d’écran. Abandonnez-la ou demandez l’aide de votre développeur."],
    ["operation-conflict", "Some spacing changes conflict. Discard them, then try again.", "Des modifications d’espacement se contredisent. Abandonnez-les, puis réessayez."],
    ["overlapping-spans", "These spacing changes overlap and cannot be saved together. Discard them or ask your developer for help.", "Ces modifications d’espacement se chevauchent et ne peuvent pas être enregistrées ensemble. Abandonnez-les ou demandez l’aide de votre développeur."],
    ["renderer-lint", "This change cannot be saved because it would make the block invalid. Discard it or ask your developer for help.", "Cette modification ne peut pas être enregistrée car elle rendrait le bloc incorrect. Abandonnez-la ou demandez l’aide de votre développeur."],
    ["merge-conflict", "This change cannot be combined with the block’s existing appearance. Discard it or ask your developer for help.", "Cette modification ne peut pas être combinée avec l’apparence existante du bloc. Abandonnez-la ou demandez l’aide de votre développeur."],
    ["postcondition-mismatch", "The change did not produce the expected result. Discard it or ask your developer for help.", "La modification n’a pas produit le résultat attendu. Abandonnez-la ou demandez l’aide de votre développeur."],
  ])("explains %s consistently in both languages", (code, en, fr) => {
    expect(appearanceError("save", code, "en")).toBe(en)
    expect(appearanceError("save", code, "fr")).toBe(fr)
  })
})
