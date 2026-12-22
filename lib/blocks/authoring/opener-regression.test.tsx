import { expect, test } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { group, list, richText } from "@/convex/lib/blocks/primitives"
import type { Block } from "@/convex/lib/blocks"
import { PageHeading, RichText, bindBlockFields } from "@/components/block-kit"
import { deriveOutlineDescriptor, resolvePageOutline } from "@/lib/blocks/page-outline"
import { admitBlockSpec } from "./factory-policy"
import { primitiveToAdmissionSpec } from "./despec"
import type { BlockSpec } from "./scaffold"

test("an opener with repeated title renders two h1s and is refused at admission", () => {
  const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Visible heading" }] }] })
  const primary = group({ cards: list(group({ title: richText({ contract: "title", heading: { role: "itemTitle" } }) }), { max: 4 }) })
  const block = { type: "opener-fixture", id: "opener", enabled: true, primary: { cards: [{ title: doc }] } } as unknown as Block
  const derived = deriveOutlineDescriptor({ opensPage: true, primary })!
  const outline = resolvePageOutline({ blocks: [block], locale: "en", mode: "page", pageHeading: doc, descriptors: { "opener-fixture": derived } }).fieldsByBlockId.opener
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: {}, outline }
  const fields = bindBlockFields({ primary }, block)
  const html = renderToStaticMarkup(<><PageHeading ctx={ctx} /><RichText fields={fields} fieldPath="primary.cards[0].title" ctx={ctx} /></>)
  expect(html.match(/<h1(?:\s|>)/g)).toHaveLength(2)
  const spec = { type: "opener-fixture", label: "Opener", description: "Opener", icon: "Box", group: "misc", opensPage: true, primary: primitiveToAdmissionSpec(primary) } as BlockSpec
  expect(() => admitBlockSpec(spec)).toThrow(/An opener cannot own a title field/)
})
