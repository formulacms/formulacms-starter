import { act, renderHook } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { NextIntlClientProvider } from "next-intl"
import { ConvexError } from "convex/values"
import type { PropsWithChildren } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { duplicateActionKey, usePageRowActions, type PublishTarget } from "./pages-list-row-actions"
const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useQuery: () => ({ defaultLocale: "en" }),
  useMutation: () => mocks.publish,
  useConvex: () => ({ query: async () => null }),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mocks.refresh }),
}))
vi.mock("sonner", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("@/components/admin/page-editor/lib/pre-publish-readiness", () => ({
  confirmCurrentPrePublishReadiness: async () => true,
  usePrePublishReadinessCopy: () => ({
    copy: {},
    languageChange: vi.fn(),
    itemMessage: vi.fn(),
  }),
}))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: async () => undefined,
}))
const target: PublishTarget = {
  pageId: "edited" as Id<"pages">,
  pageType: "page",
  locale: "en",
  expectedDraftGeneration: 1,
  expectedSharedDraftGeneration: 1,
  expectedPublicGeneration: 0,
  expectedLifecycleGeneration: 1,
  expectedReleaseGeneration: 0,
}
function wrapper({ children }: PropsWithChildren) {
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      {children}
    </NextIntlClientProvider>
  )
}
beforeEach(() => vi.clearAllMocks())
test("list Publish shows the specific approved route refusal and no success", async () => {
  mocks.publish.mockRejectedValue(
    new ConvexError({
      code: "PUBLISHED_LOCALE_ROUTE_TAKEN",
      source: "publish",
      kind: "taken",
      path: "/news",
      locale: "en",
      holder: { pageId: "holder", pageType: "page", title: "News" },
    })
  )
  const { result } = renderHook(() => usePageRowActions(), { wrapper })
  await act(() => result.current.publish(target))
  expect(mocks.error).toHaveBeenCalledWith(
    "This page can’t be published: /news is already used by “News”. Change the URL identifier, then try again."
  )
  expect(mocks.success).not.toHaveBeenCalled()
})
test("list never exposes the editor-only parent refusal text", async () => {
  mocks.publish.mockRejectedValue(
    new ConvexError({
      code: "PUBLISHED_CHILD_ROUTE_TAKEN",
      source: "publish",
      locale: "en",
      path: "/shop",
      check: {
        kind: "taken",
        path: "/shop/cards",
        locale: "en",
        holder: { pageId: "holder", pageType: "page", title: "Cards" },
      },
    })
  )
  const { result } = renderHook(() => usePageRowActions(), { wrapper })
  await act(() => result.current.publish(target))
  expect(mocks.error).toHaveBeenCalledWith(en.pages.list.toast.publishFailed)
})
test.each([
  ["en", en, "Not shown on the site: translation is off for Pages."],
  [
    "fr",
    fr,
    "Non affiché sur le site : la traduction est désactivée pour les pages.",
  ],
] as const)(
  "list Publish names the content type the translation switch hides (%s)",
  async (locale, messages, expected) => {
    mocks.publish.mockRejectedValue(
      new ConvexError("CONTENT_TYPE_TRANSLATION_OFF")
    )
    const { result } = renderHook(() => usePageRowActions(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      ),
    })
    await act(() =>
      result.current.publish({ ...target, pageType: "page", locale: "fr" })
    )
    expect(mocks.error).toHaveBeenCalledWith(expected)
  }
)

test("list Publish during a restore of the site says that the page was not published", async () => {
  mocks.publish.mockRejectedValue(new ConvexError({ code: "SITE_PAUSED" }))
  const { result } = renderHook(() => usePageRowActions(), { wrapper })
  await act(() => result.current.publish(target))
  expect(mocks.error).toHaveBeenCalledWith(en.caughtErrors.sitePausedPublish)
})

test("Duplicate locks the whole page synchronously across languages and unlocks after refusal", async () => {
  const page = {
    _id: "source" as Id<"pages">,
    locales: [{ locale: "en", state: "draft" }, { locale: "fr", state: "draft" }],
  } as Parameters<ReturnType<typeof usePageRowActions>["duplicate"]>[0]
  let refuse!: (error: unknown) => void
  mocks.publish.mockImplementation(() => new Promise((_, reject) => { refuse = reject }))
  const { result } = renderHook(() => usePageRowActions(), { wrapper })
  let first!: Promise<void>
  act(() => {
    first = result.current.duplicate(page, "en", "en")
    void result.current.duplicate(page, "fr", "en")
  })
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith({ pageId: "source", locale: "en" })
  expect(result.current.pending.has(duplicateActionKey("source"))).toBe(true)
  await act(async () => {
    refuse(new ConvexError("PAGE_COPY_LIMIT"))
    await first
  })
  expect(result.current.pending.has(duplicateActionKey("source"))).toBe(false)
  expect(mocks.error).toHaveBeenCalledWith(en.caughtErrors.pageCopyLimit)
  mocks.publish.mockRejectedValue(new ConvexError("NEW_COPY_REFUSAL"))
  await act(() => result.current.duplicate(page, "fr", "en"))
  expect(mocks.publish).toHaveBeenCalledTimes(2)
  expect(mocks.error).toHaveBeenLastCalledWith(`${en.pages.list.toast.duplicateFailed} (NEW_COPY_REFUSAL)`)
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
