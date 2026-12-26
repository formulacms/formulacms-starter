import type { ReactNode } from "react"
import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { ConvexError } from "convex/values"
import { blockProfile } from "@/test-utils/block-profile"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { buildPrePublishChecklistWithReferences } from "@/convex/lib/publishing/checklist"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import type { QueryCtx } from "@/convex/_generated/server"
import type { Page, PrePublishChecklist } from "./page-editor/lib/types"
import type {
  AdminAiTranslationHostResult,
  AdminAiTranslationRouteData,
} from "./contributions/ai-translation"

// fix12 (owner, 2026-11-29): the tab of a language the page does not have yet
// says that this version does not exist and how to get it, with language
// names; it never says the whole page cannot publish.
const mocks = vi.hoisted(() => ({
  convex: { query: vi.fn<(ref: unknown) => Promise<unknown>>(async () => []) },
  translateReady: false,
  moduleState: undefined as unknown,
  checklist: { canPublish: true, blockers: [], warnings: [] } as PrePublishChecklist,
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => mocks.convex,
  useMutation: () =>
    vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/settings:getSiteConfig")
      return { defaultLocale: "en", enabledLocales: ["en", "fr"], homePageId: null, timezone: "UTC" }
    if (name === "cms/pages:getPrePublishChecklist") return mocks.checklist
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    "effective" in queries
      ? { effective: mocks.moduleState }
      : Object.keys(queries).length ? { checklist: mocks.checklist } : {},
}))

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))

vi.mock("sonner", () => ({
  toast: { dismiss: vi.fn(), error: vi.fn(), loading: vi.fn(), message: vi.fn(), success: vi.fn() },
}))

vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))

vi.mock("@/components/providers/confirm-provider", async () => {
  const { createConfirmProviderMock } = await import(
    "@/components/admin/page-editor/test-helpers/confirm-provider"
  )
  return createConfirmProviderMock()
})

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: () => {},
}))

vi.mock("./content-type-fields-panel", () => ({ ContentTypeFieldsPanel: () => null }))
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./page-editor/components/settings-panel", () => ({ SettingsPanel: () => null }))
vi.mock("./page-editor/components/blocks-panel", () => ({ BlocksPanel: () => null }))
vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

// The Translation participant's own tests prove `translateReady`; here it is
// the host input the editor reads.
vi.mock("./contributions/ai-translation", () => ({
  ADMIN_AI_TRANSLATION_BROWSER_BINDING: ({
    children,
  }: {
    children: (result: AdminAiTranslationHostResult) => ReactNode
  }) =>
    children({
      fieldTranslate: undefined,
      busy: false,
      command: null,
      control: null,
      panel: null,
      setTranslateOpen: () => {},
      runPushedTranslate: () => {},
      translateReady: mocks.translateReady,
    }),
}))

import { AdminModuleStateProvider } from "./admin-module-state-provider"
import { PageEditor } from "./page-editor"

afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.translateReady = false
  mocks.moduleState = undefined
  mocks.checklist = { canPublish: true, blockers: [], warnings: [] }
  window.localStorage.clear()
  window.sessionStorage.clear()
})

/** A page written only in French, opened on the given tab. */
function mount(options: {
  admin: "en" | "fr"
  tab: "en" | "fr"
  pageType?: "page"
  content?: Page["content"]
}) {
  const page = {
    _id: "page-1" as Id<"pages">,
    _creationTime: 1,
    slug: "a-propos",
    localizedSlugs: {},
    pageType: options.pageType ?? "page",
    status: "draft",
    createdAt: 100,
    updatedAt: 100,
    content: options.content ?? { fr: { title: "À propos", blocks: [] } },
    createdBy: "owner-1",
  } as Page
  const view = render(
    <AdminModuleStateProvider><PageEditor
      page={page}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      requestedLocale={options.tab}
      aiTranslationRouteData={{} as AdminAiTranslationRouteData}
      publication={{
        authority: "snapshot_active",
        lifecycleGeneration: 3,
        sharedDraftGeneration: 4,
        locales: [
          { locale: "en", state: "not_translated", draftGeneration: 0, publicGeneration: 0, releaseGeneration: 0 },
          { locale: "fr", state: "draft", draftGeneration: 2, publicGeneration: 0, releaseGeneration: 0 },
        ],
      }}
    /></AdminModuleStateProvider>,
    { locale: options.admin }
  )
  return { view, header: within(view.container.querySelector("header")!) }
}

const EN_WRITE = "This page has no English version yet. Write it here."
const EN_TRANSLATE =
  "This page has no English version yet. Write it here, or translate it from French."
const FR_WRITE = "Cette page n’a pas encore de version en anglais. Rédigez-la ici."
const FR_TRANSLATE =
  "Cette page n’a pas encore de version en anglais. Rédigez-la ici ou traduisez-la depuis la version en français."

test.each(["page"] as const)(
  "English admin, %s: the English tab of a French-only page names the missing language",
  async (pageType) => {
    const { header } = mount({ admin: "en", tab: "en", pageType })
    const publish = header.getByRole("button", { name: /^Publish/ })
    expect(publish).toBeDisabled()
    // The header line says what is missing, never that the page cannot publish.
    expect(header.getByText(EN_WRITE)).toBeInTheDocument()
    expect(publish).toHaveAccessibleDescription(EN_WRITE)
    expect(header.queryByText(/Can’t publish/)).not.toBeInTheDocument()
    expect(header.queryByText(/Add EN content/)).not.toBeInTheDocument()
    expect(header.queryByRole("button", { name: "Go to field" })).not.toBeInTheDocument()

    fireEvent.click(header.getByRole("button", { name: "Page readiness: 1 blocker" }))
    const report = screen.getByRole("dialog")
    expect(within(report).getByText(EN_WRITE)).toBeInTheDocument()
    expect(within(report).queryByText(/Review EN content/)).not.toBeInTheDocument()
    const open = within(report).getByRole("link", { name: "Open French" })
    expect(open).toHaveAttribute("href", "/admin/pages/page-1?locale=fr")

    // The link opens the French tab in place; that tab has content and no
    // untranslated blocker.
    fireEvent.click(open)
    expect(header.getByText("Language:").nextElementSibling).toHaveTextContent("French")
    expect(screen.queryByText(EN_WRITE)).not.toBeInTheDocument()
    // The French checklist subscribes on the next tick.
    expect(await header.findByRole("button", { name: "Page readiness: Ready" })).toBeInTheDocument()
  }
)

test("English admin: with Translation ready the text also offers translating", () => {
  mocks.translateReady = true
  const { header } = mount({ admin: "en", tab: "en" })
  expect(header.getByText(EN_TRANSLATE)).toBeInTheDocument()
  expect(header.getByRole("button", { name: /^Publish/ })).toHaveAccessibleDescription(EN_TRANSLATE)
})

test.each([
  [false, FR_WRITE],
  [true, FR_TRANSLATE],
] as const)("French admin (Translation ready: %s): French text and language names", (ready, text) => {
  mocks.translateReady = ready
  const { header } = mount({ admin: "fr", tab: "en" })
  expect(header.getByText(text)).toBeInTheDocument()
  expect(header.queryByText(/Publication impossible/)).not.toBeInTheDocument()
  fireEvent.click(header.getByRole("button", { name: "Préparation de la page: 1 blocage" }))
  const report = screen.getByRole("dialog")
  expect(within(report).getByText(text)).toBeInTheDocument()
  expect(within(report).getByRole("link", { name: "Ouvrir la version en français" })).toHaveAttribute(
    "href",
    "/admin/pages/page-1?locale=fr"
  )
})

test("the French tab of the same page has no untranslated blocker", async () => {
  const { header } = mount({ admin: "en", tab: "fr" })
  expect(await header.findByRole("button", { name: "Page readiness: Ready" })).toBeInTheDocument()
  expect(screen.queryByText(/This page has no/)).not.toBeInTheDocument()
  expect(screen.queryByText(/Add FR content|Add EN content/)).not.toBeInTheDocument()
})

// M01b P7: damaged module state never stops publishing, so the server counts
// every heading; the editor must show the same H1 warning.
test("damaged module state: the editor and the server give the same H1 warning", blockProfile(["rich-text", "contact-form"]), async () => {
  const heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Title" }] }] })
  const blocks = (["rich-text", "contact-form"] as const).map((type) => {
    const block = createSampleBlock(type)
    return { ...block, primary: { ...block.primary, heading } }
  })
  const content = { fr: { title: "À propos", blocks } } as Page["content"]
  const damaged = { key: "owner", configurationVersion: -1, enabledModules: [] }
  const ctx = { db: {
    get: async () => null,
    normalizeId: (_table: string, id: string) => id,
    query: (table: string) => ({ withIndex: () => ({ take: async () => (table === "cmsModuleState" ? [damaged] : []) }) }),
  } } as unknown as QueryCtx
  const server = await buildPrePublishChecklistWithReferences(
    ctx,
    { _id: "page-1", pageType: "page", status: "draft", slug: "a-propos", content } as unknown as Doc<"pages">,
    { defaultLocale: "fr", enabledLocales: ["fr"] }
  )
  const h1 = server.warnings.filter(({ code }) => code.startsWith("h1_"))
  expect(h1).toEqual([expect.objectContaining({ code: "h1_multiple", params: { count: 2 }, locales: ["fr"] })])

  mocks.checklist = { canPublish: true, blockers: [], warnings: h1 }
  mocks.moduleState = new ConvexError("CMS_MODULE_STATE_INVALID")
  const { header } = mount({ admin: "en", tab: "fr", content })
  fireEvent.click(await header.findByRole("button", { name: "Page readiness: 1 warning" }))
  expect(within(screen.getByRole("dialog")).getByText(/has 2 H1 headings/)).toBeInTheDocument()
})
