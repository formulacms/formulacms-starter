import { blockProfile } from "@/test-utils/block-profile"
import { StrictMode } from "react"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { Page } from "./page-editor/lib/types"
import { readPageDraftHandoff } from "./page-editor/lib/page-draft-handoff"

const owner = {
  ownerId: "owner-1",
  authId: "owner-auth-1",
  email: "owner@example.com",
  role: "admin" as const,
}

const mocks = vi.hoisted(() => ({
  createPage: vi.fn(),
  defaultMutation: vi.fn(async () => ({ status: "acquired" })),
  error: vi.fn(),
  push: vi.fn(),
  query: vi.fn(async () => []),
  refresh: vi.fn(),
  success: vi.fn(),
  saveEditorDraft: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useConvex: () => ({ query: mocks.query }),
  useMutation: mocks.useMutation,
  usePaginatedQuery: () => ({
    loadMore: vi.fn(),
    results: [],
    status: "Exhausted",
  }),
  useQuery: mocks.useQuery,
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length
      ? { checklist: { canPublish: true, blockers: [], warnings: [] } }
      : {},
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    error: mocks.error,
    loading: vi.fn(),
    success: mocks.success,
  },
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

vi.mock("./command-palette", () => ({
  useRegisterAdminCommands: vi.fn(),
}))

vi.mock("./locale-tabs", () => ({
  LocaleTabs: () => null,
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
}))

vi.mock("./page-editor/components/pre-publish-checklist", () => ({
  PrePublishChecklistContent: () => null,
}))

vi.mock("./page-editor/components/page-readiness", () => ({
  PageReadinessTrigger: () => null,
}))

vi.mock("./page-editor/components/transfer-popover-content", () => ({
  TransferPopoverContent: () => null,
}))

vi.mock("./page-editor/components/seo-panel", () => ({
  SeoPanel: () => null,
}))

vi.mock("./page-editor/components/settings-panel", () => ({
  SettingsPanel: () => null,
}))

vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: ({ blocks }: { blocks: Block[] }) => (
    <output data-testid="page-editor-blocks">{JSON.stringify(blocks)}</output>
  ),
}))

import { NewPageForm } from "./new-page-form"
import { PageEditor } from "./page-editor"

const pageId = "page-1" as Id<"pages">

function importedPage(blocks: Block[]): Page {
  return {
    _id: pageId,
    _creationTime: 1,
    slug: "imported-page",
    pageType: "page",
    status: "draft",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: {
        title: "Imported page",
        blocks,
      },
    },
    createdBy: "owner-1",
  } as Page
}

describe("Markdown import saved draft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    mocks.createPage.mockResolvedValue(pageId)
    mocks.saveEditorDraft.mockResolvedValue({ updatedAt: 101 })
    mocks.useMutation.mockImplementation((reference) => {
      const name = getFunctionName(reference)
      if (name === "cms/pages:create") return mocks.createPage
      if (name === "cms/publication:saveEditorDraft") {
        return mocks.saveEditorDraft
      }
      return mocks.defaultMutation
    })
    mocks.useQuery.mockImplementation((reference) => {
      const name = getFunctionName(reference)
      if (name === "cms/owner:getOwnerSession") return owner
      if (name === "cms/settings:getSiteConfig") {
        return {
          defaultLocale: "en",
          enabledLocales: ["en"],
          timezone: "UTC",
        }
      }
      if (name.endsWith("getArchivedContentTypes")) return []
      if (name.endsWith("getArchivedBlockTypes")) return []
      return undefined
    })
  })

  test("opens and reloads the editor with saved Markdown without a client handoff", blockProfile(["rich-text"]), async () => {
    const newPage = render(<NewPageForm />)

    expect(screen.getByRole("button", { name: "Import .md" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Import .md" }))

    expect(
      screen.getByRole("dialog", { name: "Import Markdown" })
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Or paste Markdown"), {
      target: {
        value: "# Imported page\n\nImported body survives the route change.",
      },
    })
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledOnce())
    expect(mocks.createPage).toHaveBeenCalledOnce()
    expect(mocks.createPage).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Imported page",
        content: {
          en: {
            title: "Imported page",
            blocks: [expect.objectContaining({
              type: "rich-text",
              // The optional section heading keeps its empty default.
              primary: {
                heading: expect.not.stringContaining('"text"'),
                // The # line stays in the text: a page prints no H1 of its own.
                body: expect.stringMatching(/"level":1.*Imported page.*Imported body survives/),
              },
            })],
          },
        },
      })
    )
    expect(mocks.push).toHaveBeenCalledWith(`/admin/pages/${pageId}?locale=en`)

    expect(readPageDraftHandoff(pageId)).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
    // The server read-back is proved in convex/pages.test.ts. Here the editor
    // receives that saved payload, including on a fresh mount with no storage.
    const savedBlocks = mocks.createPage.mock.calls[0][0].content.en.blocks as Block[]

    newPage.unmount()
    const editor = (
      <StrictMode>
        <PageEditor
          page={importedPage(savedBlocks)}
          hasStaging={true}
          stagingUpdatedAt={undefined}
          publication={{
            authority: "snapshot_active",
            lifecycleGeneration: 1,
            sharedDraftGeneration: 1,
            locales: [
              {
                locale: "en",
                draftGeneration: 1,
                publicGeneration: 0,
                releaseGeneration: 0,
              },
            ],
          }}
        />
      </StrictMode>
    )
    const firstMount = render(editor)

    expect(screen.getByTestId("page-editor-blocks")).toHaveTextContent(
      "Imported body survives the route change."
    )
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument()
    expect(mocks.saveEditorDraft).not.toHaveBeenCalled()
    expect(readPageDraftHandoff(pageId)).toBeNull()

    firstMount.unmount()
    window.sessionStorage.clear()
    window.localStorage.clear()
    render(editor)
    expect(screen.getByTestId("page-editor-blocks")).toHaveTextContent(
      "Imported body survives the route change."
    )
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument()
    expect(mocks.saveEditorDraft).not.toHaveBeenCalled()
    expect(window.sessionStorage.length).toBe(0)
  })
})
