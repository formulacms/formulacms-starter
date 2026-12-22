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
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Page } from "./page-editor/lib/types"
import { GO_TO_FIELD_RING } from "./page-editor/lib/readiness"

// Mounted editor: Save accepts an empty Heading (owner 2026-11-28, B293) and
// the Heading shows its Required line while it is empty; a blank address
// still refuses Save with a toast.
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  duplicate: vi.fn(),
  convex: { query: vi.fn(async () => []) },
  mutationNames: [] as string[],
  mutationCalls: [] as Array<{ name: string; args: unknown[] }>,
  locales: ["en"] as string[],
  confirm: null as null | (() => Promise<boolean>),
  // Whether each editor close-autofocus call took over focus (prevented the
  // default return to the opener).
  closeCalls: [] as boolean[],
  checklist: { canPublish: true, blockers: [], warnings: [] } as {
    canPublish: boolean
    blockers: Array<{ code: string; severity: "blocker"; message: string; field?: string; locales?: string[] }>
    warnings: never[]
  },
}))

function recordCloseAutoFocus(
  handler: ((event: Event) => void) | undefined
): ((event: Event) => void) | undefined {
  return (event) => {
    handler?.(event)
    mocks.closeCalls.push(event.defaultPrevented)
  }
}

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => mocks.convex,
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    return vi.fn(async (...args: unknown[]) => {
      mocks.mutationNames.push(name)
      mocks.mutationCalls.push({ name, args })
      if (name === "cms/publication:duplicatePage") return mocks.duplicate(...args)
      return { status: "acquired", updatedAt: 101, generation: 1 }
    })
  },
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") {
      return { ownerId: "owner-1", role: "admin" }
    }
    if (name === "cms/settings:getSiteConfig") {
      return { defaultLocale: "en", enabledLocales: mocks.locales, timezone: "UTC" }
    }
    if (name === "cms/pages:getPrePublishChecklist") {
      return mocks.checklist
    }
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length
      ? { checklist: mocks.checklist }
      : {},
}))

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: mocks.push, refresh: vi.fn(), replace: vi.fn() }),
}))

vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))

vi.mock("@/components/providers/confirm-provider", async () => {
  const { createConfirmProviderMock } = await import(
    "@/components/admin/page-editor/test-helpers/confirm-provider"
  )
  return createConfirmProviderMock(() =>
    mocks.confirm ? mocks.confirm() : Promise.resolve(true)
  )
})

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: (commands: Array<{ id: string }>) => {
    void commands
  },
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
}))
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./page-editor/components/settings-panel", () => ({
  SettingsPanel: ({
    slug,
    onSlugChange,
  }: {
    slug: string
    onSlugChange(value: string): void
  }) => (
    <input
      id="page-slug"
      data-testid="address"
      value={slug}
      onChange={(e) => onSlugChange(e.target.value)}
    />
  ),
}))
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: () => null,
}))

vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

vi.mock("./page-editor/components/transfer-popover-content", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("./page-editor/components/transfer-popover-content")
    >()
  return {
    TransferPopoverContent: (
      props: Parameters<typeof actual.TransferPopoverContent>[0]
    ) => (
      <actual.TransferPopoverContent
        {...props}
        onCloseAutoFocus={recordCloseAutoFocus(props.onCloseAutoFocus)}
      />
    ),
  }
})

import { PageEditor } from "./page-editor"

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.mutationNames.length = 0
  mocks.mutationCalls.length = 0
  mocks.locales = ["en"]
  mocks.closeCalls.length = 0
  mocks.confirm = null
  mocks.checklist = { canPublish: true, blockers: [], warnings: [] }
  mocks.duplicate.mockReset().mockResolvedValue({ pageId: "page-copy", locale: "en" })
  window.localStorage.clear()
  window.sessionStorage.clear()
})

// Snapshot sites show the saved address in the header; the address being
// typed is the URL identifier field in the Settings tab.
function liveAddress(view: ReturnType<typeof render>): string {
  fireEvent.click(view.getByTitle(en.editor.page.tabs.settings))
  return (view.getByTestId("address") as HTMLInputElement).value
}

function mount(
  locale: "en" | "fr" = "en",
  savedSlug = "about-us",
  twoLocales = false,
  savedTitle = "About us",
  frenchTitle = "À propos",
  publicGeneration = 1
) {
  if (twoLocales) mocks.locales = ["en", "fr"]
  const page = {
    _id: "page-1" as Id<"pages">,
    _creationTime: 1,
    slug: savedSlug,
    localizedSlugs: {},
    pageType: "page",
    status: "draft",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: { title: savedTitle, heading: headingDoc(savedTitle), blocks: [] },
      ...(twoLocales ? { fr: {
        title: frenchTitle, heading: headingDoc(frenchTitle), metaDescription: "Une page.", blocks: [],
      } } : {}),
    },
    createdBy: "owner-1",
  } as Page
  const view = render(
    <PageEditor
      page={page}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      publication={{
        authority: "snapshot_active",
        lifecycleGeneration: 3,
        sharedDraftGeneration: 4,
        locales: (twoLocales ? ["en", "fr"] : ["en"]).map((entry) => ({
          locale: entry,
          draftGeneration: 2,
          publicGeneration,
          releaseGeneration: 1,
        })),
      }}
    />,
    { locale }
  )
  const messages = locale === "fr" ? fr : en
  return {
    view,
    copy: messages.editor.page,
    saveCopy: messages.editor.pageSave,
    input: view.getByRole("textbox", {
      name: messages.editor.page.pageTitle,
    }) as HTMLInputElement,
    save: view.getByRole("button", { name: messages.editor.page.save }),
  }
}

const saveCalls = () =>
  mocks.mutationNames.filter(
    (n) => n.endsWith(":saveEditorDraft")
  )

/** Type an address of the owner's own, so it no longer follows the Heading. */
function typeAddress(view: ReturnType<typeof render>, copy: typeof en.editor.page, value = "typed-address") {
  fireEvent.click(view.getByTitle(copy.tabs.settings))
  fireEvent.change(view.getByTestId("address"), { target: { value } })
}

test.each(["en", "fr"] as const)(
  "an empty Heading saves, shows its Required line while empty, and clears it on typing: %s",
  async (locale) => {
    const { view, input, save, saveCopy, copy } = mount(locale)
    expect(input).not.toHaveAttribute("aria-invalid")
    expect(view.queryByText(saveCopy.titleRequired)).toBeNull()
    typeAddress(view, copy)
    fireEvent.change(input, { target: { value: "   " } })

    // The Required line shows at once, before any Save.
    expect(input).toHaveAttribute("aria-invalid", "true")
    const message = view.getByText(saveCopy.titleRequired)
    expect(message.closest("[id]")).toHaveAttribute("id")
    expect(input.getAttribute("aria-describedby")).toBe(message.closest("[id]")!.id)
    // The slug line is replaced, not duplicated.
    expect(view.queryByText(/^\/$/)).toBeNull()

    await act(async () => {
      fireEvent.click(save)
    })
    await waitFor(() => expect(saveCalls().length).toBeGreaterThan(0))
    expect(toast.error).not.toHaveBeenCalled()
    expect((view.getByTestId("address") as HTMLInputElement).value).toBe("typed-address")

    fireEvent.change(input, { target: { value: "Fresh title" } })
    expect(input).not.toHaveAttribute("aria-invalid")
    expect(input).not.toHaveAttribute("aria-describedby")
    expect(view.queryByText(saveCopy.titleRequired)).toBeNull()
  }
)

test("a page saved with an empty Heading opens with its Required line shown", async () => {
  const { view, input, saveCopy } = mount("en", "about-us", false, "")
  expect(input.value).toBe("")
  expect(input).toHaveAttribute("aria-invalid", "true")
  expect(view.getByText(saveCopy.titleRequired)).toBeInTheDocument()
})

test("clearing the address refuses with a toast and no title marking", async () => {
  const { view, input, save, saveCopy, copy } = mount("en")
  fireEvent.click(view.getByTitle(copy.tabs.settings))
  fireEvent.change(view.getByTestId("address"), { target: { value: "" } })
  await act(async () => {
    fireEvent.click(save)
  })

  expect(toast.error).toHaveBeenCalledWith(saveCopy.slugRequired)
  expect(toast.error).not.toHaveBeenCalledWith(saveCopy.titleRequired)
  expect(saveCalls()).toEqual([])
  expect(input).not.toHaveAttribute("aria-invalid")
})

test("a title with no Latin letters gets a page-<hash> address, so Save is not refused", async () => {
  const { input, save, saveCopy, view } = mount("en", "about-us", false, "About us", "À propos", 0)
  fireEvent.change(input, { target: { value: "Иван" } })
  expect(liveAddress(view)).toBe("page-114d4170")
  await act(async () => {
    fireEvent.click(save)
  })

  expect(toast.error).not.toHaveBeenCalledWith(saveCopy.slugRequired)
  await waitFor(() => expect(saveCalls().length).toBeGreaterThan(0))
})

test(
  "a page stored with an empty address and a non-Latin title adopts page-<hash> on its first Save",
  async () => {
    const { view, save, saveCopy, input } = mount("en", "", false, "Иван")
    expect(input.value).toBe("Иван")
    expect(liveAddress(view)).toBe("page-114d4170")
    // A page that opens with a pending address is not a clean page: Save is on.
    await act(async () => {
      fireEvent.click(save)
    })

    expect(toast.error).not.toHaveBeenCalledWith(saveCopy.slugRequired)
    await waitFor(() => expect(saveCalls().length).toBeGreaterThan(0))
    const written = mocks.mutationCalls
      .filter((c) => c.name.endsWith(":saveEditorDraft"))
      .map((c) => JSON.stringify(c.args))
      .join(" ")
    expect(written).toContain("page-114d4170")
  }
)

async function openCopyFrom(view: ReturnType<typeof mount>["view"], copy: typeof en.editor.page) {
  fireEvent.click(view.getByTitle(copy.copyBetweenLocales))
  return view.findByRole("button", { name: /FR/ })
}

test("Copy from works with an empty Heading: it saves, then copies the other language", async () => {
  const { view, input, copy } = mount("en", "about-us", true)
  typeAddress(view, copy)
  fireEvent.change(input, { target: { value: "" } })
  fireEvent.click(await openCopyFrom(view, copy))
  await act(async () => {})

  await waitFor(() => expect(input.value).toBe("À propos"))
  expect(saveCalls().length).toBeGreaterThan(0)
  expect(toast.error).not.toHaveBeenCalled()
})

test("Copy from: a refusal that is not about the title reopens a popover that closed", async () => {
  const { view, copy, saveCopy } = mount("en", "about-us", true)
  fireEvent.click(view.getByTitle(copy.tabs.settings))
  fireEvent.change(view.getByTestId("address"), { target: { value: "" } })
  let answer!: (ok: boolean) => void
  mocks.confirm = () => new Promise<boolean>((resolve) => (answer = resolve))
  fireEvent.click(await openCopyFrom(view, copy))
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
  const fillFrom = en.editor.transfer.fillFrom.replace("{locale}", "EN")
  await waitFor(() => expect(view.queryByText(fillFrom)).toBeNull())
  await act(async () => {
    answer(true)
  })

  expect(toast.error).toHaveBeenCalledWith(saveCopy.slugRequired)
  expect(toast.error).not.toHaveBeenCalledWith(saveCopy.titleRequired)
  expect(await view.findByText(fillFrom)).toBeInTheDocument()
})

test("Copy from with an empty Heading copies after a confirm that closed the popover; a later close returns focus to its trigger", async () => {
  const { view, input, copy } = mount("en", "about-us", true)
  typeAddress(view, copy)
  fireEvent.change(input, { target: { value: "" } })
  // The replace confirm is still pending; focus moving into it dismisses the popover.
  let answer!: (ok: boolean) => void
  mocks.confirm = () => new Promise<boolean>((resolve) => (answer = resolve))
  const trigger = view.getByTitle(copy.copyBetweenLocales)
  fireEvent.click(await openCopyFrom(view, copy))
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
  await waitFor(() =>
    expect(view.queryByText(en.editor.transfer.fillFrom.replace("{locale}", "EN"))).toBeNull()
  )
  await act(async () => {
    answer(true)
  })
  await waitFor(() => expect(input.value).toBe("À propos"))
  expect(toast.error).not.toHaveBeenCalled()

  // A later, unrelated close of the popover returns focus to its trigger.
  mocks.confirm = null
  fireEvent.click(trigger)
  await view.findByRole("button", { name: /FR/ })
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(trigger).toHaveFocus()
  expect(mocks.closeCalls.every((took) => !took)).toBe(true)
})


test("editor More duplicates once, directly above Archive, then opens the copy", async () => {
  const { view } = mount()
  fireEvent.keyDown(view.getByRole("button", { name: en.editor.page.moreActions }), { key: "Enter" })
  const duplicate = await view.findByRole("menuitem", { name: "Duplicate" })
  const items = view.getAllByRole("menuitem")
  expect(items[items.indexOf(duplicate) + 1]).toHaveTextContent(en.editor.page.archive)
  fireEvent.click(duplicate)
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/admin/pages/page-copy?locale=en&panel=settings"))
  expect(mocks.duplicate).toHaveBeenCalledOnce()
  expect(mocks.duplicate).toHaveBeenCalledWith({ pageId: "page-1", locale: "en" })
  expect(toast.success).toHaveBeenCalledWith("Copy created")
})

test("editor Duplicate with an empty Heading saves first, then duplicates", async () => {
  const { view, input, copy } = mount()
  typeAddress(view, copy)
  fireEvent.change(input, { target: { value: "" } })
  fireEvent.keyDown(view.getByRole("button", { name: en.editor.page.moreActions }), { key: "Enter" })
  fireEvent.click(await view.findByRole("menuitem", { name: "Duplicate" }))
  await waitFor(() => expect(mocks.duplicate).toHaveBeenCalledOnce())
  expect(saveCalls().length).toBeGreaterThan(0)
  expect(mocks.duplicate).toHaveBeenCalledWith({ pageId: "page-1", locale: "en" })
  expect(toast.error).not.toHaveBeenCalled()
})

// Q4 (recommended option A, its own commit): clearing the Heading keeps the
// address that follows it, so Save is not refused for a missing address.
test.each(["en", "fr"] as const)(
  "clearing a Heading keeps its linked address, Save succeeds, and the address follows the next Heading: %s",
  async (locale) => {
    const { view, input, save, copy } = mount(locale, "about-us", false, "About us", "À propos", 0)
    fireEvent.click(view.getByTitle(copy.tabs.settings))
    const address = () => (view.getByTestId("address") as HTMLInputElement).value
    expect(address()).toBe("about-us")
    fireEvent.change(input, { target: { value: "" } })
    expect(address()).toBe("about-us")

    await act(async () => {
      fireEvent.click(save)
    })
    await waitFor(() => expect(saveCalls().length).toBeGreaterThan(0))
    expect(toast.error).not.toHaveBeenCalled()
    const written = mocks.mutationCalls
      .filter((call) => call.name.endsWith(":saveEditorDraft"))
      .map((call) => JSON.stringify(call.args))
      .join(" ")
    expect(written).toContain("about-us")

    fireEvent.change(input, { target: { value: "Our team" } })
    expect(address()).toBe("our-team")
  }
)

test("Copy from a language whose Heading is empty keeps this language's address", async () => {
  const { view, input, copy } = mount("en", "about-us", true, "About us", "", 0)
  fireEvent.click(await openCopyFrom(view, copy))
  await act(async () => {})
  await waitFor(() => expect(input.value).toBe(""))
  expect(liveAddress(view)).toBe("about-us")
  expect(toast.error).not.toHaveBeenCalled()
  // The address follows the Heading again once one is typed.
  fireEvent.change(input, { target: { value: "Our team" } })
  expect((view.getByTestId("address") as HTMLInputElement).value).toBe("our-team")
})

test.each(["en", "fr"] as const)("Go to field for an empty address opens Settings and focuses the URL identifier: %s", async (locale) => {
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    { code: "missing_address", severity: "blocker", message: "raw", field: "content.slug", locales: ["en"] },
  ] }
  const { view } = mount(locale)
  const messages = locale === "fr" ? fr : en
  expect(view.queryByTestId("address")).toBeNull()
  // The header names the checklist reason, never the Save wording.
  expect(document.body).toHaveTextContent(messages.editor.prePublish.items.missingAddress.replace(/\.$/u, ""))
  expect(document.body).not.toHaveTextContent(messages.editor.pageSave.slugRequired)
  fireEvent.click(view.getByRole("button", { name: messages.editor.prePublish.goToField }))
  await waitFor(() => expect(view.getByTestId("address")).toHaveFocus())
  expect(view.getByTestId("address")).toHaveClass(...GO_TO_FIELD_RING)
})

test.each(["en", "fr"] as const)(
  "readiness and Publish follow the unsaved Heading before Save, both ways: %s admin",
  async (locale) => {
    const { view, input, copy } = mount(locale)
    const messages = locale === "fr" ? fr : en
    const reason = messages.editor.prePublish.items.missingHeading
      .replace("{locale}", "EN")
      .replace(/\.$/u, "")
    const publish = () => view.getAllByRole("button", { name: copy.publish })[0]
    typeAddress(view, copy)
    // The saved Heading is filled, so the server reports no Heading blocker.
    expect(document.body).not.toHaveTextContent(reason)
    expect(publish()).toBeEnabled()

    fireEvent.change(input, { target: { value: "" } })
    expect(document.body).toHaveTextContent(reason)
    expect(publish()).toBeDisabled()
    expect(publish()).toHaveAttribute("title", copy.commands.resolveBlockers)

    fireEvent.change(input, { target: { value: "Fresh title" } })
    expect(document.body).not.toHaveTextContent(reason)
    expect(publish()).toBeEnabled()
    expect(saveCalls()).toHaveLength(0)
  }
)
