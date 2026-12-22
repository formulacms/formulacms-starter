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
import { Component, type ReactNode } from "react"
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { Page } from "./page-editor/lib/types"
const NO_MOVES = { pages: [], total: 0 }
const READY_CHECKLIST = { canPublish: true, blockers: [], warnings: [] }

// B162: a failed query in the page editor shows a local error where its
// output appears; the editor and the owner's typed text stay on screen.
const mocks = vi.hoisted(() => ({
  convex: {
    query: vi.fn(async (reference: unknown) =>
      getFunctionName(reference as never) === "cms/pages:getPrePublishChecklist"
        ? READY_CHECKLIST
        : getFunctionName(reference as never) === "cms/publication:previewPublishedDescendantMoves"
          ? NO_MOVES : []
    ),
  },
  mutationCalls: [] as Array<{ name: string; args: unknown[] }>,
  /** Query names that throw, as a failed or timed-out Convex query does. */
  failing: new Set<string>(),
  locales: ["en"] as string[],
  catalog: undefined as unknown,
  toastError: vi.fn(),
  stable: new Map<string, { json: string; data: unknown }>(),
  addressRequests: [] as Array<{ locale: string; slug: string }>,
  moveFailureRequests: [] as Array<{ pageId: string; locale: string }>,
}))

// Only `convex/react` is mocked, inline, so this file runs unchanged on the
// base commit: there `useQuery` throws into the boundary, here the object form
// returns the error.
vi.mock("convex/react", () => {
  const answer = (reference: unknown, args?: unknown): unknown => {
    const name = getFunctionName(reference as never)
    if (args === "skip") return undefined
    if (mocks.failing.has(name)) throw new Error("Query timed out")
    if (name === "cms/publication:getChildMoveFailure") {
      mocks.moveFailureRequests.push(args as { pageId: string; locale: string })
      return null
    }
    if (name === "cms/publication:addressAvailability") {
      const { locale, slug } = args as { locale: string; slug: string }
      mocks.addressRequests.push({ locale, slug })
      // The typed address is taken: on base the client refuses at once.
      const taken = slug === "taken-address"
      const allocated = locale === "fr" && slug === "contact-2"
      return {
        parentChanged: false,
        entries: [
          {
            locale,
            changed: slug !== "about" && !allocated,
            check: taken
              ? {
                  kind: "taken",
                  locale,
                  path: `/${slug}`,
                  holder: { pageId: "other", pageType: "page", title: "Other" },
                }
              : { kind: "free", locale, path: `/${slug}` },
            ...(allocated
              ? {
                  allocation: {
                    wantedSlug: "contact",
                    allocatedSlug: "contact-2",
                    newPath: "/fr/contact-2",
                    check: {
                      kind: "taken",
                      locale,
                      path: "/fr/contact",
                      holder: { pageId: "other", pageType: "page", title: "Other" },
                    },
                  },
                }
              : {}),
          },
        ],
      }
    }
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/settings:getSiteConfig") {
      return { defaultLocale: "en", enabledLocales: mocks.locales, timezone: "UTC" }
    }
    if (name === "cms/blocks:getPresentationCatalog") return mocks.catalog
    if (name === "cms/language:getSourcePublicationNotice") return null
    if (name === "cms/language:getRetainedTargetDraftRemedy") return null
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  }
  return {
    useAction: () => vi.fn(),
    useConvex: () => mocks.convex,
    useMutation: (reference: unknown) => {
      const name = getFunctionName(reference as never)
      return vi.fn(async (...args: unknown[]) => {
        mocks.mutationCalls.push({ name, args })
        if (name.endsWith(":saveEditorDraft")) {
          return { updatedAt: 101, draftGeneration: 3, sharedDraftGeneration: 4 }
        }
        if (name.endsWith(":publishLocale")) {
          return { publishedAt: 102, publicGeneration: 2, snapshotId: "snapshot-1" }
        }
        return { status: "acquired", updatedAt: 101, generation: 1 }
      })
    },
    useQuery: answer,
    // As the real client: an unchanged answer keeps its identity.
    useQuery_experimental: ({ query, args }: { query: unknown; args: unknown }) => {
      let data: unknown
      try {
        data = answer(query, args)
      } catch (error) {
        return { status: "error", error }
      }
      if (data === undefined) return { status: "pending" }
      const key = `${getFunctionName(query as never)}:${JSON.stringify(args)}`
      const json = JSON.stringify(data)
      const known = mocks.stable.get(key)
      if (known?.json === json) return { status: "success", data: known.data }
      mocks.stable.set(key, { json, data })
      return { status: "success", data }
    },
    useQueries: (queries: Record<string, unknown>) =>
      Object.keys(queries).length
        ? { checklist: { canPublish: true, blockers: [], warnings: [] } }
        : {},
  }
})

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock("sonner", () => ({
  toast: { dismiss: vi.fn(), error: mocks.toastError, loading: vi.fn(), message: vi.fn(), success: vi.fn() },
}))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))
vi.mock("@/components/providers/confirm-provider", async () => {
  const { createConfirmProviderMock } = await import(
    "@/components/admin/page-editor/test-helpers/confirm-provider"
  )
  return createConfirmProviderMock(async () => true)
})
vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: () => undefined,
}))
vi.mock("./content-type-fields-panel", () => ({ ContentTypeFieldsPanel: () => null }))
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./contributions/history", () => ({ ADMIN_HISTORY_BROWSER_BINDING: null }))
// The blocks pane seam: one Rich text field bound to the first block's body.
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: ({ blocks, onBlocksChange }: { blocks: Block[]; onBlocksChange(next: Block[]): void }) => (
    <textarea
      aria-label="Rich text"
      value={String((blocks[0]?.primary as { body?: string } | undefined)?.body ?? "")}
      onChange={(event) =>
        onBlocksChange(blocks.map((block, index) =>
          index === 0 ? ({ ...block, primary: { ...block.primary, body: event.target.value } } as Block) : block
        ))
      }
    />
  ),
}))

import { PageEditor } from "./page-editor"

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <p>Boundary caught an error</p> : this.props.children
  }
}

function mount(blocks: Block[] = [], options: { fr?: boolean; neverPublished?: boolean } = {}) {
  const page = {
    _id: "page-1" as Id<"pages">,
    _creationTime: 1,
    slug: "about",
    localizedSlugs: options.fr ? { fr: "contact-2" } : {},
    pageType: "page",
    status: "draft",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: { title: "About", heading: headingDoc("About"), blocks },
      ...(options.fr ? { fr: { title: "Contact", heading: headingDoc("Contact"), blocks: [] } } : {}),
    },
    createdBy: "owner-1",
  } as Page
  const row = { draftGeneration: 2, publicGeneration: options.neverPublished ? 0 : 1, releaseGeneration: 1 }
  return render(
    <Boundary>
      <PageEditor
        page={page}
        hasStaging={false}
        stagingUpdatedAt={undefined}
        requestedLocale="en"
        publication={{
          authority: "snapshot_active",
          lifecycleGeneration: 3,
          sharedDraftGeneration: 4,
          locales: [{ locale: "en", ...row }, ...(options.fr ? [{ locale: "fr", ...row }] : [])],
        }}
      />
    </Boundary>,
    { locale: "en" }
  )
}

const copy = en.inventory.adminError
const openSettings = () => fireEvent.click(screen.getByTitle(en.editor.page.tabs.settings))
const addressField = () => document.getElementById("page-slug") as HTMLInputElement
const saves = () => mocks.mutationCalls.filter((call) => call.name.endsWith(":saveEditorDraft"))

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.mutationCalls.length = 0
  mocks.failing.clear()
  mocks.stable.clear()
  mocks.addressRequests.length = 0
  mocks.moveFailureRequests.length = 0
  mocks.locales = ["en"]
  mocks.catalog = undefined
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("B162 the page editor survives a query error", () => {
  test("FCR-1 an existing draft saves while a new block is absent from the served catalog", async () => {
    mocks.catalog = { revision: "before-create", installedTypes: ["rich-text"] }
    const body = { id: "existing", type: "rich-text", enabled: true, primary: { body: "Old body" } } as Block
    mount([body])
    fireEvent.change(screen.getByLabelText("Rich text"), { target: { value: "Unsaved body" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.editor.page.save }))
    })
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]!.args[0]).toMatchObject({
      localized: { draft: { blocks: [{ ...body, primary: { body: JSON.stringify(buildPMDocForContract("Unsaved body", { contract: "full" })) } }] } },
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect((screen.getByLabelText("Rich text") as HTMLTextAreaElement).value).toContain("Unsaved body")
  })

  test("T1 a failed address check shows a local error and keeps the typed Heading and Rich text", () => {
    const body = { id: "block-1", type: "rich-text", enabled: true, primary: { body: "Old body" } } as Block
    mount([body])
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Typed heading" } })
    fireEvent.change(screen.getByLabelText("Rich text"), { target: { value: "Typed rich text" } })

    mocks.failing.add("cms/publication:addressAvailability")
    openSettings()

    expect(screen.queryByText("Boundary caught an error")).not.toBeInTheDocument()
    expect(screen.getByLabelText(en.editor.page.pageTitle)).toHaveValue("Typed heading")
    // The editor keeps Rich text as a document; the typed words are in it.
    expect((screen.getByLabelText("Rich text") as HTMLTextAreaElement).value).toContain("Typed rich text")
    const alert = screen.getByText(copy.partFailed).closest("[role=alert]")
    expect(alert).not.toBeNull()
    expect(alert).toHaveTextContent(copy.changesSafe)
    expect(screen.getByRole("button", { name: copy.retry })).toBeInTheDocument()
    // The address field stays usable.
    expect(addressField()).toBeEnabled()
  })

  test.each(["save", "publish"] as const)(
    "T5 %s right after typing an address does not refuse on the stale check; the server decides",
    async (action) => {
      mount()
      openSettings()
      fireEvent.change(addressField(), { target: { value: "taken-address" } })
      const button =
        action === "save"
          ? screen.getByRole("button", { name: en.editor.page.save })
          : screen.getByRole("button", { name: /^Publish/ })
      await act(async () => {
        fireEvent.click(button)
      })
      // On a refusal the message names the client toast that stopped the write.
      await waitFor(() =>
        expect(saves(), `toast.error: ${JSON.stringify(mocks.toastError.mock.calls)}`).toHaveLength(1)
      )
      expect(JSON.stringify(saves()[0]!.args)).toContain("taken-address")
      expect(mocks.toastError).not.toHaveBeenCalled()
      if (action === "publish") {
        await waitFor(() =>
          expect(mocks.mutationCalls.some((call) => call.name.endsWith(":publishLocale"))).toBe(true)
        )
      }
    }
  )

  // Review 1, P1: the wait applies to typing only. A language switch checks
  // the new language's address at once, so its allocation links the Heading
  // to the address as before, and Save stores the address the Heading made.
  test("P1 an allocated language, switched to and retitled at once, saves the Heading's address", async () => {
    mocks.locales = ["en", "fr"]
    mount([], { fr: true, neverPublished: true })
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /français/i }))
    })
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Contacts" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.editor.page.save }))
    })
    await waitFor(() => expect(saves()).toHaveLength(1))
    const sent = saves()[0]!.args[0] as { localized: { locale: string; slug: string; addressIntent: string } }
    expect(sent.localized).toMatchObject({ locale: "fr", slug: "contacts", addressIntent: "generated" })
  })

  test("an unsaved French translation accepts a null move notice and remains editable", async () => {
    mocks.locales = ["en", "fr"]
    mount()
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /français/i }))
    })
    await waitFor(() => expect(mocks.moveFailureRequests).toContainEqual({ pageId: "page-1", locale: "fr" }))
    expect(screen.queryByText(copy.partFailed)).not.toBeInTheDocument()
    expect(screen.queryByTestId("child-move-failure")).not.toBeInTheDocument()
    const heading = screen.getByLabelText(en.editor.page.pageTitle)
    expect(heading).toBeEnabled()
    fireEvent.change(heading, { target: { value: "Bonjour" } })
    expect(heading).toHaveValue("Bonjour")
    expect(saves()).toHaveLength(0)
  })

  // Review 1, P1: an address the owner typed earlier does not make a later
  // language switch wait. Switching back to it checks it at once.
  test("P1 switching back to an earlier typed address checks it at once", async () => {
    mocks.locales = ["en", "fr"]
    mount([], { fr: true, neverPublished: true })
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Typed heading" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /français/i }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /english/i }))
    })
    expect(screen.getByLabelText(en.editor.page.pageTitle)).toHaveValue("Typed heading")
    expect(mocks.addressRequests.at(-1)).toEqual({ locale: "en", slug: "typed-heading" })
  })

  // Review 3, P2 (guard): a check that fails after a success for the same
  // address keeps the Heading-to-address link of that success, as the cached
  // `useQuery` did. The failed check shows no stale message and never refuses.
  const failTheSameCheck = () => {
    expect(mocks.addressRequests.at(-1)).toEqual({ locale: "fr", slug: "contact-2" })
    mocks.failing.add("cms/publication:addressAvailability")
    fireEvent.click(screen.getByTitle(en.editor.page.tabs.content))
    openSettings()
    expect(screen.getByText(copy.partFailed).closest("[role=alert]")).not.toBeNull()
    expect(screen.queryByText(/so this page uses/)).not.toBeInTheDocument()
    expect(addressField()).toHaveValue("contact-2")
  }
  const saveSent = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.editor.page.save }))
    })
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(mocks.toastError).not.toHaveBeenCalled()
    return (saves()[0]!.args[0] as { localized: { locale: string; slug: string; addressIntent: string } }).localized
  }

  test("P2 a generated address, retitled while its check fails, follows the Heading and saves as generated", async () => {
    mocks.locales = ["en", "fr"]
    mount([], { fr: true, neverPublished: true })
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /français/i }))
    })
    openSettings()
    expect(screen.queryByText(/so this page uses/)).not.toBeInTheDocument()
    failTheSameCheck()
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Contacts" } })
    expect(await saveSent()).toMatchObject({ locale: "fr", slug: "contacts", addressIntent: "generated" })
    expect(addressField()).toHaveValue("contacts")
  })

  test("P2 a typed address, retitled while its check fails, stays typed", async () => {
    mocks.locales = ["en", "fr"]
    mount([], { fr: true })
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /français/i }))
    })
    openSettings()
    fireEvent.change(addressField(), { target: { value: "contact-3" } })
    fireEvent.change(addressField(), { target: { value: "contact-2" } })
    failTheSameCheck()
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Contacts" } })
    expect(await saveSent()).toMatchObject({ locale: "fr", slug: "contact-2", addressIntent: "typed" })
    expect(addressField()).toHaveValue("contact-2")
  })

  // Guard: every read behind the editor, after a success, then an error for
  // the same args: the editor stays and the local error offers Try again.
  test.each([
    "cms/settings:getSiteConfig",
    "cms/language:getSourcePublicationNotice",
    "cms/language:getRetainedTargetDraftRemedy",
    "cms/pages:listActiveEditors",
    "cms/pages:getPageEditorLock",
    "cms/owner:getOwnerSession",
    "cms/publication:getChildMoveFailure",
    "cms/blocks:getPresentationCatalog",
    "cms/publication:addressAvailability",
  ])("guard: %s failing after a success shows the local error with Try again", (name) => {
    mocks.catalog = { revision: "catalog-1" }
    mount()
    if (name === "cms/publication:addressAvailability") openSettings()
    expect(screen.queryByRole("button", { name: copy.retry })).not.toBeInTheDocument()
    mocks.failing.add(name)
    fireEvent.change(screen.getByLabelText(en.editor.page.pageTitle), { target: { value: "Typed heading" } })
    expect(screen.queryByText("Boundary caught an error")).not.toBeInTheDocument()
    expect(screen.getByLabelText(en.editor.page.pageTitle)).toHaveValue("Typed heading")
    expect(screen.getByText(copy.partFailed).closest("[role=alert]")).not.toBeNull()
    expect(screen.getByText(copy.changesSafe)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: copy.retry })).toBeInTheDocument()
  })

  test("a failed move-notice query can be retried after the error clears", async () => {
    mocks.failing.add("cms/publication:getChildMoveFailure")
    mount()
    expect(screen.getByText(copy.partFailed)).toBeInTheDocument()
    mocks.failing.delete("cms/publication:getChildMoveFailure")
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: copy.retry }))
    })
    await waitFor(() => expect(screen.queryByText(copy.partFailed)).not.toBeInTheDocument())
    expect(screen.queryByTestId("child-move-failure")).not.toBeInTheDocument()
  })

  // B162 fix round 5: the header group's one Try again re-runs each failed
  // read. The mock answers like the client: "skip" is pending, then each
  // render returns the error as a new object. The button never remounts.
  test("R5 the header group retry that fails again keeps its one button and its focus", async () => {
    mocks.failing.add("cms/language:getRetainedTargetDraftRemedy")
    mocks.failing.add("cms/language:getSourcePublicationNotice")
    mount()
    const button = screen.getByRole("button", { name: copy.retry })
    button.focus()
    await act(async () => {
      fireEvent.keyDown(button, { key: "Enter" })
      fireEvent.click(button)
    })
    expect(screen.getAllByRole("button", { name: copy.retry })).toEqual([button])
    expect(document.activeElement).toBe(button)
    // One read recovers, the other still fails: the same button stays.
    mocks.failing.delete("cms/language:getSourcePublicationNotice")
    await act(async () => {
      fireEvent.click(button)
    })
    expect(screen.getAllByRole("button", { name: copy.retry })).toEqual([button])
    expect(document.activeElement).toBe(button)
  })
})
