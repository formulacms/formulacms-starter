import { expect, test } from "vitest"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"

test("every registered block exposes Default only through 1.0 (D12)", async () => {
  const catalog = await readBlockPresentationCatalog()
  for (const type of REGISTERED_BLOCK_TYPES) {
    expect(catalog.entries.filter((entry) => entry.type === type).map(({ id, label }) => ({ id, label }))).toEqual([{ id: "default", label: "Default" }])
  }
})
