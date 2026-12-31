// Lists of three shapes and one block written by hand in site/, and the posts of a racing site, for the tests of the
// lists that posts fill. No shipped block is among them: each block of a site owner must work. The registry mock loads
// this file while it builds the registry, so the renderers stand in post-list-renderers.tsx.
import { v } from "convex/values"
import type { Id } from "@/convex/_generated/dataModel"
import type { BlockDescriptorStructure, BlockStructure } from "@/convex/lib/blocks/identity"
import type { ListPost, ListSetting } from "@/convex/lib/blocks/listSettings"
import { boolean, date, group, icon, image, link, list, number, richText, select, text, type Primitive } from "@/convex/lib/blocks/primitives"

const heading = (title: string) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: title }] }] })
const define = (type: string, primary: ReturnType<typeof group>, items?: Primitive, preview?: BlockDescriptorStructure["preview"]): BlockDescriptorStructure & { primary: ReturnType<typeof group> } => ({
  type, primary, ...(items && { items }), ...(preview && { preview }),
  validator: v.object({ id: v.string(), type: v.literal(type), enabled: v.boolean(), primary: primary.validator, ...(items && { items: items.validator }) }),
  aiHint: { purpose: "Test-only list.", fields: "[heading]Heading[/heading]" },
})
const title = (role: "blockTitle" | "itemTitle") => richText({ contract: "title", heading: { role } })

/** As From code writes a pasted section of cards: a picture that is needed, dates as text, one link around the card. */
export const pastedDef = define("pasted-cards", group({ heading: title("blockTitle") }), list(group({
  photo: image(), topic: text(), day: text(), readTime: text(), heading: title("itemTitle"), excerpt: richText({ contract: "basic" }),
  link1Label: text(), link1: link({ pairsWith: "link1Label" }),
}), { min: 1, max: 6 }), { items: [{ topic: "News", day: "Mar 16, 2020", readTime: "6 min read", heading: heading("Boost your sales"), link1Label: "Boost your sales" }] })
/** A named list, a picture that may be absent, a real date field. */
export const newsDef = define("news-rows", group({ heading: title("blockTitle").optional(), cards: list(group({
  name: text(), author: text().optional(), published: date(), summary: text({ multiline: true }).optional(), cover: image().optional(), second: image().optional(), logo: image(),
})) }))
/** A list in a group, with values in a group of the row, two links and an icon with a switch. */
export const storiesDef = define("story-strip", group({ latest: group({ stories: list(group({
  headline: text(), price: group({ amount: number({ default: 0 }), note: text() }), withIcon: boolean({ label: "Show icon", default: false }), icon: icon({ showsPlaceholder: true }),
  moreLabel: text({ placeholder: "Read more" }), more: link({ pairsWith: "moreLabel" }), shareLabel: text({ placeholder: "Share" }), share: link({ pairsWith: "shareLabel" }),
})) }) }))
/** Written by hand in site/: its code reads the values itself. */
export const handDef = define("race-journal", group({ intro: text() }), list(group({ text: text(), photo: image(), to: link() })))

/** Forms of a card for a list without posts. From code writes the label of a link around the whole card first, for screen readers only. */
const wholeLink = { label: text(), to: link({ pairsWith: "label" }) }
const CARD_FORMS = Object.entries<Record<string, Primitive>>({
  "title-after-label": { ...wholeLink, date: text(), name: title("itemTitle") },
  "title-before-label": { name: title("itemTitle"), ...wholeLink },
  "only-label": wholeLink,
  "photo-day": { ...wholeLink, photo: image(), date: text() },
  "photo-tag": { ...wholeLink, photo: image(), category: text() },
  "photo-day-in-group": { ...wholeLink, photo: image(), info: group({ date: text() }) },
  "linked-title": { name: title("itemTitle"), to: link({ pairsWith: "name" }), readTime: text() },
  "photo-without-text": { ...wholeLink, photo: image(), published: date(), mark: icon(), size: select({ options: ["small", "large"], default: "small" }) },
}).map(([type, row]) => define(type, group({}), list(group(row))))

export const POST_LIST_DEFS = Object.fromEntries([pastedDef, newsDef, storiesDef, handDef, ...CARD_FORMS].map((def) => [def.type, def]))

const pageId = (id: string) => id as Id<"pages">
const picture = (name: string) => ({ url: `/${name}.jpg`, width: 1600, height: 900, alt: name })
const post = (id: string, title: string, date: string, more: Partial<ListPost> = {}): ListPost =>
  ({ pageId: pageId(id), pageType: "post", title, href: `/blog/${id}`, date, tags: [], ...more })
/** The hidden tag "Home" is never among the names. */
export const POSTS: Record<"en" | "fr", ListPost[]> = {
  en: [
    post("tune", "How we tune a race car", "2026-12-30", { picture: picture("tune"), shortText: "Three days before the race.", tags: ["Cars", "2026"] }),
    post("rain", "Rain tyres on Sunday", "2026-12-29T23:30:00.000Z", { shortText: "Rain is coming." }),
    post("pit", "How we practise a pit stop", "2026-12-28", { picture: picture("pit"), tags: ["Événements"] }),
  ],
  fr: [
    post("tune", "Comment nous réglons une voiture", "2026-12-30", { href: "/fr/blog/tune", picture: picture("tune"), tags: ["Voitures", "2026"] }),
    post("rain", "Pneus pluie dimanche", "2026-12-29T23:30:00.000Z", { href: "/fr/blog/rain" }),
  ],
}
export const HIDDEN_TAG = "hidden-tag-home" as Id<"cmsTags">
export const newest = (list: string, more: object = {}) => ({ list, source: "automatic", show: "newest", pageType: "post", count: 6, tagId: HIDDEN_TAG, ...more }) as ListSetting

/** Each block with one row that the owner wrote by hand, and its list. */
export const POST_LIST_BLOCKS: { block: BlockStructure; list: string }[] = [
  { list: "items", block: { id: "pasted", type: "pasted-cards", enabled: true, primary: { heading: heading("From the pits") },
    items: [{ itemId: "hand", photo: picture("hand"), topic: "By hand", day: "", readTime: "2 min", heading: heading("Row by hand"), excerpt: "", link1Label: "", link1: { type: "none" } }] } },
  { list: "primary.cards", block: { id: "news", type: "news-rows", enabled: true, primary: { cards: [{ itemId: "hand", name: "Row by hand", published: "2020-01-01", logo: picture("logo") }] } } },
  { list: "primary.latest.stories", block: { id: "stories", type: "story-strip", enabled: true, primary: { latest: { stories: [{ itemId: "hand", headline: "Row by hand", price: { note: "" }, withIcon: false, icon: "", moreLabel: "", more: { type: "none" }, shareLabel: "", share: { type: "none" } }] } } } },
  { list: "items", block: { id: "journal", type: "race-journal", enabled: true, primary: { intro: "Our season" }, items: [{ itemId: "hand", text: "Row by hand", photo: picture("hand"), to: { type: "none" } }] } },
]
export const rowsAt = (block: BlockStructure, list: string) =>
  list.split(".").reduce<unknown>((value, name) => (value as Record<string, unknown>)[name], block) as Record<string, unknown>[]
