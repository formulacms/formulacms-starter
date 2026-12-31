import type { ReactNode } from "react"
import { act, renderHook } from "@testing-library/react"
import { formulacmsBlockTypes } from "@/test-utils/block-profile"
import { createSampleBlock } from "@/lib/blocks/sample"
import { ConvexError } from "convex/values"
import { NextIntlClientProvider } from "next-intl"
import { toast } from "@/lib/toast"
import { beforeEach, expect, it, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Page } from "../lib/types"
import {
  usePageSave,
  type PageSaveDraft,
  type SaveSnapshotEditorDraft,
} from "./use-page-save"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))
beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

const page = {
  _id: "page_1" as Id<"pages">,
  _creationTime: 1,
  slug: "home",
  pageType: "page",
  status: "draft",
  createdAt: 100,
  updatedAt: 100,
  content: { en: { title: "Home", blocks: [] } },
  createdBy: "user_1",
} as Extract<Page, { pageType: "page" }>
const draft: PageSaveDraft = {
  title: "Home",
  slug: "home",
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
}

it.each([
  ["en", true, false],
  ["fr", true, false],
  ["en", false, false],
  ["fr", false, false],
  ["en", false, true],
  ["fr", false, true],
  ["en", false, false, "validator"],
  ["fr", false, false, "validator"],
] as const)(
  "FCR-3 save failure %s coded=%s blank FR=%s kind=%s keeps draft and displays translated safe copy",
  async (locale, coded, blankFrench, kind?: "validator") => {
    const messages = locale === "fr" ? fr : en
    const error = coded
      ? new ConvexError({
          code: "SLUG_TAKEN",
          message: "Private server slug diagnostic",
        })
      : new Error(kind === "validator"
          ? "[CONVEX M(cms/publication:saveEditorDraft)] ArgumentValidationError at .localized.draft"
          : "Private server slug diagnostic")
    const saveSnapshotDraft = vi
      .fn<SaveSnapshotEditorDraft>()
      .mockRejectedValue(error)
    const onSaveConflict = vi.fn(async () => undefined)
    const hook = renderHook(
      ({ draft }) =>
        usePageSave({
          page: blankFrench
            ? {
                ...page,
                content: {
                  ...page.content,
                  fr: { title: "Accueil", blocks: [] },
                },
              }
            : page,
          defaultLocale: "en",
          currentLocale: blankFrench ? "fr" : "en",
          initialPageDraftHandoff: null,
          draft,
          hasStaging: false,
          stagingUpdatedAt: undefined,
          saveSnapshotDraft,
          publishPage: vi.fn(async () => ({ updatedAt: 500 })),
          discardDraft: vi.fn(async () => null),
          updatePage: vi.fn(async () => ({ updatedAt: 102 })),
          refreshEditorLock: vi.fn(async () => true),
          setSavedSlugByLocale: vi.fn(),
          confirmPrePublishReadiness: vi.fn(async () => true),
          confirmDiscard: vi.fn(async () => true),
          onSaveConflict,
          router: { refresh: vi.fn() },
        }),
      {
        initialProps: { draft },
        wrapper: ({ children }: { children: ReactNode }) => (
          <NextIntlClientProvider locale={locale} messages={messages}>
            {children}
          </NextIntlClientProvider>
        ),
      }
    )
    const edited = {
      ...draft,
      title: blankFrench ? "" : "Changed title",
      blocks: kind === "validator" ? formulacmsBlockTypes.map((type) => {
        // Stored rows already have stable identities, in each list of the block (strictBlockProfile).
        let row = 0
        return JSON.parse(JSON.stringify(createSampleBlock(type)), (_key, value) =>
          Array.isArray(value) ? value.map((item) => typeof item === "object" && item ? { ...item, itemId: `${type}-${row++}` } : item) : value)
      }) : [],
    }
    hook.rerender({ draft: edited })
    let saved: boolean | undefined
    await act(async () => {
      saved = await hook.result.current.save()
    })
    expect(saved).toBe(false)
    expect(saveSnapshotDraft).toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(hook.result.current.hasUnsaved).toBe(true)
    expect(onSaveConflict).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      coded
        ? messages.caughtErrors.slugTaken
        : messages.editor.pageSave.saveFailed
    )
    expect(toast.error).not.toHaveBeenCalledWith(
      "Private server slug diagnostic"
    )
    if (kind === "validator") {
      // A refused write must leave the exact authored draft available to retry.
      const first = structuredClone(saveSnapshotDraft.mock.calls[0][0])
      expect(first.localized?.draft).toMatchObject({ blocks: edited.blocks })
      saveSnapshotDraft.mockResolvedValue({ updatedAt: 101 })
      await act(async () => { saved = await hook.result.current.save() })
      expect(saved).toBe(true)
      expect(saveSnapshotDraft).toHaveBeenCalledTimes(2)
      expect(saveSnapshotDraft.mock.calls[1][0].localized?.draft).toEqual(first.localized?.draft)
    }
  }
)

it.each(["en", "fr"] as const)(
  "a server SLUG_REQUIRED on a save shows the address message: %s",
  async (locale) => {
    const messages = locale === "fr" ? fr : en
    const saveSnapshotDraft = vi
      .fn<SaveSnapshotEditorDraft>()
      .mockRejectedValue(new ConvexError("SLUG_REQUIRED"))
    const hook = renderHook(
      ({ draft }) =>
        usePageSave({
          page,
          defaultLocale: "en",
          currentLocale: "en",
          initialPageDraftHandoff: null,
          draft,
          hasStaging: false,
          stagingUpdatedAt: undefined,
          saveSnapshotDraft,
          publishPage: vi.fn(async () => ({ updatedAt: 500 })),
          discardDraft: vi.fn(async () => null),
          updatePage: vi.fn(async () => ({ updatedAt: 102 })),
          refreshEditorLock: vi.fn(async () => true),
          setSavedSlugByLocale: vi.fn(),
          confirmPrePublishReadiness: vi.fn(async () => true),
          confirmDiscard: vi.fn(async () => true),
          onSaveConflict: vi.fn(async () => undefined),
          router: { refresh: vi.fn() },
        }),
      {
        initialProps: { draft },
        wrapper: ({ children }: { children: ReactNode }) => (
          <NextIntlClientProvider locale={locale} messages={messages}>
            {children}
          </NextIntlClientProvider>
        ),
      }
    )
    hook.rerender({ draft: { ...draft, title: "Changed title" } })
    await act(async () => {
      expect(await hook.result.current.save()).toBe(false)
    })
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(messages.editor.pageSave.slugRequired)
    expect(hook.result.current.hasUnsaved).toBe(true)
  }
)

it.each(["en", "fr"] as const)(
  "archiving the home page is refused with the plain home sentence: %s",
  async (locale) => {
    const messages = locale === "fr" ? fr : en
    const updatePage = vi
      .fn()
      .mockRejectedValue(new ConvexError("PAGE_HOME_LIFECYCLE_REFUSED"))
    const hook = renderHook(
      () =>
        usePageSave({
          page,
          defaultLocale: "en",
          currentLocale: "en",
          initialPageDraftHandoff: null,
          draft,
          hasStaging: false,
          stagingUpdatedAt: undefined,
          saveSnapshotDraft: vi.fn<SaveSnapshotEditorDraft>(),
          publishPage: vi.fn(async () => ({ updatedAt: 500 })),
          discardDraft: vi.fn(async () => null),
          updatePage,
          refreshEditorLock: vi.fn(async () => true),
          setSavedSlugByLocale: vi.fn(),
          confirmPrePublishReadiness: vi.fn(async () => true),
          confirmDiscard: vi.fn(async () => true),
          onSaveConflict: vi.fn(async () => undefined),
          router: { refresh: vi.fn() },
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <NextIntlClientProvider locale={locale} messages={messages}>
            {children}
          </NextIntlClientProvider>
        ),
      }
    )
    await act(async () => {
      await hook.result.current.archive()
    })
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(
      locale === "fr"
        ? "La page d’accueil reste publiée. Elle ne peut pas être dépubliée, archivée ni déplacée vers la corbeille."
        : "The home page stays published. It can’t be unpublished, archived or moved to trash."
    )
    expect(toast.success).not.toHaveBeenCalled()
  }
)

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
