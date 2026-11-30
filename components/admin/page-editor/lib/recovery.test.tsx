import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { getSchema } from "@tiptap/core"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { describe, it, expect, beforeEach, vi } from "vitest"
import {
  clearRecoveryDraft,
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
  pageType: "landing-page",
  parentId: "",
  authorIds: [],
  tags: [],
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

it("schema-default comparison keeps real title edges and body changes", blockProfile(["rich-text-body"]), () => {
  const text = { type: "text", text: "About" }
  const heading = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [text] }] }
  const paragraph = { type: "paragraph", content: [text] }
  const body = { type: "doc", content: [{ type: "paragraph", content: [{
    type: "text", text: "Visit", marks: [{ type: "link", attrs: { href: "https://example.com/a" } }],
  }] }] }
  const serialized = getSchema(extensionsForContract("full")).nodeFromJSON(body).toJSON()
  const snapshot = (title: unknown, value: unknown) => JSON.stringify({
    pageType: "page", localizedFieldValues: { heading: JSON.stringify(title) },
    blocks: [{ id: "body", type: "rich-text-body", enabled: true, primary: { body: JSON.stringify(value) } }],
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

  it("round-trips a written draft", () => {
    writeRecoveryDraft(pageId, draft)
    expect(readRecoveryDraft(pageId, "en")).toEqual(draft)
  })
  it("NEW R2 retains exact formatted incompatible data after reload but refuses applying it", blockProfile([]), () => {
    const hero = createSampleBlock("hero-agency")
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
    expect(isCurrentSourceRecovery(reloaded, "landing-page", "en")).toBe(false)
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
    // Same timestamp gate as before B83: an older copy is never offered.
    writeRecoveryDraft(pageId, {
      ...draft,
      base: { ...savedBase, lifecycleGeneration: -1 },
      savedAt: 50,
    })
    expect(
      readPendingRecoveryDraft(pageId, "en", snapshotForDraft(draft), 100, savedBase)
    ).toBeNull()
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
        locale: "en", blockId: "missing-block", blockType: "hero-with-image",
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
    const hero = createSampleBlock("hero-with-image")
    const compatible = { ...draft, blocks: [hero] }
    expect(isCurrentSourceRecovery(compatible, "landing-page", "en")).toBe(true)
    expect(isCurrentSourceRecovery(compatible, "page", "en")).toBe(false)
    expect(isCurrentSourceRecovery(compatible, "landing-page", "fr")).toBe(
      false
    )
    expect(
      isCurrentSourceRecovery(
        { ...compatible, localizedFieldValues: { retiredField: "text" } },
        "landing-page",
        "en"
      )
    ).toBe(false)
    expect(
      isCurrentSourceRecovery(
        { ...compatible, blocks: [hero, hero] },
        "landing-page",
        "en"
      )
    ).toBe(false)
  })

  it.each(["page", "landing-page", "post"] as const)(
    "admits the retained Heading bag for %s without admitting unknown fields or invalid title documents",
    (pageType) => {
      const heading = JSON.stringify({
        type: "doc",
        content: [{ type: "heading", attrs: { level: 2 }, content: [
          { type: "text", text: "Recovered", marks: [{ type: "strike" }] },
        ] }],
      })
      const recovered = {
        ...draft,
        pageType,
        sharedFieldValues: pageType === "post"
          ? { featured: false, promoteToFront: false }
          : {},
        localizedFieldValues: { heading },
      }
      expect(isCurrentSourceRecovery(recovered, pageType, "en")).toBe(true)
      expect(isCurrentSourceRecovery({
        ...recovered, localizedFieldValues: { heading, retiredField: "text" },
      }, pageType, "en")).toBe(false)
      expect(isCurrentSourceRecovery({
        ...recovered, localizedFieldValues: { heading: '{"type":"doc","content":[{"type":"codeBlock"}]}' },
      }, pageType, "en")).toBe(false)
    }
  )

  it("preserves recovery when current typed fields or rich-text profiles refuse it", blockProfile([]), () => {
    const hero = createSampleBlock("features-icon-grid")
    hero.primary.heading = JSON.stringify({
      type: "doc",
      content: [
        { type: "codeBlock", content: [{ type: "text", text: "not inline" }] },
      ],
    })
    const incompatible = { ...draft, blocks: [hero] }
    writeRecoveryDraft(pageId, incompatible)
    expect(isCurrentSourceRecovery(incompatible, "landing-page", "en")).toBe(
      false
    )
    expect(readRecoveryDraft(pageId, "en")).toEqual(incompatible)
    const badShape = {
      ...draft,
      blocks: [{ ...hero, primary: { ...hero.primary, image: 42 } }],
    } as unknown as PageEditorRecoveryDraft
    expect(isCurrentSourceRecovery(badShape, "landing-page", "en")).toBe(false)
  })

  it.each(["centered\n", "centered\r", "centered\u2028", "centered\u2029"])(
    "preserves but refuses a malformed saved presentation identity %j", blockProfile([]),
    (presentationIdV1) => {
      const pending = {
        ...draft,
        blocks: [{ ...createSampleBlock("hero-with-image"), presentationIdV1 }],
      }
      writeRecoveryDraft(pageId, pending)
      expect(isCurrentSourceRecovery(pending, "landing-page", "en")).toBe(false)
      expect(readRecoveryDraft(pageId, "en")).toEqual(pending)
    }
  )

  it("preserves a well-formed retired presentation identity for backend retention checks", blockProfile([]), () => {
    const pending = {
      ...draft,
      blocks: [
        {
          ...createSampleBlock("hero-with-image"),
          presentationIdV1: "removed-choice",
        },
      ],
    }
    expect(isCurrentSourceRecovery(pending, "landing-page", "en")).toBe(true)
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
