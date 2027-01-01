import { currentBlocks } from "./current"
import { ConvexError } from "convex/values"
import { readBlockDefinition } from "./index"
import type { BlockStructure } from "./identity"
import { blockFieldGaps, fieldPath, isWarningGap } from "./requiredFields"

/** Publish admission; incomplete drafts remain saveable under the 2026-11-28 rule. */
export function assertRequiredBlockContent(locale: string, content: Record<string, unknown>, code: "PAGE_PUBLISH_BLOCKED" | "MENU_BLOCK_INCOMPLETE" = "PAGE_PUBLISH_BLOCKED"): void {
  const blocks = Array.isArray(content.blocks) ? currentBlocks(content.blocks, locale) as BlockStructure[] : []
  const blockers = blocks.flatMap((block) => {
    const def = readBlockDefinition(block.type)
    if (!def) throw new ConvexError("UNKNOWN_BLOCK_TYPE")
    return blockFieldGaps(def, block).filter((gap) => !isWarningGap(gap.code))
      .map((gap) => ({
        code: "missing_required_block_field",
        params: {
          blockType: gap.blockType, blockId: gap.blockId,
          fieldName: fieldPath(locale, block, gap.path).split(`.blocks.${block.type}.`)[1].replace(/^(primary|items)(?=\.|\[)/, "").replace(/^\./, ""),
          ...(gap.code === "link_pair" ? { variant: "link_pair" } :
            gap.kind === "image" ? { variant: "image" } :
            gap.kind === "relation" ? { variant: "relation" } : {}),
        },
        field: fieldPath(locale, block, gap.path),
      }))
  })
  if (blockers.length) throw new ConvexError({ code, locale, blockers })
}
