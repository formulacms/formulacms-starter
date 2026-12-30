// Case: an answer of AI becomes a block whose example is copied into a page. A page has a largest size, so an
// example that no page can hold is refused before the owner can save it.
import { expect, it } from "vitest"
import type { Doc } from "@/convex/_generated/dataModel"
import { buildPrePublishChecklist } from "@/convex/lib/publishing/checklist"
import {
  MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES, serializeLocalePublicationCandidate, type LocalePublicationCandidatePayload,
} from "@/convex/lib/publishing/localeCandidate"
import { listOf, rows, words } from "@/test-utils/link-blocks"
import type { BlockSpec } from "../scaffold"
import { aiBlockFrom, type AiAnswer } from "./answer-block"

type Case = (text: string) => [paste: string, answer: AiAnswer]
const paragraph: Case = text => [`<section class="p-4"><p class="text-sm">${text}</p></section>`,
  { fields: { copy: { kind: "text" } }, sample: { copy: text }, body: `<section className="p-4">${words("primary.copy", "p", "text-sm")}</section>` }]
const list: Case = text => [`<section class="p-4"><ul class="grid"><li class="p-2"><p>One</p></li><li class="p-2"><p>${text}</p></li></ul></section>`,
  { fields: { trips: listOf({ name: { kind: "text" } }) }, sample: { trips: [{ name: "One" }, { name: text }] },
    body: `<section className="p-4"><ul className="grid">${rows(0, "primary", "trips", "p-2", words("primary.trips[${index0}].name", "p"))}</ul></section>` }]

/** The smallest page that can be published with the stored example: a home page with a name and an address of one
 * letter. Each block and each row of a list has an id. Built here, apart from the check itself. */
function page({ type, preview }: BlockSpec): LocalePublicationCandidatePayload {
  const stored = Object.fromEntries(Object.entries(preview!.primary as Record<string, unknown>).map(([key, value]) =>
    [key, Array.isArray(value) ? value.map(row => ({ ...row, itemId: crypto.randomUUID() })) : value]))
  return {
    page: { id: "k".repeat(32), pageType: "page" }, locale: "en",
    localized: { slug: "h", content: { title: "H", blocks: [{ id: crypto.randomUUID(), type, enabled: true, primary: stored, items: preview!.items }] } },
    shared: { system: {}, descriptor: {} }, route: { kind: "routable", canonicalPath: "/", ancestry: [] },
  }
}
const blockers = ({ page: { id }, localized }: LocalePublicationCandidatePayload) => buildPrePublishChecklist({
  _id: id, _creationTime: 0, pageType: "page", slug: localized.slug, status: "draft", createdAt: 0, updatedAt: 0, content: { en: localized.content },
} as unknown as Doc<"pages">, { defaultLocale: "en", enabledLocales: ["en"], homePageId: id as Doc<"pages">["_id"] }).blockers

it.each<[string, Case]>([["one text", paragraph], ["a list, whose rows get an id on a page", list]])("takes the largest example that a page can hold, and refuses one letter more: %s", async (_name, make) => {
  const block = async (length: number) => {
    const [paste, answer] = make("a".repeat(length))
    return aiBlockFrom(paste, "Our trips", answer)
  }
  const small = await block(1)
  if (!small.ok) throw new Error(small.details?.join("\n"))
  const fits = MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES - serializeLocalePublicationCandidate(page(small.spec)).payloadBytes + 1
  const largest = await block(fits)
  if (!largest.ok) throw new Error(largest.reason)
  const full = page(largest.spec)
  expect(serializeLocalePublicationCandidate(full).payloadBytes).toBe(MAX_LOCALE_PUBLICATION_CANDIDATE_BYTES)
  expect(blockers(full)).toEqual([])
  expect(await block(fits + 1)).toMatchObject({ ok: false, reasonInfo: { key: "code.tooLargeToPublish" } })
}, 120_000)
