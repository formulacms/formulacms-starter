import { expect, it } from "vitest"
import { resolveChecklistTarget, type ChecklistTarget } from "./checklist-target-label"

it("resolves a checklist label from the pure module in Node without a DOM or translation provider", () => {
  expect(typeof window).toBe("undefined")
  expect(typeof document).toBe("undefined")
  const target: ChecklistTarget = resolveChecklistTarget({
    code: "missing_required_block_field",
    severity: "blocker",
    message: "Missing image",
    params: { blockType: "hero", blockId: "hero-2", fieldName: "image", variant: "image" },
    field: "content.fr.blocks.hero.primary.image",
    locales: ["fr"],
  }, (key) => key, "fr", "en", "Field")
  expect(target).toEqual({ locale: "fr", blockId: "hero-2", fieldPath: "primary.image", label: "Bannière › Image", fieldLabel: "Bannière › Image" })
})
