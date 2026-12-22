import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { act, cleanup, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Page } from "./page-editor/lib/types"

// F1 (owner run, 2026-11-26): typing one letter in the form Heading and undoing
// it must leave the editor clean. The stored Heading has a heading root; the
// shared title editor emits a paragraph root, so bytes differ after undo.
const headingDoc = (text: string) =>
  JSON.stringify(buildPMDocForContract(text, { contract: "title" }))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => ({ query: vi.fn(async () => []) }),
  useMutation: () =>
    vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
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
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./page-editor/components/settings-panel", () => ({ SettingsPanel: () => null }))
// The burst test drives the preview commit callback the Blocks panel receives.
const panel = vi.hoisted(() => ({ commit: null as null | ((commit: unknown) => boolean | void) }))
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: (props: { onPreviewInlineEditCommit(commit: unknown): boolean | void }) => {
    panel.commit = props.onPreviewInlineEditCommit
    return null
  },
}))
vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

import { PageEditor } from "./page-editor"
import * as pageSaveHook from "./page-editor/hooks/use-page-save"
import { capturePageField } from "./page-editor/lib/page-inline-draft"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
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

test.each(["en", "fr"] as const)(
  "%s typing one letter in the Heading and undoing it leaves no unsaved state",
  async (locale) => {
    const title = locale === "en" ? "About us" : "À propos"
    const view = render(
      <PageEditor
        page={{
          _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about",
          localizedSlugs: {}, pageType: "page", status: "draft",
          createdAt: 100, updatedAt: 100,
          content: { [locale]: { title, heading: headingDoc(title), blocks: [] } },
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
    const copy = (locale === "fr" ? fr : en).editor.page
    const header = view.container.querySelector("header")!
    const host = (await within(header).findByRole("textbox", { name: copy.pageTitle })) as HTMLElement & { editor: Editor }
    const save = header.querySelector<HTMLButtonElement>("[data-preview-save-control]")!
    const banner = () => within(view.container).queryByText(copy.unsavedChanges)
    expect(save).toBeDisabled()

    act(() => host.editor.commands.setTextSelection(3))
    act(() => host.editor.view.dispatch(host.editor.state.tr.insertText("X")))
    await waitFor(() => expect(save).toBeEnabled())
    expect(banner()).not.toBeNull()
    // The dirty draft has its browser recovery copy before the undo.
    await waitFor(() => expect(window.sessionStorage.length).toBe(1))

    // TipTap's own history, as Cmd+Z runs it.
    act(() => {
      host.editor.commands.undo()
    })
    expect(host.editor.getText()).toBe(title)
    await waitFor(() => expect(save).toBeDisabled())
    expect(banner()).toBeNull()

    // Leaving flushes the browser recovery copy; an unchanged draft keeps none.
    act(() => {
      window.dispatchEvent(new Event("pagehide"))
    })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(window.sessionStorage.length).toBe(0)
  }
)

test("a real Heading change still counts; only the encoding is ignored", async () => {
  const { sameDraftSnapshot } = await import("./page-editor/lib/recovery")
  const snapshot = (heading: string) =>
    JSON.stringify({ title: "About", pageType: "page", blocks: [], localizedFieldValues: { heading } })
  const paragraph = (text: string, marks?: unknown[]) =>
    JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", ...(marks ? { marks } : {}), text }] }] })
  expect(sameDraftSnapshot(snapshot(headingDoc("About")), snapshot(paragraph("About")))).toBe(true)
  expect(sameDraftSnapshot(snapshot(headingDoc("About")), snapshot(paragraph("AboXut")))).toBe(false)
  expect(sameDraftSnapshot(snapshot(paragraph("About")), snapshot(paragraph("About", [{ type: "bold" }])))).toBe(false)
})

test("only the Heading's root encoding is ignored; links, mark attributes and edge paragraphs count", async () => {
  const { sameDraftSnapshot } = await import("./page-editor/lib/recovery")
  const snapshot = (heading: string, body?: string) =>
    JSON.stringify({
      title: "About", pageType: "page", localizedFieldValues: { heading },
      blocks: body === undefined ? [] : [{ id: "b1", type: "rich-text", enabled: true, primary: { body } }],
    })
  const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) })
  const docOf = (...content: unknown[]) => JSON.stringify({ type: "doc", content })
  const linked = (href: string, target = "_blank") =>
    docOf({ type: "paragraph", content: [text("Visit "), text("us", [{ type: "link", attrs: { href, target } }])] })
  const heading = headingDoc("About")
  // Same words and marks, paragraph root vs heading root: no change.
  expect(sameDraftSnapshot(snapshot(heading), snapshot(docOf({ type: "paragraph", content: [text("About")] })))).toBe(true)
  // An added empty paragraph at either edge of the Heading is a change.
  expect(sameDraftSnapshot(snapshot(heading), snapshot(docOf({ type: "paragraph", content: [text("About")] }, { type: "paragraph" })))).toBe(false)
  expect(sameDraftSnapshot(snapshot(heading), snapshot(docOf({ type: "paragraph" }, { type: "paragraph", content: [text("About")] })))).toBe(false)
  // A changed link address or mark attribute in a block body is a change.
  const body = linked("https://example.com/a")
  expect(sameDraftSnapshot(snapshot(heading, body), snapshot(heading, linked("https://example.com/a")))).toBe(true)
  expect(sameDraftSnapshot(snapshot(heading, body), snapshot(heading, linked("https://example.com/b")))).toBe(false)
  expect(sameDraftSnapshot(snapshot(heading, body), snapshot(heading, linked("https://example.com/a", "_self")))).toBe(false)
  // An empty edge paragraph in a block body is a change too.
  expect(sameDraftSnapshot(snapshot(heading, body), snapshot(heading, docOf(...JSON.parse(body).content, { type: "paragraph" })))).toBe(false)
  // The paragraph-vs-heading allowance is only the Heading's: a body keeps its node types.
  expect(sameDraftSnapshot(
    snapshot(heading, docOf({ type: "heading", attrs: { level: 2 }, content: [text("Visit")] })),
    snapshot(heading, docOf({ type: "paragraph", content: [text("Visit")] }))
  )).toBe(false)
})

// R7 (owner run, 2026-11-26): fast preview typing logged React's "Maximum update
// depth exceeded". Each accepted preview keystroke must render the editor once;
// the unchanged dirty flag must not schedule a second render per key.
test.each(["en", "fr"] as const)(
  "%s a fast preview burst renders the editor once per keystroke",
  blockProfile(["hero"]),
  async (locale) => {
    const hero = { ...createSampleBlock("hero"), id: "hero-1" }
    const title = locale === "en" ? "About us" : "À propos"
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const renders = vi.spyOn(pageSaveHook, "usePageSave")
    try {
      render(
        <PageEditor
          page={{
            _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about",
            localizedSlugs: {}, pageType: "page", status: "draft",
            createdAt: 100, updatedAt: 100,
            content: { [locale]: { title, heading: headingDoc(title), blocks: [hero] } },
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
      await waitFor(() => expect(panel.commit).not.toBeNull())
      const base = capturePageField([hero], locale, "hero-1", "primary.description", 0)!
      const body = (text: string) =>
        JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })
      let applied = base.value
      const type = (text: string) => {
        const value = body(text)
        const commit = { ...base, value, fieldBinding: { ...base.fieldBinding!, lastApplied: applied } }
        let accepted: boolean | void = false
        // One keystroke is one event; no awaits between keys (about 10 ms each).
        act(() => {
          accepted = panel.commit!(commit)
        })
        expect(accepted).toBe(true)
        applied = value
      }
      type("W")
      renders.mockClear()
      const keys = "e build fast sites"
      for (let index = 1; index <= keys.length; index++) type(`W${keys.slice(0, index)}`)
      expect(renders.mock.calls.length / keys.length).toBe(1)
      expect(errors.mock.calls.flat().join(" ")).not.toMatch(/Maximum update depth/)
    } finally {
      renders.mockRestore()
      errors.mockRestore()
    }
  }
)
