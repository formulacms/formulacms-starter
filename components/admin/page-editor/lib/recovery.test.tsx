import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { getSchema } from "@tiptap/core"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { editorDescriptorComparisonForm } from "@/lib/rich-text/editor-comparison"
import { richText } from "@/convex/lib/blocks/primitives"
import { describe, it, expect, beforeEach, vi } from "vitest"
import {
  clearRecoveryDraft,
  retainRecoveryDraft,
  consumeRecoveryDraft,
  isCurrentSourceRecovery,
  readRecoveryDraft,
  readPendingRecoveryDraft,
  snapshotForDraft,
  sameDraftSnapshot,
  recoveryKey,
  writeRecoveryDraft,
} from "./recovery"
import type { Id } from "@/convex/_generated/dataModel"
import type { PageEditorRecoveryDraft } from "./types"


// Named `.test.tsx` (not `.test.ts`) so it runs under the jsdom project, where
// `window.localStorage` exists — the recovery helpers are inherently
// browser-only. No JSX; the extension is purely the environment selector.
const pageId = "page_1" as Id<"pages">
const draft = {
  base: null,
  version: 3,
  savedAt: 1720000000000,
  locale: "en",
  title: "Draft title",
  slug: "draft-title",
  pageType: "page",
  parentId: "",
  metaTitle: "",
  metaDescription: "",
  blocks: [],
  seoNoIndex: false,
  seoNoFollow: false,
  seoOgTitle: "",
  seoOgDescription: "",
  seoOgImage: "",
  sharedFieldValues: {},
  localizedFieldValues: {},
} satisfies PageEditorRecoveryDraft

const titleDocument = (level?: number) => ({
  type: "doc",
  content: [{
    type: level === undefined ? "paragraph" : "heading",
    ...(level === undefined ? {} : { attrs: { level } }),
    content: [{ type: "text", text: "About" }],
  }],
})

const blockTitleSnapshot = (level?: number) => JSON.stringify({
  ...draft,
  blocks: [{
    ...createSampleBlock(articleType),
    id: "body",
    primary: { heading: JSON.stringify(titleDocument(level)), body: "" },
  }],
})

it.each([[2, 1], [1, 2], [2, 4], [4, 2]])(
  "title level-only changes make draft snapshots unequal (%s to %s)",
  blockProfile([]),
  (before, after) => {
    expect(sameDraftSnapshot(blockTitleSnapshot(before), blockTitleSnapshot(after))).toBe(false)
  }
)

it.each([[3, 1], [1, 3]])(
  "list item title level-only changes make draft snapshots unequal (%s to %s)",
  blockProfile([]),
  (before, after) => {
    const snapshot = (level: number) => JSON.stringify({
      ...draft,
      blocks: [{
        ...createSampleBlock(formType),
        id: "contact",
        items: [{ itemId: "contact-row", label: JSON.stringify(titleDocument(level)), value: "hello@example.com" }],
      }],
    })
    expect(sameDraftSnapshot(snapshot(before), snapshot(after))).toBe(false)
  }
)

it("keeps automatic title encodings and identical titles of a chosen level equal", blockProfile([]), () => {
  expect(sameDraftSnapshot(blockTitleSnapshot(), blockTitleSnapshot(2))).toBe(true)
  expect(sameDraftSnapshot(blockTitleSnapshot(1), blockTitleSnapshot(1))).toBe(true)
  expect(sameDraftSnapshot(blockTitleSnapshot(4), blockTitleSnapshot(4))).toBe(true)
})

it("compares H1 title link defaults equally through the editor comparison", () => {
  const stored = titleDocument(1)
  const linked = {
    ...stored,
    content: [{ ...stored.content[0], content: [{
      type: "text", text: "About",
      marks: [{ type: "link", attrs: { href: "https://example.com/about" } }],
    }] }],
  }
  const emitted = getSchema(extensionsForContract("full")).nodeFromJSON(linked).toJSON()
  const field = richText({ contract: "title" })
  const address = { blockType: articleType, fieldPath: "primary.heading" }
  const compare = (value: unknown) => editorDescriptorComparisonForm(field, JSON.stringify(value), address)
  expect(compare(linked)).toEqual(compare(emitted))
})

it("keeps the H1 choice through the editor comparison's second flatten pass", () => {
  const field = richText({ contract: "title" })
  const compare = (level: number) => editorDescriptorComparisonForm(
    field, JSON.stringify(titleDocument(level)),
    { blockType: articleType, fieldPath: "primary.heading" }
  )
  expect(compare(1) === compare(2)).toBe(false)
})

it("schema-default comparison keeps real title edges and body changes", blockProfile([]), () => {
  const text = { type: "text", text: "About" }
  const heading = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [text] }] }
  const paragraph = { type: "paragraph", content: [text] }
  const body = { type: "doc", content: [{ type: "paragraph", content: [{
    type: "text", text: "Visit", marks: [{ type: "link", attrs: { href: "https://example.com/a" } }],
  }] }] }
  const serialized = getSchema(extensionsForContract("full")).nodeFromJSON(body).toJSON()
  const snapshot = (title: unknown, value: unknown) => JSON.stringify({
    pageType: "page",
    blocks: [{ id: "body", type: articleType, enabled: true, primary: { heading: JSON.stringify(title), body: JSON.stringify(value) } }],
  })
  const baseline = snapshot(heading, body)
  expect(sameDraftSnapshot(baseline, snapshot({ type: "doc", content: [paragraph] }, serialized))).toBe(true)
  for (const content of [[{ type: "paragraph" }, paragraph], [paragraph, { type: "paragraph" }]])
    expect(sameDraftSnapshot(baseline, snapshot({ type: "doc", content }, serialized))).toBe(false)
  expect(sameDraftSnapshot(baseline, snapshot(heading, {
    type: "doc", content: [...body.content, { type: "paragraph" }],
  }))).toBe(false)
  expect(sameDraftSnapshot(baseline, snapshot(heading, JSON.parse(
    JSON.stringify(body).replace("https://example.com/a", "https://example.com/b")
  )))).toBe(false)
})

describe("recovery draft persistence (jsdom tab storage)", () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it("preserves the persisted recovery namespace", () => {
    const legacyMark = ["next", "cms"].join("")
    expect(recoveryKey(pageId, "en")).toBe(
      `${legacyMark}:page-editor:${pageId}:recovery:en`
    )
  })

  it("retains exact original bytes/base and keeps only deliberate B eligible after a newer Save", () => {
    writeRecoveryDraft(pageId, draft)
    const raw = window.sessionStorage.getItem(recoveryKey(pageId, "en"))
    expect(retainRecoveryDraft(pageId, "en", readRecoveryDraft(pageId, "en")!)).toBe(true)
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(raw)
    writeRecoveryDraft(pageId, { ...draft, title: "Working C", savedAt: draft.savedAt + 1 })
    const saved = snapshotForDraft({ ...draft, title: "Working C" })
    expect(readPendingRecoveryDraft(pageId, "en", saved, draft.savedAt + 100)).toEqual(draft)
    clearRecoveryDraft(pageId, "en")
    expect(readPendingRecoveryDraft(pageId, "en", saved, draft.savedAt + 100)).toEqual(draft)
    consumeRecoveryDraft(pageId, "en", draft)
    expect(readPendingRecoveryDraft(pageId, "en", saved, draft.savedAt + 100)).toBeNull()
  })

  it("offers distinct unsaved working C before B and consumes only the selected identity and locale", () => {
    writeRecoveryDraft(pageId, draft)
    expect(retainRecoveryDraft(pageId, "en", draft)).toBe(true)
    const working = { ...draft, title: "Working C", savedAt: draft.savedAt + 1 }
    writeRecoveryDraft(pageId, working)
    writeRecoveryDraft(pageId, { ...draft, locale: "fr" })
    const saved = snapshotForDraft({ ...draft, title: "Saved A" })
    expect(readPendingRecoveryDraft(pageId, "en", saved, 100)).toEqual(working)
    expect(retainRecoveryDraft(pageId, "en", working)).toBe(true)
    consumeRecoveryDraft(pageId, "en", working)
    expect(readPendingRecoveryDraft(pageId, "en", saved, 100)).toEqual(draft)
    expect(readRecoveryDraft(pageId, "fr")?.locale).toBe("fr")
    writeRecoveryDraft(pageId, { ...working, savedAt: working.savedAt + 1 })
    consumeRecoveryDraft(pageId, "en", working)
    expect(readRecoveryDraft(pageId, "en")?.savedAt).toBe(working.savedAt + 1)
  })

  it("retains successive unanswered copies with original bytes and bases", () => {
    const offers = [draft, {
      ...draft, title: "Unanswered C", savedAt: draft.savedAt + 1,
      base: { draftGeneration: 1, sharedDraftGeneration: 2, lifecycleGeneration: 3 },
    }, { ...draft, title: "Unanswered D", savedAt: draft.savedAt + 2 }]
    const bytes: string[] = []
    for (const offer of offers) {
      writeRecoveryDraft(pageId, offer)
      bytes.unshift(window.sessionStorage.getItem(recoveryKey(pageId, "en"))!)
      expect(retainRecoveryDraft(pageId, "en", offer)).toBe(true)
      // Repeated flushes cannot duplicate an unanswered offer.
      expect(retainRecoveryDraft(pageId, "en", offer)).toBe(true)
    }
    expect(JSON.parse(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)!)).toEqual(bytes)
    clearRecoveryDraft(pageId, "en")
    for (const offer of [...offers].reverse()) {
      expect(readPendingRecoveryDraft(pageId, "en", snapshotForDraft(offer), draft.savedAt + 100)).toEqual(offer)
      consumeRecoveryDraft(pageId, "en", offer)
    }
    expect(readRecoveryDraft(pageId, "en", true)).toBeNull()
  })

  it("failed companion growth preserves both original offers and refuses replacement", () => {
    writeRecoveryDraft(pageId, draft)
    expect(retainRecoveryDraft(pageId, "en", draft)).toBe(true)
    const working = { ...draft, title: "Unanswered C", savedAt: draft.savedAt + 1 }
    writeRecoveryDraft(pageId, working)
    const before = window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota") })
    expect(retainRecoveryDraft(pageId, "en", working)).toBe(false)
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(before)
    expect(readRecoveryDraft(pageId, "en")).toEqual(working)
    setItem.mockRestore()
  })

  it("does not adopt legacy or malformed bytes as a retained offer", () => {
    window.localStorage.setItem(`nextcms:page-editor:${pageId}:recovery`, JSON.stringify(draft))
    expect(readRecoveryDraft(pageId, "en", true)).toBeNull()
    expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toBeNull()
    window.sessionStorage.setItem(`${recoveryKey(pageId, "en")}:retained`, "{invalid")
    expect(readRecoveryDraft(pageId, "en", true)).toBeNull()
    expect(retainRecoveryDraft(pageId, "en", draft)).toBe(false)
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe("{invalid")
  })

  it.each(["{invalid", "[1]"])(
    "consuming working B with companion %s removes only B",
    companion => {
      writeRecoveryDraft(pageId, draft)
      const key = recoveryKey(pageId, "en")
      window.sessionStorage.setItem(`${key}:retained`, companion)
      consumeRecoveryDraft(pageId, "en", draft)
      expect(window.sessionStorage.getItem(key)).toBeNull()
      expect(window.sessionStorage.getItem(`${key}:retained`)).toBe(companion)
      expect(readPendingRecoveryDraft(pageId, "en", "", 0)).toBeNull()
    }
  )

  it("consuming working B preserves a different readable retained offer", () => {
    const retained = { ...draft, title: "Older retained offer" }
    writeRecoveryDraft(pageId, retained)
    expect(retainRecoveryDraft(pageId, "en", retained)).toBe(true)
    const key = recoveryKey(pageId, "en")
    const companion = window.sessionStorage.getItem(`${key}:retained`)
    writeRecoveryDraft(pageId, draft)
    consumeRecoveryDraft(pageId, "en", draft)
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(window.sessionStorage.getItem(`${key}:retained`)).toBe(companion)
    expect(readPendingRecoveryDraft(pageId, "en", "", 0)).toEqual(retained)
  })

  it("leaves original B untouched when retention fails", () => {
    writeRecoveryDraft(pageId, draft)
    const raw = window.sessionStorage.getItem(recoveryKey(pageId, "en"))
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota") })
    try {
      expect(retainRecoveryDraft(pageId, "en", draft)).toBe(false)
      expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toBe(raw)
    } finally { storage.mockRestore() }
  })

  it("round-trips a written draft", () => {
    writeRecoveryDraft(pageId, draft)
    expect(readRecoveryDraft(pageId, "en")).toEqual(draft)
  })
  it("NEW R2 retains exact formatted incompatible data after reload but refuses applying it", blockProfile([]), () => {
    const hero = createSampleBlock(bannerType)
    const exact = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "formatted",
              marks: [
                { type: "bold" },
                { type: "link", attrs: { href: "https://example.invalid/" } },
              ],
            },
            { type: "hardBreak" },
          ],
        },
      ],
    })
    const retained = {
      ...draft,
      blocks: [hero],
      inlineConflicts: [
        {
          locale: "en",
          blockId: hero.id,
          blockType: hero.type,
          expectedBlock: "",
          fieldPath: "retired.field",
          kind: "richText" as const,
          value: exact,
        },
      ],
    }
    writeRecoveryDraft(pageId, retained)
    const reloaded = readRecoveryDraft(pageId, "en")!
    expect(reloaded.inlineConflicts?.[0].value).toBe(exact)
    expect(isCurrentSourceRecovery(reloaded, "page", "en")).toBe(false)
    expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toContain(
      "formatted"
    )
  })

  it("does not offer an identical recovery even when its timestamp is newer", () => {
    writeRecoveryDraft(pageId, draft)
    expect(readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100)).toBeNull()
    // Equality ignores storage metadata, while the stored copy stays available.
    expect(readRecoveryDraft(pageId, "en")).toEqual(draft)
    const saved = snapshotForDraft({ ...draft, title: "Older saved title" })
    expect(readPendingRecoveryDraft(pageId, "en", saved, 100)).toEqual(draft)
    expect(readPendingRecoveryDraft(pageId, "en", saved, draft.savedAt)).toBeNull()
  })

  const savedBase = {
    draftGeneration: 5,
    sharedDraftGeneration: 6,
    lifecycleGeneration: 3,
  }

  it("does not offer matching content with the current saved base", () => {
    writeRecoveryDraft(pageId, { ...draft, base: savedBase })
    expect(
      readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100, savedBase)
    ).toBeNull()
  })

  it.each([
    { name: "stale locale", base: { ...savedBase, draftGeneration: 4 } },
    { name: "stale shared", base: { ...savedBase, sharedDraftGeneration: 5 } },
    { name: "stale lifecycle", base: { ...savedBase, lifecycleGeneration: 2 } },
    { name: "missing", base: undefined },
    { name: "legacy authority", base: null },
    { name: "legacy shape", base: { updatedAt: 100 } },
    { name: "malformed", base: { ...savedBase, draftGeneration: "4" } },
    { name: "recorded refusal", base: { ...savedBase, lifecycleGeneration: -1 } },
  ])("still offers newer matching content with $name provenance", ({ base }) => {
    // Equal content must not settle an unresolved refusal in a newer copy.
    window.sessionStorage.setItem(
      recoveryKey(pageId, "en"),
      JSON.stringify({ ...draft, base, savedAt: 150 })
    )
    const pending = readPendingRecoveryDraft(
      pageId, "en", snapshotForDraft(draft), 100, savedBase
    )
    expect(pending).not.toBeNull()
    expect(pending).toEqual(readRecoveryDraft(pageId, "en"))
  })

  it("never offers a copy older than the saved page, even with a refusal", () => {
    // The timestamp gate: an older copy is never offered.
    writeRecoveryDraft(pageId, {
      ...draft,
      base: { ...savedBase, lifecycleGeneration: -1 },
      savedAt: 50,
    })
    expect(
      readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100, savedBase)
    ).toBeNull()
  })

  it.each(["current", "stale", "missing"] as const)(
    "unacknowledged D with %s base survives a newer page-wide timestamp",
    provenance => {
      const working = {
        ...draft, title: "Unacknowledged D", savedAt: 50,
        base: provenance === "missing" ? null : {
          ...savedBase, draftGeneration: provenance === "stale" ? 4 : 5,
        },
        unacknowledged: true as const,
      }
      writeRecoveryDraft(pageId, working)
      expect(readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100, savedBase)).toEqual(working)
      expect(readPendingRecoveryDraft(pageId, "fr", snapshotForDraft(draft), 100, savedBase)).toBeNull()
    }
  )

  it("an acknowledged equal current-base working copy is not offered", () => {
    writeRecoveryDraft(pageId, { ...draft, base: savedBase, savedAt: 50, unacknowledged: true })
    expect(readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100, savedBase)).toBeNull()
  })

  it("keeps equal pending working C eligible until acknowledgement, without reviving an unmarked copy", () => {
    const working = { ...draft, base: savedBase, savedAt: 50, unacknowledged: true as const }
    writeRecoveryDraft(pageId, working)
    const snapshot = snapshotForDraft(draft)
    expect(readPendingRecoveryDraft(pageId, "en", snapshot, 100, savedBase, true)).toEqual(working)
    expect(readPendingRecoveryDraft(pageId, "en", snapshot, 100, savedBase)).toBeNull()
    writeRecoveryDraft(pageId, { ...draft, base: savedBase })
    expect(readPendingRecoveryDraft(pageId, "en", snapshot, 100, savedBase, true)).toBeNull()
  })

  it("keeps recorded refusals actionable even without snapshot authority", () => {
    const pending = {
      ...draft,
      base: { ...savedBase, lifecycleGeneration: -1 },
      savedAt: 150,
    }
    writeRecoveryDraft(pageId, pending)
    expect(
      readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100)
    ).toEqual(pending)
  })

  it("still offers matching content when it carries unresolved inline work", () => {
    const pending = {
      ...draft,
      savedAt: 150,
      inlineConflicts: [{
        locale: "en", blockId: "missing-block", blockType: bannerType,
        expectedBlock: "", fieldPath: "primary.title", kind: "richText" as const,
        value: "Unresolved words",
      }],
    }
    writeRecoveryDraft(pageId, pending)
    expect(readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100)?.inlineConflicts).toEqual(pending.inlineConflicts)
  })

  it("returns null when no draft is stored", () => {
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("returns null for malformed JSON", () => {
    window.sessionStorage.setItem(recoveryKey(pageId, "en"), "{not json")
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("retains but refuses an incomplete current-version payload", () => {
    const raw = JSON.stringify({ ...draft, blocks: undefined })
    window.sessionStorage.setItem(recoveryKey(pageId, "en"), raw)
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
    expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toBe(raw)
  })

  it("restores only current descriptors, complete occurrences and the active locale/type", blockProfile([]), () => {
    const hero = createSampleBlock(bannerType)
    const compatible = { ...draft, blocks: [hero] }
    expect(isCurrentSourceRecovery(compatible, "page", "en")).toBe(true)
    // A recovery draft saved for another content type is refused.
    expect(isCurrentSourceRecovery(compatible, "other-type" as never, "en")).toBe(false)
    expect(isCurrentSourceRecovery(compatible, "page", "fr")).toBe(
      false
    )
    expect(
      isCurrentSourceRecovery(
        { ...compatible, localizedFieldValues: { retiredField: "text" } },
        "page",
        "en"
      )
    ).toBe(false)
    expect(
      isCurrentSourceRecovery(
        { ...compatible, blocks: [hero, hero] },
        "page",
        "en"
      )
    ).toBe(false)
  })

  it("preserves recovery when current typed fields or rich-text profiles refuse it", blockProfile([]), () => {
    const hero = createSampleBlock(formType)
    hero.primary.heading = JSON.stringify({
      type: "doc",
      content: [
        { type: "codeBlock", content: [{ type: "text", text: "not inline" }] },
      ],
    })
    const incompatible = { ...draft, blocks: [hero] }
    writeRecoveryDraft(pageId, incompatible)
    expect(isCurrentSourceRecovery(incompatible, "page", "en")).toBe(
      false
    )
    expect(readRecoveryDraft(pageId, "en")).toEqual(incompatible)
    const badShape = {
      ...draft,
      blocks: [{ ...hero, primary: { ...hero.primary, image: 42 } }],
    } as unknown as PageEditorRecoveryDraft
    expect(isCurrentSourceRecovery(badShape, "page", "en")).toBe(false)
  })

  it("reads unsaved work of before as the fields of today: a removed field is gone, also in a row, and Restore is possible", blockProfile([]), () => {
    const banner = { ...createSampleBlock(bannerType), id: "b1" }
    const [first, second] = banner.items as unknown as Record<string, unknown>[]
    const typed = { ...banner, primary: { ...banner.primary, eyebrow: "Typed" }, items: [{ ...first, itemId: "a", label: "Typed too" }, { ...second, itemId: "b" }] }
    writeRecoveryDraft(pageId, { ...draft, blocks: [{
      ...typed,
      primary: { ...typed.primary, price: "12 dollars" },
      items: typed.items.map((row) => ({ ...row, note: "Bring a coat" })),
    }] as never })
    const recovered = readRecoveryDraft(pageId, "en")!
    expect(recovered.blocks).toEqual([typed])
    expect(isCurrentSourceRecovery(recovered, "page", "en")).toBe(true)
    // Restore finds the offer and takes it out of the browser.
    consumeRecoveryDraft(pageId, "en", recovered)
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("keeps the bytes of a block that has the fields of today, whatever their order", blockProfile([]), () => {
    const banner = createSampleBlock(bannerType)
    const captured = { ...draft, blocks: [{ ...banner, primary: Object.fromEntries(Object.entries(banner.primary).reverse()) }] as never }
    writeRecoveryDraft(pageId, captured)
    consumeRecoveryDraft(pageId, "en", captured)
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it.each(["centered\n", "centered\r", "centered\u2028", "centered\u2029"])(
    "preserves but refuses a malformed saved presentation identity %j", blockProfile([]),
    (presentationIdV1) => {
      const pending = {
        ...draft,
        blocks: [{ ...createSampleBlock(bannerType), presentationIdV1 }],
      }
      writeRecoveryDraft(pageId, pending)
      expect(isCurrentSourceRecovery(pending, "page", "en")).toBe(false)
      expect(readRecoveryDraft(pageId, "en")).toEqual(pending)
    }
  )

  it("preserves a well-formed retired presentation identity for backend retention checks", blockProfile([]), () => {
    const pending = {
      ...draft,
      blocks: [
        {
          ...createSampleBlock(bannerType),
          presentationIdV1: "removed-choice",
        },
      ],
    }
    expect(isCurrentSourceRecovery(pending, "page", "en")).toBe(true)
    expect(pending.blocks[0].presentationIdV1).toBe("removed-choice")
  })

  it("returns null when the stored value lacks a numeric savedAt", () => {
    window.sessionStorage.setItem(
      recoveryKey(pageId, "en"),
      JSON.stringify({ title: "no timestamp" })
    )
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("clears a stored draft", () => {
    writeRecoveryDraft(pageId, draft)
    clearRecoveryDraft(pageId, "en")
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("scopes drafts per page id", () => {
    const otherId = "page_2" as Id<"pages">
    writeRecoveryDraft(pageId, draft)
    expect(readRecoveryDraft(otherId, "en")).toBeNull()
  })

  it("preserves another locale's draft when saving or clearing this locale", () => {
    const french = { ...draft, locale: "fr" as const, title: "Brouillon" }
    writeRecoveryDraft(pageId, french)
    writeRecoveryDraft(pageId, draft)
    clearRecoveryDraft(pageId, "en")
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
    expect(readRecoveryDraft(pageId, "fr")).toEqual(french)
  })

  it("refuses a payload stored under a different locale's key", () => {
    window.sessionStorage.setItem(
      recoveryKey(pageId, "fr"),
      JSON.stringify(draft)
    )
    expect(readRecoveryDraft(pageId, "fr")).toBeNull()
  })

  it("adopts only the matching legacy locale once without resurrecting a saved draft", () => {
    const legacyKey = `nextcms:page-editor:${pageId}:recovery`
    window.localStorage.setItem(legacyKey, JSON.stringify(draft))
    expect(readRecoveryDraft(pageId, "fr")).toBeNull()
    expect(window.localStorage.getItem(legacyKey)).not.toBeNull()
    expect(readRecoveryDraft(pageId, "en")).toEqual(draft)
    expect(window.localStorage.getItem(legacyKey)).toBeNull()
    clearRecoveryDraft(pageId, "en")
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("keeps a different tab's writes and clears out of this tab's recovery", () => {
    writeRecoveryDraft(pageId, draft)
    const firstTab = window.sessionStorage
    const data = new Map<string, string>()
    const secondTab: Storage = {
      get length() {
        return data.size
      },
      clear: () => data.clear(),
      getItem: (key) => data.get(key) ?? null,
      key: (index) => [...data.keys()][index] ?? null,
      removeItem: (key) => {
        data.delete(key)
      },
      setItem: (key, value) => {
        data.set(key, value)
      },
    }
    const storage = vi
      .spyOn(window, "sessionStorage", "get")
      .mockReturnValue(secondTab)
    try {
      expect(readRecoveryDraft(pageId, "en")).toBeNull()
      writeRecoveryDraft(pageId, { ...draft, title: "Other tab" })
      clearRecoveryDraft(pageId, "en")
      storage.mockReturnValue(firstTab)
      expect(readRecoveryDraft(pageId, "en")).toEqual(draft)
    } finally {
      storage.mockRestore()
    }
  })

  it("does not interrupt editing when browser storage is unavailable", () => {
    const storage = vi
      .spyOn(window, "sessionStorage", "get")
      .mockImplementation(() => {
        throw new Error("Storage disabled")
      })
    try {
      expect(() => writeRecoveryDraft(pageId, draft)).not.toThrow()
      expect(() => clearRecoveryDraft(pageId, "en")).not.toThrow()
      expect(readRecoveryDraft(pageId, "en")).toBeNull()
    } finally {
      storage.mockRestore()
    }
  })

  it("ignores a v1 (pre-C8) payload — safer than restoring incomplete state", () => {
    // A payload missing `version` (or an older `version`) is silently
    // dropped so fields introduced by a later version don't come back
    // empty/mismatched and overwrite what the editor now tracks.
    window.sessionStorage.setItem(
      recoveryKey(pageId, "en"),
      JSON.stringify({
        savedAt: 1720000000000,
        locale: "en",
        title: "old v1 draft",
      })
    )
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("ignores a payload with a wrong version literal", () => {
    window.sessionStorage.setItem(
      recoveryKey(pageId, "en"),
      JSON.stringify({
        version: 99,
        savedAt: 1720000000000,
        locale: "en",
        title: "wrong version",
        sharedFieldValues: {},
        localizedFieldValues: {},
      })
    )
    expect(readRecoveryDraft(pageId, "en")).toBeNull()
  })

  it("stamps the current version onto a written payload", () => {
    writeRecoveryDraft(pageId, draft)
    const raw = window.sessionStorage.getItem(recoveryKey(pageId, "en"))
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw!)
    expect(parsed.version).toBe(3)
  })
})
