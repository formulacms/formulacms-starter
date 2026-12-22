import type { InstalledBlock } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
// The query-scoped renderer imports and registry below are GENERATED from
// lib/blocks/blocks.manifest.json by `pnpm blocks:sync` (Plan 032 Phase 1).
// @block-codegen:block-sim-renderer-imports:start
import { ContactForm as ContactFormRenderer } from "@/components/blocks/contact-form?tweak-loc"
import { Hero as HeroRenderer } from "@/components/blocks/hero?tweak-loc"
import { RichTextSection as RichTextRenderer } from "@/components/blocks/rich-text?tweak-loc"
// @block-codegen:block-sim-renderer-imports:end

// @block-codegen:block-sim-components:start
export const BLOCK_SIM_COMPONENTS = {
  "contact-form": (block, ctx) => <ContactFormRenderer block={block} ctx={ctx} />,
  "hero": (block, ctx) => <HeroRenderer block={block} ctx={ctx} />,
  "rich-text": (block, ctx) => <RichTextRenderer block={block} ctx={ctx} />,
} satisfies {
  [T in InstalledBlock["type"]]: (
    block: Extract<InstalledBlock, { type: T }>,
    ctx: BlockRenderContext
  ) => React.ReactNode
}
// @block-codegen:block-sim-components:end
