import { bindBlockFields, Buttons, KitImage, RichText, Text } from "@/components/block-kit"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { asFixtureCards, fixtureCardsDef, fixtureHeroDef } from "./fixture-blocks"

/** Minimal test renderers use the real kit and descriptors, with no shipped block. */
export function FixtureHero({ block, ctx }: { block: Block; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(fixtureHeroDef, block as never)
  const content = <section><RichText fields={fields} fieldPath="primary.heading" ctx={ctx} /><Text fields={fields} fieldPath="primary.eyebrow" ctx={ctx} /><Text fields={fields} fieldPath="primary.eyebrowLinkLabel" ctx={ctx} /><RichText fields={fields} fieldPath="primary.description" as="p" ctx={ctx} /><Buttons fields={fields} fieldPath="items" ctx={ctx} /><KitImage fields={fields} fieldPath="primary.image" ctx={ctx} altFallback="" /></section>
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
export function FixtureCards({ block, ctx }: { block: Block; ctx: BlockRenderContext }) {
  const fields = bindBlockFields(fixtureCardsDef, block as never)
  return <section><RichText fields={fields} fieldPath="primary.intro" ctx={ctx} /></section>
}
/** Parts that open and close, as a pasted section has them: one group, the first one open. */
export function FixtureParts({ block, ctx, native = true }: { block: Block; ctx: BlockRenderContext; native?: boolean }) {
  const cards = asFixtureCards(block)
  const fields = bindBlockFields(fixtureCardsDef, block as never)
  const content = <section>{cards.items.map((_, index) => {
    const title = <RichText fields={fields} fieldPath={`items[${index}].title`} ctx={ctx} />
    const body = <div><RichText fields={fields} fieldPath={`items[${index}].body`} ctx={ctx} /></div>
    return native
      ? <details key={index} name={`group-${cards.id}`} open={index === 0}><summary>{title}</summary>{body}</details>
      : <div key={index}>{title}{body}</div>
  })}</section>
  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
}
/** jsdom opens and closes a `details`, but has no groups: close the others of a group, as the browser does. */
export function playPartGroups() {
  const onClick = (event: MouseEvent) => {
    const part = (event.target as Element).closest("summary")?.parentElement
    const name = part?.getAttribute("name")
    if (!part || !name || event.defaultPrevented || part.hasAttribute("open")) return
    for (const other of document.querySelectorAll("details"))
      if (other !== part && other.getAttribute("name") === name) other.open = false
  }
  window.addEventListener("click", onClick)
  return () => window.removeEventListener("click", onClick)
}
