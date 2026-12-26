import { vi } from "vitest"
import { bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { expect, it } from "vitest"
import { resolveChecklistTarget, type ChecklistTarget } from "./checklist-target-label"

it("resolves a checklist label from the pure module in Node without a DOM or translation provider", () => {
  expect(typeof window).toBe("undefined")
  expect(typeof document).toBe("undefined")
  const target: ChecklistTarget = resolveChecklistTarget({
    code: "missing_required_block_field",
    severity: "blocker",
    message: "Missing image",
    params: { blockType: bannerType, blockId: "hero-2", fieldName: "image", variant: "image" },
    field: "content.fr.blocks.screen-banner.primary.image",
    locales: ["fr"],
  }, (key) => key, "fr", "en", "Field")
  expect(target).toEqual({ locale: "fr", blockId: "hero-2", fieldPath: "primary.image", label: "Bandeau › Image", fieldLabel: "Bandeau › Image" })
})
