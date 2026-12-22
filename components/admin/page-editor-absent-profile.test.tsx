import { buildPMDocForContract } from "@/convex/lib/richtext/build"
const headingDoc = (text: string) => JSON.stringify(buildPMDocForContract(text, { contract: "title" }))
vi.mock("./page-editor/components/heading-input", async () => {
  const { readPageHeading } = await import("@/convex/lib/contentTypes/pageHeading")
  const { buildPMDocForContract } = await import("@/convex/lib/richtext/build")
  // Orchestration seam; heading-batch and header-layout exercise the real island.
  return { HeadingInput: ({ id = "page-title", value, label, disabled, invalid, describedBy, onChange }: Parameters<typeof import("./page-editor/components/heading-input").HeadingInput>[0]) => (
    <input id={id} aria-label={label} aria-invalid={invalid || undefined}
      aria-describedby={describedBy} disabled={disabled}
      value={readPageHeading({ heading: value })}
      onChange={(event) => onChange(JSON.stringify(buildPMDocForContract(event.target.value, { contract: "title" })))} />
  ) }
})
import type { ReactNode } from "react"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"

import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { Page, PrePublishChecklist } from "./page-editor/lib/types"

const owner = {
  ownerId: "owner-1",
  authId: "owner-auth-1",
  email: "owner@example.com",
  role: "admin" as const,
}

const mocks = vi.hoisted(() => ({
  actionNames: [] as string[],
  commandIds: [] as string[],
  confirm: vi.fn(async () => true),
  error: vi.fn(),
  latestChecklist: {
    canPublish: true,
    blockers: [],
    warnings: [
      {
        code: "missing_seo_description",
        severity: "warning",
        message: "Add an SEO description.",
        locales: ["en"],
      },
    ],
  } as PrePublishChecklist,
  convex: {
    query: vi.fn(async (reference: unknown) => {
      if (
        getFunctionName(reference as never) ===
        "cms/pages:getPrePublishChecklist"
      ) {
        return mocks.latestChecklist
      }
      return []
    }),
  },
  mutation: vi.fn(async () => ({ status: "acquired", updatedAt: 101 })),
  languageNotice: null as unknown,
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND")
  }),
  push: vi.fn(),
  queryNames: [] as string[],
  refresh: vi.fn(),
  replace: vi.fn(),
  success: vi.fn(),
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: (reference: unknown) => {
    mocks.actionNames.push(getFunctionName(reference as never))
    return vi.fn()
  },
  useConvex: () => mocks.convex,
  useMutation: () => mocks.mutation,
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    mocks.queryNames.push(name)
    if (name === "cms/owner:getOwnerSession") return owner
    if (name === "cms/settings:getSiteConfig") {
      return {
        defaultLocale: "en",
        enabledLocales: ["en", "fr"],
        timezone: "UTC",
      }
    }
    if (name === "cms/pages:getPrePublishChecklist") {
      return {
        canPublish: true,
        blockers: [],
        warnings: [
          {
            code: "missing_seo_description",
            severity: "warning",
            message: "Add an SEO description.",
            locales: ["en"],
          },
        ],
      }
    }
    if (name === "cms/language:getSourcePublicationNotice") {
      return mocks.languageNotice
    }
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") {
      return { status: "available" }
    }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length
      ? {
          checklist: {
            canPublish: true,
            blockers: [],
            warnings: [
              {
                code: "missing_seo_description",
                severity: "warning",
                message: "Add an SEO description.",
                locales: ["en"],
              },
            ],
          },
        }
      : {},
}))

vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
  }),
}))

vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    error: mocks.error,
    loading: vi.fn(),
    message: vi.fn(),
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
  return createConfirmProviderMock(mocks.confirm)
})

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: (commands: Array<{ id: string }>) => {
    if (commands.length > 0) {
      mocks.commandIds = commands.map((command) => command.id)
    }
  },
}))

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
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

import { PageEditor } from "./page-editor"

const pageId = "page-1" as Id<"pages">

function bodyBlock(id: string, body: string): Block {
  return {
    id,
    type: "rich-text",
    enabled: true,
    // Owner 2026-12-06: isolate the language warning with complete copy.
    primary: { heading: headingDoc(body), body: JSON.stringify(buildPMDocForContract(body, { contract: "full" })) },
  } as Block
}

function localizedPage(): Page {
  return {
    _id: pageId,
    _creationTime: 1,
    slug: "english-title",
    localizedSlugs: { fr: "titre-francais" },
    pageType: "page",
    status: "draft",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: {
        title: "English title", heading: headingDoc("English title"),
        blocks: [bodyBlock("block-en", "English body")],
      },
      fr: {
        title: "Titre Français", heading: headingDoc("Titre Français"),
        blocks: [bodyBlock("block-fr", "Corps Français")],
      },
    },
    createdBy: "owner-1",
  } as Page
}

function publication() {
  return {
    authority: "snapshot_active" as const,
    lifecycleGeneration: 1,
    sharedDraftGeneration: 2,
    locales: ["en", "fr"].map((locale) => ({
      locale,
      state: "draft" as const,
      draftGeneration: 1,
      publicGeneration: 0,
      releaseGeneration: 0,
    })),
  }
}

function renderEditor() {
  return render(
    <PageEditor
      page={localizedPage()}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      publication={publication()}
    />
  )
}

describe("PageEditor all-off admin profile", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.actionNames.length = 0
    mocks.commandIds.length = 0
    mocks.queryNames.length = 0
    mocks.languageNotice = null
    mocks.latestChecklist = {
      canPublish: true,
      blockers: [],
      warnings: [
        {
          code: "missing_seo_description",
          severity: "warning",
          message: "Add an SEO description.",
          locales: ["en"],
        },
      ],
    }
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  test("opens no AI work, offers Review SEO, and keeps the core History", () => {
    renderEditor()

    expect(screen.getByRole("button", { name: "Review SEO" })).toBeEnabled()
    expect(
      screen.queryByRole("button", { name: "Generate SEO suggestion" })
    ).not.toBeInTheDocument()
    // History belongs to core Publication, so the all-off profile keeps it.
    expect(screen.getByTitle("History")).toBeInTheDocument()

    expect(mocks.commandIds).toEqual(
      expect.arrayContaining([
        "page-editor:save",
        "page-editor:insert-block",
        "page-editor:history",
      ])
    )
    expect(mocks.queryNames).not.toContain("cms/ai:isConfigured")
    expect(mocks.queryNames).not.toContain("cms/agents:getContentPresets")
    expect(mocks.actionNames).not.toContain(
      "agents/localizer:translateRichText"
    )
  })

  test("pulls another locale through the page-level Copy host", async () => {
    renderEditor()

    expect(screen.getByTitle("Copy content between languages")).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: /Copy from FR/i }))

    await waitFor(() => {
      expect(screen.getByLabelText("Heading")).toHaveValue("Titre Français")
    })
    expect(screen.getByTestId("page-editor-blocks")).toHaveTextContent(
      "Corps Français"
    )
    expect(mocks.success).toHaveBeenCalledWith(
      "Copied FR content — review and save"
    )
  })

  test("pushes the active locale through the page-level Copy host", async () => {
    renderEditor()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Send EN to another locale",
      })
    )
    fireEvent.click(screen.getByRole("button", { name: /EN.*FR/i }))

    await waitFor(() => {
      expect(screen.getByTitle("Français")).toHaveAttribute(
        "aria-selected",
        "true"
      )
      expect(mocks.success).toHaveBeenCalledWith(
        "Copied EN content — review and save"
      )
    })
    expect(screen.getByLabelText("Heading")).toHaveValue("English title")
    expect(screen.getByTestId("page-editor-blocks")).toHaveTextContent(
      "English body"
    )
  })

  // F09 contract proof row 39 through the real publish path.
  test("warns before a source publication during a language replacement and stops when the owner declines", async () => {
    mocks.languageNotice = {
      sourceLocale: "en",
      targetLocale: "fr",
      sharedChangedSinceSourcePublication: true,
    }
    mocks.confirm.mockResolvedValueOnce(false)
    render(
      <PageEditor
        page={localizedPage()}
        hasStaging
        stagingUpdatedAt={100}
        publication={{
          authority: "snapshot_active",
          lifecycleGeneration: 1,
          sharedDraftGeneration: 2,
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
    )

    fireEvent.click(screen.getByRole("button", { name: "Publish" }))

    await waitFor(() => {
      expect(mocks.confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Publish while your site changes language?",
          confirmText: "Publish anyway",
        })
      )
    })
    // Declining stops before the checklist warning and before publication.
    expect(mocks.confirm).toHaveBeenCalledTimes(1)
    expect(mocks.mutation).not.toHaveBeenCalledWith(
      expect.objectContaining({ expectedReleaseGeneration: 0 })
    )
  })

  test("uses a fresh checklist and blocks a missing public locale", async () => {
    mocks.latestChecklist = {
      canPublish: false,
      blockers: [
        {
          code: "archived_relation_target",
          severity: "blocker",
          message: '"Dr. Ada" isn\'t published in FR.',
          field: "people[0]",
          locales: ["fr"],
        },
      ],
      warnings: [],
    }
    render(
      <PageEditor
        page={localizedPage()}
        hasStaging
        stagingUpdatedAt={100}
        publication={publication()}
      />
    )

    fireEvent.click(screen.getByRole("button", { name: "Publish" }))

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        "Resolve 1 blocker before publishing"
      )
    })
    expect(mocks.convex.query).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ locale: "en" })
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
