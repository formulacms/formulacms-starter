import { bindBlockFields, Buttons, KitImage, PageHeading, RichText, Text } from "@/components/block-kit"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { fixtureCardsDef, fixtureOpenerDef } from "./fixture-blocks"

/** Minimal test renderers use the real kit and descriptors, with no shipped block. */
export function FixtureOpener({ block, ctx }: { block: Block; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(fixtureOpenerDef, block as never)
  const content = <section><PageHeading ctx={ctx} /><Text fields={fields} fieldPath="primary.eyebrow" ctx={ctx} /><Text fields={fields} fieldPath="primary.eyebrowLinkLabel" ctx={ctx} /><RichText fields={fields} fieldPath="primary.description" as="p" ctx={ctx} /><Buttons fields={fields} fieldPath="items" ctx={ctx} /><KitImage fields={fields} fieldPath="primary.image" ctx={ctx} altFallback="" /></section>
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
export function FixtureCards({ block, ctx }: { block: Block; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(fixtureCardsDef, block as never)
  return <section><RichText fields={fields} fieldPath="primary.intro" ctx={ctx} /></section>
}
