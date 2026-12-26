import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Page } from "./page-editor/lib/types"

// R14 (unit 93 run, 2026-11-26): Cmd+A then fast typing in a block Description
// form editor logged "Maximum update depth exceeded". Each key must render the
// page editor at most once. The Page name field gets the same guard.

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => ({ query: vi.fn(async () => []) }),
  useMutation: () =>
    vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/blocks:getArchivedBlockTypes") return []
    if (name === "cms/owner:getOwnerSession")
      return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/settings:getSiteConfig")
      return { defaultLocale: "en", enabledLocales: ["en", "fr"], timezone: "UTC" }
    if (name === "cms/pages:getPrePublishChecklist")
      return { canPublish: true, blockers: [], warnings: [] }
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length
      ? { checklist: { canPublish: true, blockers: [], warnings: [] } }
      : {},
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
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => true),
  usePrompt: () => vi.fn(async () => null),
}))
vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: () => {},
}))
vi.mock("./content-type-fields-panel", () => ({ ContentTypeFieldsPanel: () => null }))
vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

import { PageEditor } from "./page-editor"
import * as pageSaveHook from "./page-editor/hooks/use-page-save"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { blockProfile } from "@/test-utils/block-profile"

beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})
afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

const KEYS =
  "We build fast, accessible sites for small teams who want to own their content. " +
  "Nous créons des sites rapides et accessibles pour les petites équipes qui veulent posséder."

function renderEditor(locale: "en" | "fr") {
  const hero = { ...createSampleBlock("hero"), id: "hero-1" }
  const title = locale === "en" ? "About us" : "À propos"
  return render(
    <PageEditor
      page={{
        _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about",
        localizedSlugs: {}, pageType: "page", status: "draft",
        createdAt: 100, updatedAt: 100,
        content: { [locale]: { title, blocks: [hero] } },
        createdBy: "owner-1",
      } as Page}
      requestedLocale={locale}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      publication={{
        authority: "snapshot_active", lifecycleGeneration: 3, sharedDraftGeneration: 4,
        locales: [{ locale, state: "draft", draftGeneration: 2, publicGeneration: 1, releaseGeneration: 1 }],
      }}
    />,
    { locale }
  )
}

// Select all, then one transaction per key with no awaits between keys.
function burst(host: HTMLElement & { editor: Editor }) {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  const renders = vi.spyOn(pageSaveHook, "usePageSave")
  try {
    act(() => {
      host.editor.commands.selectAll()
    })
    act(() => host.editor.view.dispatch(host.editor.state.tr.insertText(KEYS[0]!)))
    renders.mockClear()
    for (const key of KEYS.slice(1)) {
      act(() => host.editor.view.dispatch(host.editor.state.tr.insertText(key)))
    }
    expect(host.editor.getText()).toBe(KEYS)
    expect(renders.mock.calls.length / (KEYS.length - 1)).toBe(1)
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/Maximum update depth/)
  } finally {
    renders.mockRestore()
    errors.mockRestore()
  }
}

test.each(["en", "fr"] as const)(
  "%s fast typing in a block Description form field renders once per key",
  blockProfile(["hero"]),
  async (locale) => {
    const view = renderEditor(locale)
    const blockName = readBlockDefinition("hero")!.labels![locale].label
    const open = await waitFor(() => {
      const button = [...view.container.querySelectorAll("button")].find((b) => b.textContent?.startsWith(blockName))
      expect(button).toBeDefined()
      return button!
    })
    act(() => open.click())
    const boxes = await waitFor(() => {
      const found = view.container.querySelectorAll('[role="textbox"]')
      expect(found.length).toBeGreaterThan(1)
      return found
    })
    const host = [...boxes].find((b) => b.closest("header") === null) as HTMLElement & { editor: Editor }
    expect(host.editor).toBeDefined()
    burst(host)
  }
)

test.each(["en", "fr"] as const)(
  "%s fast typing in the Page name field renders once per key",
  blockProfile(["hero"]),
  async (locale) => {
    const view = renderEditor(locale)
    const copy = (locale === "fr" ? fr : en).editor.page
    const input = within(view.container.querySelector("header")!).getByRole("textbox", { name: copy.pageName })
    const renders = vi.spyOn(pageSaveHook, "usePageSave")
    try {
      fireEvent.change(input, { target: { value: KEYS.slice(0, 1) } })
      renders.mockClear()
      for (let length = 2; length <= KEYS.length; length++)
        fireEvent.change(input, { target: { value: KEYS.slice(0, length) } })
      expect(input).toHaveValue(KEYS)
      expect(renders.mock.calls.length / (KEYS.length - 1)).toBe(1)
    } finally {
      renders.mockRestore()
    }
  }
)
