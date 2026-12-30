// Blocks as the old converter of From code wrote them. From code stopped using it in release 0.5.5. Such blocks stand in the sites of owners,
// so every check on a saved block must go on taking them. The name says what was in the pasted section.
import type { BlockSpec } from "@/lib/blocks/authoring/scaffold"
import blocks from "./converted-blocks.json"

export function convertedBlock(name: keyof typeof blocks) {
  return structuredClone(blocks[name]) as unknown as { spec: BlockSpec; body: string; css?: string }
}
