import { bindBlockFields, KitIcon, KitImage, RichText, Text } from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import type { BlockStructure } from "@/convex/lib/blocks/identity"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { newsDef, pastedDef, storiesDef } from "./post-lists"

type Draw = { block: BlockStructure; ctx: BlockRenderContext }
const count = (rows: unknown) => (rows as unknown[]).map((_, index) => index)
export const RENDERERS: Record<string, (props: Draw) => React.ReactNode> = {
  "pasted-cards": ({ block, ctx }) => {
    const fields = bindBlockFields(pastedDef, block)
    const items = block.items as { itemId: string; link1: never }[]
    return <ul>{items.map((item, index) => <li key={item.itemId}><a {...blockLinkAttrs(item.link1, ctx)}>
      <KitImage fields={fields} fieldPath={`items[${index}].photo` as never} ctx={ctx} className="aspect-video w-full object-cover" altFallback="Photo" />
      <Text fields={fields} fieldPath={`items[${index}].topic` as never} ctx={ctx} /><Text fields={fields} fieldPath={`items[${index}].day` as never} ctx={ctx} />
      <Text fields={fields} fieldPath={`items[${index}].readTime` as never} ctx={ctx} />
      <RichText fields={fields} fieldPath={`items[${index}].heading` as never} ctx={ctx} /><RichText fields={fields} fieldPath={`items[${index}].excerpt` as never} ctx={ctx} />
    </a></li>)}</ul>
  },
  "news-rows": ({ block, ctx }) => {
    const fields = bindBlockFields(newsDef, block)
    return <div>{count(block.primary.cards).map((index) => <article key={index}>
      {["cover", "second", "logo"].map((name) => <KitImage key={name} fields={fields} fieldPath={`primary.cards[${index}].${name}` as never} ctx={ctx} className="aspect-video" />)}
      <Text fields={fields} fieldPath={`primary.cards[${index}].name` as never} ctx={ctx} />
    </article>)}</div>
  },
  "story-strip": ({ block, ctx }) => {
    const fields = bindBlockFields(storiesDef, block)
    return <div>{count((block.primary.latest as { stories: unknown[] }).stories).map((index) => <p key={index}>
      <KitIcon fields={fields} fieldPath={`primary.latest.stories[${index}].icon` as never} ctx={ctx} place="left" />
      <Text fields={fields} fieldPath={`primary.latest.stories[${index}].headline` as never} ctx={ctx} />
    </p>)}</div>
  },
  "race-journal": ({ block, ctx }) => <ol>{(block.items as { itemId: string; text: string; photo: { url: string; alt: string }; to: never }[]).map((row) =>
    <li key={row.itemId}>{row.photo.url && <img src={row.photo.url} alt={row.photo.alt} />}<a {...blockLinkAttrs(row.to, ctx)}>{row.text}</a></li>)}</ol>,
}
