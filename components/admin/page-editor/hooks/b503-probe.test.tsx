import { articleType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
// Regression seam: mocked server acceptance and same-tab session recovery.
// Helpers narrowed from use-page-save.test.tsx:80-225 and recovery cases:1161-1254.
import { useLayoutEffect, useState, type ReactNode } from "react"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { RichTextEditor, RichTextHistoryGuard } from "../../rich-text-editor"
import { LivePreviewFrameRuntime } from "../../live-preview-frame-runtime"
import type { LiveFrameInput, LiveFrameWindow } from "../../live-preview-frame-bridge"
import type { BlockBodyDoc } from "@/convex/lib/pages/blockBodyContent"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { AdminI18nProvider } from "@/test-utils/admin-i18n"
import { createInstalledDefaultBlock } from "@/test-utils/block-profile"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import type { Id } from "@/convex/_generated/dataModel"
import { staleSaveMessage, type Page } from "../lib/types"
import { SeoPanel } from "../components/seo-panel"
import type { Locale } from "@/lib/i18n/config"
import type { RecoveryBase } from "../lib/publication-base"
import { readRecoveryDraft, recoveryKey, writeRecoveryDraft, snapshotForDraft, readPendingRecoveryDraft, retainRecoveryDraft } from "../lib/recovery"
import {
  usePageSave,
  type PageSaveDraft,
  type SaveSnapshotEditorDraft,
  type PublishPage,
  type DiscardDraft,
  type UpdatePage,
} from "./use-page-save"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/lib/preview-build-id", () => ({ PREVIEW_BUILD_ID: "b503-test-build" }))
// Only display/auth reads and the canvas shell are synthetic. The runtime
// bridge, context propagation, inline editor and history plugins are real.
vi.mock("convex/react", async importOriginal => {
  const actual = await importOriginal<typeof import("convex/react")>()
  const { getFunctionName } = await import("convex/server")
  return {
    ...actual,
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useQueries: () => ({}),
    useQuery: (reference: Parameters<typeof getFunctionName>[0]) => {
      const name = getFunctionName(reference)
      if (name === "cms/pages:getForEdit") return { page: { pageType: "page" } }
      if (name === "cms/settings:getSiteConfig")
        return { defaultLocale: "en", enabledLocales: ["en"], languageVersion: 1 }
      return {}
    },
  }
})
vi.mock("@/components/public/public-site-shell", () => ({
  PublicSiteShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock("@/components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}))
vi.mock("../../page-live-preview-canvas", async () => {
  const { PreviewInlineEditor } = await import("../../preview-inline-editor")
  return {
    PageLivePreviewCanvas: ({ onActiveEditorChange }: {
      onActiveEditorChange: Parameters<typeof PreviewInlineEditor>[0]["onActiveEditorChange"]
    }) => <PreviewInlineEditor
      value="<p>Preview A</p>" contract="full" fieldPath="page.heading"
      label="Preview history probe" onChange={() => {}} onCancel={() => {}}
      onCommit={() => {}} onCompositionChange={() => {}}
      onActiveEditorChange={onActiveEditorChange}
    />,
  }
})
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))

const pageId = "b503_probe_page" as Id<"pages">
const base: RecoveryBase = {
  draftGeneration: 1, sharedDraftGeneration: 1, lifecycleGeneration: 1,
}
const getBase = () => base
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
type Identity = "A" | "B" | "C" | "D" | "none" | "other"
function makeDraft(identity: "A" | "B" | "C" | "D"): PageSaveDraft {
  const block = createInstalledDefaultBlock(articleType)
  if (block.type !== articleType) throw new Error("Expected rich-text fixture")
  return {
    title: "Probe", slug: "b503-probe", pageType: "page", parentId: "",
    metaTitle: "", metaDescription: "", seoNoIndex: false, seoNoFollow: false,
    seoOgTitle: "", seoOgDescription: "", seoOgImage: "",
    sharedFieldValues: {}, localizedFieldValues: {},
    blocks: [{ ...block, id: "b503-rich-text", primary: {
      body: JSON.stringify(buildPMDocForContract(`Probe content ${identity}`, { contract: "full" })),
    } }],
  }
}

function identityOf(value: { blocks?: unknown } | null | undefined): Identity {
  if (!value) return "none"
  const block: unknown = Array.isArray(value.blocks) ? value.blocks[0] : undefined
  if (!block || typeof block !== "object" || !("primary" in block)) return "other"
  const primary = block.primary
  const body = primary && typeof primary === "object" && "body" in primary
    ? primary.body : undefined
  if (typeof body !== "string") return "other"
  for (const id of ["A", "B", "C", "D"] as const) {
    if (body.includes(`Probe content ${id}`)) return id
  }
  return "other"
}

function makePage(draft: PageSaveDraft, updatedAt = 100): Page {
  return {
    _id: pageId, _creationTime: 1, createdAt: 100, updatedAt,
    slug: draft.slug, pageType: "page", status: "draft", createdBy: "owner_probe",
    content: { en: {
      title: draft.title, metaTitle: draft.metaTitle, metaDescription: draft.metaDescription, blocks: draft.blocks,
    } },
  } as Page
}

function mount(draft: PageSaveDraft, page: Page, writer: SaveSnapshotEditorDraft, options: Partial<Parameters<typeof usePageSave>[0]> = {}, adminLocale: "en" | "fr" = "en") {
  const saveSnapshotDraft = vi.fn<SaveSnapshotEditorDraft>(writer)
  const publishPage = vi.fn<PublishPage>(async () => ({ updatedAt: 500 }))
  const discardDraft = vi.fn<DiscardDraft>(async () => null)
  const updatePage = vi.fn<UpdatePage>(async () => ({ updatedAt: 102 }))
  const refreshEditorLock = vi.fn(async () => true)
  const refuseDraft = vi.fn(() => false)
  const refuseAddress = vi.fn(async () => false)
  const onSaveConflict = vi.fn(async () => undefined)
  const router = { refresh: vi.fn() }
  const hook = renderHook(({ currentDraft, locale, currentPage }: { currentDraft: PageSaveDraft; locale: Locale; currentPage: Page }) =>
    usePageSave({
      page: currentPage, defaultLocale: "en", currentLocale: locale, draft: currentDraft,
      initialPageDraftHandoff: null,
      getSavedRecoveryBase: getBase, getRecoveryBase: getBase,
      hasStaging: false, stagingUpdatedAt: undefined,
      saveSnapshotDraft, publishPage, discardDraft, updatePage,
      refreshEditorLock, refuseDraft, refuseAddress,
      setSavedSlugByLocale: () => {},
      confirmPrePublishReadiness: async () => true,
      confirmDiscard: async () => true, onSaveConflict, router, ...options,
    }), { initialProps: { currentDraft: draft, locale: "en" as Locale, currentPage: page }, wrapper: ({ children }) => <AdminI18nProvider locale={adminLocale}>{children}</AdminI18nProvider> })
  return { ...hook, saveSnapshotDraft, publishPage, discardDraft, updatePage,
    refreshEditorLock, refuseDraft, refuseAddress, onSaveConflict }
}

beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})
beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-13T03:00:00Z"))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const A = makeDraft("A"), B = makeDraft("B"), C = makeDraft("C"), D = makeDraft("D")
function seed(locale: Locale = "en") {
  writeRecoveryDraft(pageId, { ...B, locale, savedAt: 1000, base })
  return window.sessionStorage.getItem(recoveryKey(pageId, locale))
}
function acceptedWriter() {
  let acknowledged = copy(A)
  let acknowledgedAt = 100
  const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
    expect(args.localized?.draft).toMatchObject({ blocks: C.blocks })
    acknowledged = copy(C)
    acknowledgedAt = Date.now() + 1000 // Newer than both B and the working copy.
    return { updatedAt: acknowledgedAt }
  })
  return { writer, page: () => makePage(acknowledged, acknowledgedAt), draft: () => acknowledged }
}
function edit(hook: ReturnType<typeof mount>, draft = C, locale: Locale = "en") {
  hook.rerender({ currentDraft: draft, locale, currentPage: makePage(A) })
}
async function save(hook: ReturnType<typeof mount>) {
  await act(async () => expect(await hook.result.current.save()).toBe(true))
}
function pending(locale: Locale = "en", saved = C, updatedAt = Date.now() + 1000) {
  return readPendingRecoveryDraft(pageId, locale, snapshotForDraft(saved), updatedAt, base)
}

describe("B503 Save C and retain B", () => {
  it.each([["en", 0], ["en", 250], ["fr", 0]] as const)("C1/C4 %s admin saves C, retaining B after reload (delay %i)", async (adminLocale, delay) => {
    const rawB = seed()
    const server = acceptedWriter()
    const hook = mount(A, makePage(A), server.writer, {}, adminLocale)
    edit(hook)
    if (delay) await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
    await save(hook)
    expect(server.writer).toHaveBeenCalledOnce()
    expect(hook.result.current.hasUnsaved).toBe(false)
    expect(hook.result.current.recoveryRefused).toBe(false)
    expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
    act(() => window.dispatchEvent(new Event("pagehide")))
    hook.unmount()
    const reload = mount(server.draft(), server.page(), server.writer, {}, adminLocale)
    expect(identityOf(server.draft())).toBe("C")
    expect(reload.result.current.hasUnsaved).toBe(false)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  })

  it.each(["restore", "discard"] as const)("C1 resolves B by %s after saved C", async choice => {
    seed()
    const server = acceptedWriter()
    const hook = mount(A, makePage(A), server.writer)
    edit(hook)
    await save(hook)
    if (choice === "restore") {
      edit(hook, B)
      act(() => hook.result.current.resolveRecoveryDraft(true))
      expect(hook.result.current.hasUnsaved).toBe(true)
      expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("B")
    } else {
      act(() => hook.result.current.discardRecoveryDraft())
      expect(hook.result.current.hasUnsaved).toBe(false)
      expect(pending()).toBeNull()
    }
    expect(hook.result.current.recoveryDraft).toBeNull()
    expect(readRecoveryDraft(pageId, "en", true)).toBeNull()
    expect(identityOf(server.draft())).toBe("C")
  })

  it.each(["restore", "discard"] as const)("C2/C3 %s first, then saves C without B", async choice => {
    seed()
    const server = acceptedWriter()
    const hook = mount(A, makePage(A), server.writer)
    if (choice === "restore") {
      edit(hook, B)
      act(() => hook.result.current.resolveRecoveryDraft(true))
    } else act(() => hook.result.current.discardRecoveryDraft())
    edit(hook)
    await save(hook)
    hook.unmount()
    const reload = mount(server.draft(), server.page(), server.writer)
    expect(reload.result.current.recoveryDraft).toBeNull()
    expect(reload.result.current.hasUnsaved).toBe(false)
  })

  it("keeps B and C separately on pagehide and offers unsaved C before B", () => {
    const rawB = seed()
    const hook = mount(A, makePage(A), vi.fn())
    edit(hook)
    act(() => window.dispatchEvent(new Event("pagehide")))
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("C")
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
    hook.unmount()
    const reload = mount(A, makePage(A), vi.fn())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("C")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  })

  it("still saves C when retention storage fails, without replacing B", async () => {
    const rawB = seed()
    const server = acceptedWriter()
    const hook = mount(A, makePage(A), server.writer)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage disabled") })
    edit(hook)
    act(() => window.dispatchEvent(new Event("pagehide")))
    await save(hook)
    expect(server.writer).toHaveBeenCalledOnce()
    expect(hook.result.current.hasUnsaved).toBe(false)
    expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toBe(rawB)
    expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
    // B cannot bypass the ordinary timestamp filter without retained storage.
    expect(pending()).toBeNull()
  })

  it("retains dirty C and B when the writer fails", async () => {
    seed()
    const hook = mount(A, makePage(A), async () => { throw new Error("write failed") })
    edit(hook)
    await act(async () => expect(await hook.result.current.save()).toBe(false))
    expect(hook.result.current.hasUnsaved).toBe(true)
    act(() => window.dispatchEvent(new Event("pagehide")))
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("C")
    expect(identityOf(readRecoveryDraft(pageId, "en", true))).toBe("B")
  })

  it("single-flights rapid Save, keeps a newer edit and refuses pending Publish", async () => {
    seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
    const hook = mount(A, makePage(A), writer)
    edit(hook)
    let first!: Promise<boolean>, second!: Promise<boolean>
    act(() => { first = hook.result.current.save(); second = hook.result.current.save() })
    expect(first).toBe(second)
    await act(async () => { await hook.result.current.publish() })
    expect(hook.publishPage).not.toHaveBeenCalled()
    edit(hook, { ...C, title: "Newer edit" })
    await act(async () => { acknowledge({ updatedAt: Date.now() }); expect(await first).toBe(true) })
    expect(writer).toHaveBeenCalledOnce()
    expect(hook.result.current.hasUnsaved).toBe(true)
    expect(readRecoveryDraft(pageId, "en")?.title).toBe("Newer edit")
    expect(identityOf(readRecoveryDraft(pageId, "en", true))).toBe("B")
  })

  it("preserves EN copies across a locale switch while Save is pending", async () => {
    seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    const hook = mount(A, makePage(A), () => new Promise(resolve => { acknowledge = resolve }))
    edit(hook)
    let saving!: Promise<boolean>
    act(() => { saving = hook.result.current.save() })
    await act(async () => { await Promise.resolve() })
    edit(hook, A, "fr")
    await act(async () => { acknowledge({ updatedAt: Date.now() }); await saving })
    expect(readRecoveryDraft(pageId, "fr")).toBeNull()
    expect(identityOf(readRecoveryDraft(pageId, "en", true))).toBe("B")
    edit(hook)
    expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
  })

  it.each(["locked", "stale"])("C5 %s still refuses without dropping B/C", async reason => {
    seed()
    const writer = vi.fn<SaveSnapshotEditorDraft>(async () => { throw new Error(staleSaveMessage) })
    const hook = mount(A, makePage(A), writer, reason === "locked"
      ? { refreshEditorLock: async () => false }
      : {})
    edit(hook)
    await act(async () => expect(await hook.result.current.save()).toBe(false))
    expect(writer).toHaveBeenCalledTimes(reason === "locked" ? 0 : 1)
    if (reason === "stale") expect(hook.onSaveConflict).toHaveBeenCalledOnce()
    expect(hook.result.current.hasUnsaved).toBe(true)
    expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
    await act(async () => { await hook.result.current.ensureSaved(); await hook.result.current.publish() })
    expect(hook.result.current.recoveryRefused).toBe(true)
    expect(hook.publishPage).not.toHaveBeenCalled()
  })
})

describe("B503 fix11 sibling-language acknowledgement", () => {
  it.each(["shared only", "English edit", "English saved first", "failed", "refused"] as const)(
    "%s: retire only acknowledged shared content, keep real English edits",
    async scenario => {
      const french = { ...B, title: "Français", slug: "francais", metaTitle: "Titre français" }
      const image = "/social-shared.png"
      const englishWorking = {
        ...A, seoOgImage: image,
        ...(scenario === "English edit" ? { metaDescription: "Unsaved English SEO" } : {}),
      }
      const page = makePage(A)
      page.content = { ...page.content, fr: {
        title: french.title, metaTitle: french.metaTitle,
        metaDescription: french.metaDescription, blocks: french.blocks,
      } }
      page.localizedSlugs = { fr: french.slug }
      let savedBase = { ...base }
      const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
        expect(args.shared?.seo).toMatchObject({ ogImage: image })
        if (scenario === "failed") throw new Error("Save unavailable")
        savedBase = { ...base, sharedDraftGeneration: 2 }
        return { updatedAt: Date.now() + 1000 }
      })
      const hook = mount(A, page, writer, {
        getRecoveryBase: () => savedBase, getSavedRecoveryBase: () => savedBase,
        hasLiveLocaleBuffer: () => true,
        ...(scenario === "refused" ? { refreshEditorLock: async () => false } : {}),
      })
      hook.rerender({ currentDraft: englishWorking, locale: "en", currentPage: page })
      if (scenario === "English saved first") await save(hook)
      // Flush the English working copy before the language document is torn
      // down, as the parent language-switch capture does in the real editor.
      act(() => window.dispatchEvent(new Event("pagehide")))
      hook.rerender({ currentDraft: { ...french, seoOgImage: image }, locale: "fr", currentPage: page })
      const acknowledged = scenario !== "failed" && scenario !== "refused"
      await act(async () => expect(await hook.result.current.save()).toBe(acknowledged))
      const storedEnglish = acknowledged ? { ...A, seoOgImage: image } : A
      const storedPage = { ...page,
        ...(acknowledged ? { seo: { ogImage: image }, updatedAt: Date.now() + 1000 } : {}),
      }
      hook.rerender({ currentDraft: englishWorking, locale: "en", currentPage: storedPage })
      hook.unmount()
      const reload = mount(storedEnglish, storedPage, writer, {
        getRecoveryBase: () => savedBase, getSavedRecoveryBase: () => savedBase,
        initialSavedRecoveryBase: savedBase,
      })
      if (scenario === "English edit" || !acknowledged) {
        expect(reload.result.current.recoveryDraft?.seoOgImage).toBe(image)
        expect(reload.result.current.recoveryDraft?.metaDescription).toBe(englishWorking.metaDescription)
        await act(async () => { await reload.result.current.publish() })
        expect(reload.publishPage).not.toHaveBeenCalled()
      } else {
        expect(reload.result.current.recoveryDraft).toBeNull()
        await act(async () => { await reload.result.current.publish() })
        expect(reload.publishPage).toHaveBeenCalledOnce()
      }
    }
  )

  it.each(["retained offer", "refusal", "stale language base", "different shared image"] as const)(
    "shared acknowledgement preserves a sibling %s",
    async protection => {
      const image = "/social-shared.png"
      let savedBase = { ...base }
      const writer = vi.fn<SaveSnapshotEditorDraft>(async () => {
        savedBase = { ...base, sharedDraftGeneration: 2 }
        return { updatedAt: Date.now() + 1000 }
      })
      const hook = mount(A, makePage(A), writer, {
        getRecoveryBase: () => savedBase, getSavedRecoveryBase: () => savedBase,
      })
      edit(hook, { ...A, seoOgImage: image })
      act(() => window.dispatchEvent(new Event("pagehide")))
      edit(hook, { ...A, slug: "probe", seoOgImage: image }, "fr")
      const working = readRecoveryDraft(pageId, "en")!
      if (protection === "retained offer") {
        expect(retainRecoveryDraft(pageId, "en", working)).toBe(true)
      } else {
        writeRecoveryDraft(pageId, { ...working, base: working.base ?? null,
          ...(protection === "refusal" ? { base: { ...base, lifecycleGeneration: -1 } } : {}),
          ...(protection === "stale language base" ? { base: { ...base, draftGeneration: 0 } } : {}),
          ...(protection === "different shared image" ? { seoOgImage: "/other-unsaved-image.png" } : {}),
        })
      }
      const raw = window.sessionStorage.getItem(recoveryKey(pageId, "en"))
      await save(hook)
      expect(window.sessionStorage.getItem(recoveryKey(pageId, "en"))).toBe(raw)
      hook.unmount()
      const stored = { ...A, seoOgImage: image }
      const reload = mount(stored, { ...makePage(A, Date.now() + 1000), seo: { ogImage: image } }, writer, {
        initialSavedRecoveryBase: savedBase,
        getRecoveryBase: () => savedBase, getSavedRecoveryBase: () => savedBase,
      })
      expect(reload.result.current.recoveryDraft).not.toBeNull()
      await act(async () => { await reload.result.current.publish() })
      expect(reload.publishPage).not.toHaveBeenCalled()
    }
  )
})

describe("B503 capture and acknowledgement boundaries", () => {
  it.each([
    ["held stale working copy", false],
    ["refusal provenance + scope return", true],
  ] as const)("B503 recovery choice class guard: %s", (_scenario, restored) => {
    const staleBase = { ...base, lifecycleGeneration: -1 }
    const working = restored ? B : C
    if (restored)
      writeRecoveryDraft(pageId, { ...B, locale: "en", savedAt: 1000, base: staleBase })
    const hook = mount(A, makePage(A), vi.fn(), {
      hasLiveLocaleBuffer: () => true,
      getRecoveryBase: () => staleBase,
    })
    edit(hook, working)
    if (restored) act(() => hook.result.current.resolveRecoveryDraft(true))
    act(() => window.dispatchEvent(new Event("pagehide")))
    edit(hook, A, "fr")
    edit(hook, working)
    if (restored) {
      expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
      expect(hook.result.current.recoveryDraft?.base).toEqual(staleBase)
      act(() => hook.result.current.discardRecoveryDraft())
      expect(hook.result.current.recoveryDraft).toBeNull()
      expect(hook.result.current.hasUnsaved).toBe(true)
      act(() => window.dispatchEvent(new Event("pagehide")))
      edit(hook, A, "fr")
      edit(hook, working)
    }
    expect(hook.result.current.recoveryDraft).toBeNull()
    expect(hook.result.current.hasUnsaved).toBe(true)
    expect(readRecoveryDraft(pageId, "en")?.base).toEqual(staleBase)
    hook.unmount()
    const reload = mount(A, makePage(A, Date.now() + 1000), vi.fn())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe(restored ? "B" : "C")
    expect(reload.result.current.recoveryDraft?.base).toEqual(staleBase)
  })

  it.each(["type", "navigate-away", "restore", "discard"] as const)(
    "B503 final-review2 blocker 2 class guard: Save pending, choices wait, then %s",
    async transition => {
      seed()
      let acknowledge!: (value: { updatedAt: number }) => void
      const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
      const hook = mount(A, makePage(A), writer)
      edit(hook)
      let saving!: Promise<boolean>
      act(() => {
        saving = hook.result.current.save()
      })
      await act(async () => { await Promise.resolve() })
      expect(hook.result.current.isSaving).toBe(true)
      if (transition === "type") edit(hook, D)
      if (transition === "navigate-away") edit(hook, A, "fr")
      await act(async () => {
        acknowledge({ updatedAt: Date.now() + 1000 })
        expect(await saving).toBe(true)
      })
      expect(hook.result.current.isSaving).toBe(false)
      if (transition === "discard") act(() => hook.result.current.discardRecoveryDraft())
      if (transition === "restore") {
        edit(hook, B)
        act(() => hook.result.current.resolveRecoveryDraft(true))
        expect(hook.result.current.hasUnsaved).toBe(true)
        expect(readRecoveryDraft(pageId, "en")?.base).toEqual(base)
      }
      if (transition === "type") {
        expect(hook.result.current.hasUnsaved).toBe(true)
        expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("D")
      }
      expect(writer).toHaveBeenCalledOnce()
    }
  )

  it.each(["type", "navigate-away", "restore", "discard"] as const)(
    "B503 final-review2 blocker 1 class guard: B unanswered, Save C pending, %s D, late acknowledgement and reload",
    async transition => {
      const rawB = seed()
      let acknowledge!: (value: { updatedAt: number }) => void
      const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
      const hook = mount(A, makePage(A), writer)
      edit(hook)
      let saving!: Promise<boolean>
      act(() => { saving = hook.result.current.save() })
      await act(async () => { await Promise.resolve() })
      expect(writer).toHaveBeenCalledOnce()
      expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({ blocks: C.blocks })
      edit(hook, D)
      const acknowledgedAt = Date.now() + 1000
      if (transition === "navigate-away") hook.unmount()
      if (transition === "discard") act(() => hook.result.current.discardRecoveryDraft())
      // This transition chooses Restore for D only after reload. While Save
      // is pending, the owner has typed D and still has not answered B.
      await act(async () => { acknowledge({ updatedAt: acknowledgedAt }); expect(await saving).toBe(true) })
      if (transition !== "navigate-away") {
        expect(hook.result.current.hasUnsaved).toBe(true)
        hook.unmount()
      }
      expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("D")
      const reload = mount(C, makePage(C, acknowledgedAt), writer)
      expect(identityOf(reload.result.current.recoveryDraft)).toBe("D")
      if (transition === "restore") {
        edit(reload, D)
        act(() => reload.result.current.resolveRecoveryDraft(true))
        expect(reload.result.current.hasUnsaved).toBe(true)
      } else act(() => reload.result.current.discardRecoveryDraft())
      expect(identityOf(reload.result.current.recoveryDraft)).toBe(transition === "discard" ? "none" : "B")
      if (transition !== "discard")
        expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
    }
  )

  it("B503 final-review2 blocker 1: dirty English D, switch language, Save French C with a newer page-wide timestamp, reopen English", async () => {
    const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
      expect(args.localized?.locale).toBe("fr")
      expect(args.localized?.draft).toMatchObject({ blocks: C.blocks })
      return { updatedAt: Date.now() + 1000 }
    })
    const hook = mount(A, makePage(A), writer)
    edit(hook, D)
    edit(hook, A, "fr")
    edit(hook, C, "fr")
    await save(hook)
    hook.unmount()
    const reload = mount(A, makePage(A, Date.now() + 1000), writer)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("D")
    expect(reload.result.current.recoveryDraft?.base).toEqual(base)
  })

  it.each(["typing", "choice", "scope"])("aborts delayed capture after %s changes", async change => {
    seed()
    let capture!: (draft: PageSaveDraft) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>()
    const hook = mount(A, makePage(A), writer, {
      captureDraft: () => new Promise(resolve => { capture = resolve }),
    })
    edit(hook)
    let saving!: Promise<boolean>
    act(() => { saving = hook.result.current.save() })
    if (change === "typing") edit(hook, { ...C, title: "Later typing" })
    if (change === "choice") act(() => hook.result.current.discardRecoveryDraft())
    if (change === "scope") edit(hook, A, "fr")
    await act(async () => { capture(C); expect(await saving).toBe(false) })
    expect(writer).not.toHaveBeenCalled()
  })

  it("does not retire equal-content B when C is acknowledged", async () => {
    writeRecoveryDraft(pageId, { ...C, locale: "en", savedAt: 1000, base })
    const hook = mount(A, makePage(A), acceptedWriter().writer)
    edit(hook)
    await save(hook)
    expect(hook.result.current.recoveryDraft?.savedAt).toBe(1000)
    hook.unmount()
    expect(pending()?.savedAt).toBe(1000)
  })

  it("retains the offer on a History remount with a held working draft", async () => {
    seed()
    const hook = mount(A, makePage(A), acceptedWriter().writer)
    edit(hook)
    await save(hook)
    hook.unmount()
    const reload = mount(C, makePage(C), vi.fn(), {
      retainedSaveBase: { locale: "en", snapshot: snapshotForDraft(C), pageUpdatedAt: 100, stagingUpdatedAt: undefined },
    })
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  })
})

it("B503 fix9 partial localized success keeps returned A recoverable after shared failure", async () => {
  const rawB = seed()
  const submitted = { ...A, metaDescription: "SEO C", seoOgImage: "/social-c.png" }
  let commitLocalized!: () => void
  let failShared!: (error: Error) => void
  let stored = copy(A)
  const writer = vi.fn<SaveSnapshotEditorDraft>(async (args, onLocalizedSaved?: () => void) => {
    expect(args.localized?.draft).toMatchObject({ localized: { metaDescription: "SEO C" } })
    expect(args.shared?.seo).toMatchObject({ ogImage: "/social-c.png" })
    await new Promise<void>(resolve => { commitLocalized = resolve })
    stored = { ...A, metaDescription: submitted.metaDescription }
    onLocalizedSaved?.()
    await new Promise<never>((_, reject) => { failShared = reject })
    return { updatedAt: Date.now() + 1000 }
  })
  const hook = mount(A, makePage(A), writer)
  edit(hook, submitted)
  let saving!: Promise<boolean>
  act(() => { saving = hook.result.current.save() })
  await act(async () => { await Promise.resolve() })
  expect(writer).toHaveBeenCalledOnce()
  edit(hook, A)
  await act(async () => {
    commitLocalized()
    await Promise.resolve()
    failShared(new Error(staleSaveMessage))
    expect(await saving).toBe(false)
  })
  expect(stored.metaDescription).toBe("SEO C")
  expect(stored.seoOgImage).toBe("")
  expect(hook.onSaveConflict).toHaveBeenCalledOnce()
  expect(hook.result.current.hasUnsaved).toBe(true)
  hook.unmount()
  expect(snapshotForDraft(readRecoveryDraft(pageId, "en")!)).toBe(snapshotForDraft(A))
  const reload = mount(stored, makePage(stored, Date.now() + 1000), writer)
  expect(snapshotForDraft(reload.result.current.recoveryDraft!)).toBe(snapshotForDraft(A))
  act(() => reload.result.current.discardRecoveryDraft())
  expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
})

it.each(["unchanged", "newer text", "newer address"] as const)(
  "B503 fix9 late allocated-address acknowledgement reconciles %s after navigation", async change => {
    const submitted = { ...A, slug: "contact" }
    let acknowledge!: (value: { updatedAt: number; slug: string }) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
    const hook = mount(A, makePage(A), writer, { addressIntent: () => "generated" })
    edit(hook, submitted)
    let saving!: Promise<boolean>
    act(() => { saving = hook.result.current.save() })
    await act(async () => { await Promise.resolve() })
    expect(writer).toHaveBeenCalledOnce()
    expect(writer.mock.calls[0][0].localized).toMatchObject({ locale: "en", slug: "contact", addressIntent: "generated" })
    const latest = change === "newer text" ? { ...submitted, metaDescription: "Later SEO D" }
      : change === "newer address" ? { ...submitted, slug: "later-address" } : submitted
    if (change !== "unchanged") edit(hook, latest)
    hook.unmount()
    expect(snapshotForDraft(readRecoveryDraft(pageId, "en")!)).toBe(snapshotForDraft(latest))
    const updatedAt = Date.now() + 1000
    await act(async () => { acknowledge({ updatedAt, slug: "contact-2" }); expect(await saving).toBe(true) })
    const stored = { ...submitted, slug: "contact-2" }
    const reload = mount(stored, makePage(stored, updatedAt), writer)
    expect(reload.result.current.hasUnsaved).toBe(false)
    if (change === "unchanged") {
      expect(readRecoveryDraft(pageId, "en")).toBeNull()
      expect(reload.result.current.recoveryDraft).toBeNull()
      await act(async () => { await reload.result.current.publish() })
      expect(reload.publishPage).toHaveBeenCalledOnce()
      expect(writer).toHaveBeenCalledOnce()
    } else {
      expect(snapshotForDraft(reload.result.current.recoveryDraft!)).toBe(snapshotForDraft(latest))
      await act(async () => { await reload.result.current.publish() })
      expect(reload.publishPage).not.toHaveBeenCalled()
    }
  }
)

// Real rich-text history plus the save/storage seam. PageEditor banner wiring
// (including ignored clicks and later explicit Restore) is covered in history-slot.
function PendingHistoryProbe({ writer, observe, publisher, initialDraft = A }: {
  writer: SaveSnapshotEditorDraft
  observe(state: ReturnType<typeof usePageSave>): void
  publisher?: PublishPage
  initialDraft?: PageSaveDraft
}) {
  const [draft, setDraft] = useState(initialDraft)
  const state = usePageSave({
    page: makePage(initialDraft), defaultLocale: "en", currentLocale: "en", draft,
    initialPageDraftHandoff: null, getSavedRecoveryBase: getBase, getRecoveryBase: getBase,
    hasStaging: false, stagingUpdatedAt: undefined,
    saveSnapshotDraft: writer,
    publishPage: publisher ?? (async () => ({ updatedAt: 500 })),
    discardDraft: async () => null, updatePage: async () => ({ updatedAt: 102 }),
    refreshEditorLock: async () => true, refuseDraft: () => false,
    refuseAddress: async () => false, setSavedSlugByLocale: () => {},
    confirmPrePublishReadiness: async () => true, confirmDiscard: async () => true,
    onSaveConflict: async () => undefined, router: { refresh() {} },
  })
  useLayoutEffect(() => observe(state))
  const block = draft.blocks[0]
  if (block.type !== articleType) throw new Error("Expected rich-text fixture")
  return (
    <RichTextHistoryGuard disabled={state.isSaving} isPending={state.isSaveOrPublishPending}>
      <RichTextEditor
        label="Probe body"
        value={block.primary.body}
        contract="full"
        onChange={(body) => setDraft(previous => ({
          ...previous,
          blocks: previous.blocks.map(item => item.type === articleType
            ? { ...item, primary: { ...item.primary, body } } : item),
        }))}
      />
      <SeoPanel
        {...draft} currentLocale="en" canGenerate={false}
        metaGenerationAvailable={false} isGeneratingMeta={false}
        fieldSourceMetaTitle="" fieldSourceMetaDescription=""
        fieldTranslate={undefined} fieldGenerate={undefined}
        onGenerateMeta={() => {}}
        onMetaTitleChange={value => setDraft(previous => ({ ...previous, metaTitle: value }))}
        onMetaDescriptionChange={value => setDraft(previous => ({ ...previous, metaDescription: value }))}
        onSeoNoIndexChange={() => {}} onSeoNoFollowChange={() => {}}
        onSeoOgTitleChange={() => {}} onSeoOgDescriptionChange={() => {}}
        onSeoOgImageChange={() => {}}
      />
      <button type="button" onClick={() => void state.save()}>Save probe</button>
      <button type="button" onClick={() => void state.publish()}>Publish probe</button>
    </RichTextHistoryGuard>
  )
}

it.each([
  ["body Backspace", "acknowledgement"],
  ["SEO native undo", "acknowledgement"],
  ["body Backspace", "failure"],
  ["SEO native undo", "failure"],
] as const)("B503 fix8 stale comparison: %s returns to A before Save %s and navigation", async (field, outcome) => {
  vi.useRealTimers()
  const rawB = seed()
  const initialDraft = { ...A, metaDescription: "SEO A" }
  let acknowledge!: (value: { updatedAt: number }) => void
  let reject!: (error: Error) => void
  const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise((resolve, fail) => {
    acknowledge = resolve
    reject = fail
  }))
  let state!: ReturnType<typeof usePageSave>
  const view = render(<AdminI18nProvider locale="en"><ConfirmProvider>
    <PendingHistoryProbe initialDraft={initialDraft} writer={writer} observe={value => { state = value }} />
  </ConfirmProvider></AdminI18nProvider>)
  const body = screen.getByRole("textbox", { name: "Probe body" }) as HTMLElement & { editor: Editor }
  const description = screen.getByLabelText("Meta description")
  if (field === "body Backspace") act(() => {
    body.editor.commands.focus("end")
    body.editor.commands.insertContent("x")
  })
  else fireEvent.input(description, { target: { value: "SEO Ax" }, inputType: "insertText", data: "x" })
  const submitted = field === "body Backspace"
    ? { ...initialDraft, blocks: initialDraft.blocks.map(block => block.type === articleType
      ? { ...block, primary: { ...block.primary, body: JSON.stringify(body.editor.getJSON()) } } : block) }
    : { ...initialDraft, metaDescription: "SEO Ax" }
  // Exercise cleanup of an existing working C as well as retention of B.
  act(() => window.dispatchEvent(new Event("pagehide")))
  fireEvent.click(screen.getByRole("button", { name: "Save probe" }))
  await waitFor(() => expect(writer).toHaveBeenCalledOnce())
  expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({
    blocks: submitted.blocks, localized: { metaDescription: submitted.metaDescription },
  })
  if (field === "body Backspace") {
    expect(fireEvent.keyDown(body, { key: "Backspace" })).toBe(true)
    // jsdom has no native contenteditable deletion; apply its one-character transaction.
    act(() => {
      const end = body.editor.state.doc.content.size - 1
      body.editor.commands.deleteRange({ from: end - 1, to: end })
    })
    expect(body.editor.getText()).toBe("Probe content A")
  } else {
    // Edit > Undo emits input, with no keyboard event and no ProseMirror transaction.
    fireEvent.input(description, { target: { value: "SEO A" }, inputType: "historyUndo" })
    expect(description).toHaveValue("SEO A")
  }
  expect(state.isSaving).toBe(true)
  expect(state.hasUnsaved).toBe(true)
  act(() => window.dispatchEvent(new Event("pagehide")))
  expect(snapshotForDraft(readRecoveryDraft(pageId, "en")!)).toBe(snapshotForDraft(initialDraft))
  expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
  if (outcome === "acknowledgement") view.unmount()
  const acknowledgedAt = Date.now() + 1000
  await act(async () => {
    if (outcome === "failure") reject(new Error("write failed"))
    else acknowledge({ updatedAt: acknowledgedAt })
  })
  if (outcome === "failure") {
    expect(state.isSaving).toBe(false)
    expect(state.hasUnsaved).toBe(false)
    view.unmount()
  }
  const stored = outcome === "failure" ? initialDraft : submitted
  const reload = mount(stored, makePage(stored, acknowledgedAt), writer)
  expect(reload.result.current.hasUnsaved).toBe(false)
  if (outcome === "failure") expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  else {
    expect(snapshotForDraft(reload.result.current.recoveryDraft!)).toBe(snapshotForDraft(initialDraft))
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  }
  expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
})

it.each(["acknowledgement", "failure"] as const)(
  "B503 fix8 unchanged pending payload keeps its backup through navigation and %s", async outcome => {
    const rawB = seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    let reject!: (error: Error) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise((resolve, fail) => {
      acknowledge = resolve
      reject = fail
    }))
    const hook = mount(A, makePage(A), writer)
    edit(hook)
    let saving!: Promise<boolean>
    act(() => { saving = hook.result.current.save() })
    await act(async () => { await Promise.resolve() })
    expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({ blocks: C.blocks })
    hook.unmount()
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("C")
    await act(async () => {
      if (outcome === "failure") reject(new Error("write failed"))
      else acknowledge({ updatedAt: Date.now() + 1000 })
      expect(await saving).toBe(outcome === "acknowledgement")
    })
    const stored = outcome === "failure" ? A : C
    const reload = mount(stored, makePage(stored, Date.now() + 1000), writer)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe(outcome === "failure" ? "C" : "B")
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
  }
)

it.each(["debounce", "scope departure", "scope return"] as const)(
  "B503 fix8 stale comparison: returning to old A survives %s during Save C", async transition => {
    const rawB = seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
    const hook = mount(A, makePage(A), writer)
    edit(hook)
    let saving!: Promise<boolean>
    act(() => { saving = hook.result.current.save() })
    await act(async () => { await Promise.resolve() })
    expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({ blocks: C.blocks })
    edit(hook, A)
    expect(hook.result.current.hasUnsaved).toBe(true)
    if (transition === "debounce") await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    else {
      edit(hook, { ...A, title: "", slug: "", blocks: [] }, "fr")
      if (transition === "scope return") edit(hook, A)
    }
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("A")
    hook.unmount()
    await act(async () => { acknowledge({ updatedAt: Date.now() + 1000 }); expect(await saving).toBe(true) })
    const reload = mount(C, makePage(C, Date.now() + 1000), writer)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("A")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
  }
)

it.each(["restore", "undo"] as const)(
  "B503 fix6 class guard: pending Save blocks history, then %s preserves the chosen recovery",
  async action => {
    vi.useRealTimers()
    const rawB = seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
    let state!: ReturnType<typeof usePageSave>
    const view = render(
      <AdminI18nProvider locale="en">
        <ConfirmProvider>
          <PendingHistoryProbe writer={writer} observe={value => { state = value }} />
        </ConfirmProvider>
      </AdminI18nProvider>
    )
    const body = screen.getByRole("textbox", { name: "Probe body" }) as HTMLElement & { editor: Editor }
    act(() => {
      body.editor.commands.selectAll()
      body.editor.commands.insertContent("Probe content C")
    })
    fireEvent.click(screen.getByRole("button", { name: "Save probe" }))
    await waitFor(() => expect(writer).toHaveBeenCalledOnce())
    expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({ blocks: C.blocks })
    expect(state.isSaving).toBe(true)
    expect(identityOf(state.recoveryDraft)).toBe("B")
    const undo = screen.getByTitle("Undo")
    const redo = screen.getByTitle("Redo")
    expect(undo).toBeDisabled()
    expect(redo).toBeDisabled()
    fireEvent.click(undo)
    expect(fireEvent.keyDown(body, { key: "z", metaKey: true })).toBe(false)
    expect(body.editor.getText()).toBe("Probe content C")
    await act(async () => { acknowledge({ updatedAt: Date.now() + 1000 }) })
    expect(state.isSaving).toBe(false)
    expect(state.hasUnsaved).toBe(false)
    expect(undo).toBeEnabled()
    expect(redo).toBeEnabled()
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
    if (action === "restore") {
      act(() => {
        body.editor.commands.selectAll()
        body.editor.commands.insertContent("Probe content D")
      })
      expect(identityOf(state.recoveryDraft)).toBe("B")
      expect(state.hasUnsaved).toBe(true)
      // The owner's later explicit Restore replaces D with B, using B's base.
      act(() => {
        body.editor.commands.selectAll()
        body.editor.commands.insertContent("Probe content B")
        state.resolveRecoveryDraft(true)
      })
      expect(body.editor.getText()).toBe("Probe content B")
      expect(readRecoveryDraft(pageId, "en")?.base).toEqual(base)
    } else {
      fireEvent.click(undo)
      await waitFor(() => expect(body.editor.getText()).toBe("Probe content A"))
      expect(state.hasUnsaved).toBe(true)
      act(() => window.dispatchEvent(new Event("pagehide")))
      view.unmount()
      const reload = mount(C, makePage(C, Date.now() + 1000), writer)
      expect(identityOf(reload.result.current.recoveryDraft)).toBe("A")
      expect(identityOf(readRecoveryDraft(pageId, "en", true))).toBe("B")
    }
  }
)

it.each(["historyUndo", "historyRedo"] as const)(
  "B503 fix7 native %s is blocked during Save and latest typing survives navigation",
  async inputType => {
    vi.useRealTimers()
    const rawB = seed()
    let acknowledge!: (value: { updatedAt: number }) => void
    const writer = vi.fn<SaveSnapshotEditorDraft>(() => new Promise(resolve => { acknowledge = resolve }))
    let state!: ReturnType<typeof usePageSave>
    const view = render(<AdminI18nProvider locale="en"><ConfirmProvider>
      <PendingHistoryProbe writer={writer} observe={value => { state = value }} />
    </ConfirmProvider></AdminI18nProvider>)
    const body = screen.getByRole("textbox", { name: "Probe body" }) as HTMLElement & { editor: Editor }
    const editor = body.editor
    act(() => {
      editor.commands.selectAll()
      editor.commands.insertContent("Probe content C")
      if (inputType === "historyRedo") {
        editor.view.dispatch(closeHistory(editor.state.tr))
        editor.commands.selectAll()
        editor.commands.insertContent("Probe content D")
        editor.commands.undo()
      }
    })
    fireEvent.click(screen.getByRole("button", { name: "Save probe" }))
    await waitFor(() => expect(writer).toHaveBeenCalledOnce())
    expect(writer.mock.calls[0][0].localized?.draft).toMatchObject({ blocks: C.blocks })
    expect(state.isSaving).toBe(true)
    const native = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType })
    act(() => body.dispatchEvent(native))
    expect(native.defaultPrevented).toBe(true)
    expect(editor.getText()).toBe("Probe content C")
    // Direct history commands bypass DOM/React handlers and must also fail.
    act(() => inputType === "historyUndo" ? editor.commands.undo() : editor.commands.redo())
    expect(editor.getText()).toBe("Probe content C")
    act(() => {
      editor.commands.selectAll()
      editor.commands.insertContent("Probe content D")
    })
    expect(editor.getText()).toBe("Probe content D")
    act(() => window.dispatchEvent(new Event("pagehide")))
    view.unmount()
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("D")
    expect(window.sessionStorage.getItem(`${recoveryKey(pageId, "en")}:retained`)).toBe(rawB)
    await act(async () => acknowledge({ updatedAt: Date.now() + 1000 }))
    const reload = mount(C, makePage(C, Date.now() + 1000), writer)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("D")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  }
)

it.each(["success", "failure"] as const)(
  "B503 fix7 Publish keeps Undo/Redo disabled until %s settles",
  async outcome => {
    vi.useRealTimers()
    let finish!: (value: Awaited<ReturnType<PublishPage>>) => void
    let fail!: (error: Error) => void
    const publisher = vi.fn<PublishPage>(() => new Promise((resolve, reject) => { finish = resolve; fail = reject }))
    const writer = vi.fn<SaveSnapshotEditorDraft>(async () => ({ updatedAt: Date.now() + 1000 }))
    let state!: ReturnType<typeof usePageSave>
    render(<AdminI18nProvider locale="en"><ConfirmProvider>
      <PendingHistoryProbe writer={writer} publisher={publisher} observe={value => { state = value }} />
    </ConfirmProvider></AdminI18nProvider>)
    const body = screen.getByRole("textbox", { name: "Probe body" }) as HTMLElement & { editor: Editor }
    act(() => { body.editor.commands.selectAll(); body.editor.commands.insertContent("Probe content C") })
    fireEvent.click(screen.getByRole("button", { name: "Publish probe" }))
    await waitFor(() => expect(publisher).toHaveBeenCalledOnce())
    expect(state.isSaving).toBe(false)
    expect(state.isPublishing).toBe(true)
    expect(screen.getByTitle("Undo")).toBeDisabled()
    expect(screen.getByTitle("Redo")).toBeDisabled()
    act(() => body.editor.commands.undo())
    expect(body.editor.getText()).toBe("Probe content C")
    await act(async () => {
      if (outcome === "success") finish({ updatedAt: Date.now() + 2000 })
      else fail(new Error("Publish unavailable"))
    })
    expect(state.isSaveOrPublishPending()).toBe(false)
    expect(screen.getByTitle("Undo")).toBeEnabled()
    expect(screen.getByTitle("Redo")).toBeEnabled()
    act(() => body.editor.commands.undo())
    expect(body.editor.getText()).toBe("Probe content A")
  }
)

it("B503 fix7 runtime bridge carries pending history into the real preview editor", async () => {
  vi.useRealTimers()
  const input: LiveFrameInput = {
    sessionId: "b503", pageId, locale: "en", defaultLocale: "en", languageVersion: 1,
    buildId: (await import("@/lib/preview-build-id")).PREVIEW_BUILD_ID,
    pageType: "page", title: "Probe", blocks: [], selectedBlockId: null,
    inlineEditingEnabled: true, mode: "light",
  }
  let editor: Editor | null = null
  const props = {
    identity: input, page: { pageType: "page" } as BlockBodyDoc,
    config: { defaultLocale: "en", enabledLocales: ["en"], languageVersion: 1 },
    shell: {
      header: { logoUrl: null, locale: "en", defaultLocale: "en", enabledLocales: ["en"], languageVersion: 1, mainMenuItems: [] },
      footer: { logoUrl: null, locale: "en", defaultLocale: "en", cardsBySource: {}, footerMenu: null, chrome: null },
    },
  }
  render(<AdminI18nProvider locale="en"><LivePreviewFrameRuntime {...props} /></AdminI18nProvider>)
  const bridge = (window as LiveFrameWindow).__formulacmsLiveFrame!
  act(() => { expect(bridge.connect(input, {
    activeEditor: value => { editor = value }, selectBlock() {}, selectField() {}, commit() {},
    change() {}, conflict() {}, save() {}, unavailable() {}, context() {},
  })).toBe(true) })
  const body = await screen.findByRole("textbox", { name: "Preview history probe" })
  const active = editor!
  act(() => { active.commands.selectAll(); active.commands.insertContent("Preview C") })
  act(() => {
    expect(bridge.replaceInput({ ...input, historyActionsPending: true })).toBe(true)
    // Guard reads the accepted input immediately, before React commits it.
    active.commands.undo()
  })
  expect(active.getText()).toBe("Preview C")
  for (const shortcut of [
    { key: "z", metaKey: true }, { key: "z", ctrlKey: true },
    { key: "Z", metaKey: true, shiftKey: true }, { key: "y", ctrlKey: true },
  ]) expect(fireEvent.keyDown(body, shortcut)).toBe(false)
  expect(active.getText()).toBe("Preview C")
  act(() => active.commands.keyboardShortcut("Mod-z"))
  expect(active.getText()).toBe("Preview C")
  const native = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "historyUndo" })
  act(() => body.dispatchEvent(native))
  expect(native.defaultPrevented).toBe(true)
  expect(active.getText()).toBe("Preview C")
  act(() => { active.commands.selectAll(); active.commands.insertContent("Preview D") })
  expect(active.getText()).toBe("Preview D")
  act(() => { expect(bridge.replaceInput({ ...input, historyActionsPending: false })).toBe(true) })
  act(() => active.commands.undo())
  expect(active.getText()).toBe("Preview A")
})

it("Discard B keeps current unsaved C without re-offering its working backup", () => {
  seed()
  const hook = mount(A, makePage(A), vi.fn())
  edit(hook)
  act(() => window.dispatchEvent(new Event("pagehide")))
  act(() => hook.result.current.discardRecoveryDraft())
  expect(hook.result.current.recoveryDraft).toBeNull()
  expect(hook.result.current.hasUnsaved).toBe(true)
  expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("C")
  expect(readRecoveryDraft(pageId, "en", true)).toBeNull()
})


describe("B503 review1 recovery transitions", () => {
  it("B503 review1 finding 1: B, C, reload, unanswered C, D, Save, reload retains C and B", async () => {
    seed()
    const first = mount(A, makePage(A), vi.fn())
    edit(first)
    first.unmount()
    let stored = copy(A)
    let updatedAt = 100
    const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
      expect(args.localized?.draft.pageType).toBe("page")
      if (args.localized?.draft.pageType !== "page") throw new Error("Expected page draft")
      expect(args.localized.draft.blocks).toEqual(D.blocks)
      stored = copy(D)
      updatedAt = Date.now() + 1000
      return { updatedAt }
    })
    const second = mount(A, makePage(A), writer)
    expect(identityOf(second.result.current.recoveryDraft)).toBe("C")
    edit(second, D)
    await save(second)
    expect(writer).toHaveBeenCalledOnce()
    expect(second.result.current.hasUnsaved).toBe(false)
    second.unmount()
    const reload = mount(stored, makePage(stored, updatedAt), writer)
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("C")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(reload.result.current.recoveryDraft).toBeNull()
    expect(identityOf(stored)).toBe("D")
  })

  it("B503 review1 finding 2: B unanswered, EN C, FR, EN D, reload preserves latest D and B", () => {
    seed()
    const hook = mount(A, makePage(A), vi.fn(), { hasLiveLocaleBuffer: () => true })
    edit(hook)
    // This page has no saved FR content; switch to its actual empty form.
    edit(hook, { ...A, title: "", slug: "", blocks: [] }, "fr")
    edit(hook)
    expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
    edit(hook, D)
    hook.unmount()
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("D")
    expect(readRecoveryDraft(pageId, "fr")).toBeNull()
    const reload = mount(A, makePage(A), vi.fn())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("D")
    act(() => reload.result.current.discardRecoveryDraft())
    expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
  })

  it("B503 review1 finding 3: B, backed-up C, immediate D and Discard B does not offer C or block Publish", async () => {
    seed()
    const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
      expect(args.localized?.draft.pageType).toBe("page")
      if (args.localized?.draft.pageType !== "page") throw new Error("Expected page draft")
      expect(args.localized.draft.blocks).toEqual(D.blocks)
      return { updatedAt: Date.now() + 1000 }
    })
    const hook = mount(A, makePage(A), writer)
    edit(hook)
    await act(async () => { await vi.advanceTimersByTimeAsync(250) })
    expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe("C")
    edit(hook, D)
    act(() => hook.result.current.discardRecoveryDraft())
    expect(hook.result.current.recoveryDraft).toBeNull()
    expect(hook.result.current.hasUnsaved).toBe(true)
    await act(async () => { await hook.result.current.publish() })
    expect(writer).toHaveBeenCalledOnce()
    expect(hook.publishPage).toHaveBeenCalledOnce()
    expect(hook.result.current.hasUnsaved).toBe(false)
  })

  it.each([
    ["save", false], ["reload", false], ["locale return", false],
    ["restore", false], ["discard", false],
    ["restore", true], ["discard", true],
  ] as const)(
    "B503 fixcheck1 finding 1 class guard: %s with malformed companion {invalid = %s",
    async (transition, malformedCompanion) => {
      seed()
      if (malformedCompanion) {
        const key = recoveryKey(pageId, "en")
        window.sessionStorage.setItem(`${key}:retained`, "{invalid")
        const writer = vi.fn<SaveSnapshotEditorDraft>(async args => {
          expect(args.localized?.draft.pageType).toBe("page")
          if (args.localized?.draft.pageType !== "page") throw new Error("Expected page draft")
          expect(args.localized.draft.blocks).toEqual(B.blocks)
          return { updatedAt: Date.now() + 1000 }
        })
        const hook = mount(A, makePage(A), writer)
        expect(identityOf(hook.result.current.recoveryDraft)).toBe("B")
        await act(async () => { await hook.result.current.publish() })
        expect(hook.publishPage).not.toHaveBeenCalled()
        expect(writer).not.toHaveBeenCalled()
        const removeItem = vi.spyOn(Storage.prototype, "removeItem")
        if (transition === "restore") {
          edit(hook, B)
          act(() => hook.result.current.resolveRecoveryDraft(true))
        } else act(() => hook.result.current.discardRecoveryDraft())
        expect(hook.result.current.recoveryDraft).toBeNull()
        // Restore may write B back as an adopted dirty draft, but the original
        // offer must first be consumed independently of companion parsing.
        expect(removeItem).toHaveBeenCalledWith(key)
        expect(window.sessionStorage.getItem(`${key}:retained`)).toBe("{invalid")
        if (transition === "restore") await save(hook)
        else expect(window.sessionStorage.getItem(key)).toBeNull()
        hook.unmount()
        const saved = transition === "restore" ? B : A
        const reload = mount(saved, makePage(saved, transition === "restore" ? Date.now() + 1000 : 100), writer)
        expect(reload.result.current.recoveryDraft).toBeNull()
        expect(reload.result.current.hasUnsaved).toBe(false)
        await act(async () => { await reload.result.current.publish() })
        expect(reload.publishPage).toHaveBeenCalledOnce()
        expect(writer).toHaveBeenCalledTimes(transition === "restore" ? 1 : 0)
        return
      }
      const server = acceptedWriter()
      const hook = mount(A, makePage(A), server.writer, { hasLiveLocaleBuffer: () => true })
      edit(hook)
      await act(async () => { await vi.advanceTimersByTimeAsync(250) })
      if (transition === "locale return") {
        edit(hook, A, "fr")
        edit(hook)
      }
      if (transition === "save") await save(hook)
      if (transition === "restore") {
        edit(hook, B)
        act(() => hook.result.current.resolveRecoveryDraft(true))
      }
      if (transition === "discard") {
        // The latest synchronous input can precede a render and the next backup.
        // Discard must never turn the previous backup into an unanswered offer.
        edit(hook, D)
        act(() => hook.result.current.discardRecoveryDraft())
        expect(hook.result.current.recoveryDraft).toBeNull()
      }
      hook.unmount()
      const expectedLive = transition === "restore" ? "B" : transition === "discard" ? "D" : "C"
      if (transition === "save") expect(identityOf(server.draft())).toBe(expectedLive)
      else expect(identityOf(readRecoveryDraft(pageId, "en"))).toBe(expectedLive)
      const reload = mount(server.draft(), server.page(), server.writer)
      if (transition === "restore" || transition === "discard") {
        expect(identityOf(reload.result.current.recoveryDraft)).toBe(expectedLive)
        act(() => reload.result.current.discardRecoveryDraft())
        expect(reload.result.current.recoveryDraft).toBeNull()
      } else {
        if (transition !== "save") {
          expect(identityOf(reload.result.current.recoveryDraft)).toBe("C")
          act(() => reload.result.current.discardRecoveryDraft())
        }
        expect(identityOf(reload.result.current.recoveryDraft)).toBe("B")
      }
    }
  )
})
