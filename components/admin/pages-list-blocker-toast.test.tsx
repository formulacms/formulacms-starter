import { bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { act, fireEvent, screen, waitFor, cleanup, within } from "@testing-library/react"
import { afterAll, afterEach, expect, test, vi } from "vitest"
import { Toaster } from "sonner"
import { toast } from "@/lib/toast"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import type { Id } from "@/convex/_generated/dataModel"
import { render } from "@/test-utils/admin-i18n"
import { usePageRowActions } from "./pages-list-row-actions"
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  publish: vi.fn(),
  delay: undefined as Promise<void> | undefined,
  distinguishFrench: false,
  ready: false,
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, refresh: vi.fn() }) }))
vi.mock("convex/react", () => ({
  useQuery: () => ({ defaultLocale: "en" }),
  useMutation: () => mocks.publish,
  useConvex: () => ({ query: async (ref: never, { locale }: { locale: string }) => {
    if (getFunctionName(ref) !== "cms/pages:getPrePublishChecklist") return null
    if (mocks.ready) return { canPublish: true, warnings: [], blockers: [] }
    if (locale === "en") await mocks.delay
    if (locale === "fr" && mocks.distinguishFrench) {
      return { canPublish: false, warnings: [], blockers: [{
        code: "missing_heading", severity: "blocker", message: "raw", locales: ["fr"],
      }] }
    }
    return { canPublish: false, warnings: [], blockers: [{
      code: "missing_required_block_field", severity: "blocker", message: "raw", locales: [locale],
      params: { blockId: "hero-1", blockType: bannerType, fieldName: "image", variant: "image" },
      field: `content.${locale}.blocks.screen-banner.primary.image`,
    }] }
  } }),
}))
vi.mock("@/components/providers/confirm-provider", () => ({ useConfirm: () => vi.fn() }))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({ revalidatePagePaths: vi.fn() }))
function Harness({ locale = "en" }: { locale?: "en" | "fr" }) {
  const actions = usePageRowActions()
  function publish(pageId: string, locale: string, title: string) {
    void actions.publish({ pageId: pageId as Id<"pages">, locale, title, expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1, expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0 })
  }
  return <>
    <button onClick={() => publish("page-1", locale, "About")}>Publish row</button>
    <button onClick={() => publish("page-1", "fr", "À propos")}>Publish FR</button>
    <button onClick={() => publish("page-2", "en", "Contact")}>Publish other page</button>
    <Toaster theme="light" closeButton expand />
  </>
}
// Sonner removes a closed toast on a 200 ms timer. Let the last one end while this
// file still has a window; after the teardown it throws "window is not defined".
afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 250)))
afterEach(() => { toast.dismiss(); cleanup(); vi.clearAllMocks(); mocks.delay = undefined; mocks.distinguishFrench = false; mocks.ready = false })
test.each([
  ["en", 'Can’t publish "About": Banner › Image: add an image.', "Go to field"],
  ["fr", 'Impossible de publier « About » : Bandeau › Image : ajoutez une image.', "Aller au champ"],
] as const)("repeated row Publish replaces one toast with the full reason (%s)", async (locale, reason, action) => {
  const view = render(<Harness locale={locale} />, { locale })
  fireEvent.click(screen.getByRole("button", { name: "Publish row" }))
  await waitFor(() => expect(view.container.querySelectorAll("[data-sonner-toast]")).toHaveLength(1))
  expect(screen.getByText(reason)).toBeInTheDocument()
  expect(toast.getToasts()[0].id).toBe("publish-blockers:page-1")
  expect(view.container).not.toHaveTextContent("publish-blockers")
  fireEvent.click(screen.getByRole("button", { name: "Publish row" }))
  await waitFor(() => expect(view.container.querySelectorAll("[data-sonner-toast]")).toHaveLength(1))
  // Exercise the actual Sonner host's exit, not a mocked toast API.
  fireEvent.click(screen.getByRole("button", { name: "Close toast" }))
  fireEvent.click(screen.getByRole("button", { name: "Publish row" }))
  await waitFor(() => {
    const hosts = view.container.querySelectorAll("[data-sonner-toast]")
    expect(hosts).toHaveLength(1)
    expect(hosts[0]).toHaveAttribute("data-removed", "false")
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
  expect(view.container.querySelectorAll("[data-sonner-toast]")).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: action }))
  expect(mocks.push).toHaveBeenCalledWith(`/admin/pages/page-1?locale=${locale}&fix=first-blocker`)
  expect(mocks.publish).not.toHaveBeenCalled()
})


test.each(["replacement", "dismissed", "reverse completion"] as const)("one blocker toast follows the latest attempted language per page (%s)", async (mode) => {
  mocks.distinguishFrench = true
  render(<Harness />)
  fireEvent.click(screen.getByRole("button", { name: "Publish other page" }))
  const other = await screen.findByText(/Can’t publish "Contact"/)
  let release: (() => void) | undefined
  if (mode === "reverse completion") mocks.delay = new Promise((resolve) => { release = resolve })
  fireEvent.click(screen.getByRole("button", { name: "Publish row" }))
  if (mode !== "reverse completion") {
    const first = await screen.findByText(/Can’t publish "About"/)
    if (mode === "dismissed") {
      fireEvent.click(within(first.closest<HTMLElement>("[data-sonner-toast]")!).getByRole("button", { name: "Close toast" }))
    }
  }
  fireEvent.click(screen.getByRole("button", { name: "Publish FR" }))
  const latest = await screen.findByText('Can’t publish "À propos": Add a heading for FR before publishing.')
  if (release) await act(async () => release?.())
  expect(screen.queryByText(/Can’t publish "About"/)).toBeNull()
  expect(other).toBeVisible()
  expect(document.querySelectorAll('[data-sonner-toast][data-removed="false"]')).toHaveLength(2)
  fireEvent.click(within(latest.closest<HTMLElement>("[data-sonner-toast]")!).getByRole("button", { name: "Go to field" }))
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/admin/pages/page-1?locale=fr&fix=first-blocker")
  expect(mocks.publish).not.toHaveBeenCalled()
})

// An empty address refuses Publish with the shared checklist code (B310): the
// row says what to do in Settings, never the Save wording "before saving".
test.each([
  ["en", "Add a URL identifier in Settings."],
  ["fr", "Ajoutez un identifiant d’URL dans Paramètres."],
] as const)("a Publish refused for an empty address shows the checklist reason (%s)", async (locale, reason) => {
  mocks.ready = true
  mocks.publish.mockRejectedValueOnce(new ConvexError({
    code: "PAGE_PUBLISH_BLOCKED", locale: "en", blockers: [{ code: "missing_address", field: "content.slug" }],
  }))
  render(<Harness locale={locale} />, { locale })
  fireEvent.click(screen.getByRole("button", { name: "Publish row" }))
  expect(await screen.findByText(reason)).toBeInTheDocument()
  expect(mocks.publish).toHaveBeenCalledOnce()
  expect(document.body).not.toHaveTextContent(/before saving|avant d’enregistrer/)
})
