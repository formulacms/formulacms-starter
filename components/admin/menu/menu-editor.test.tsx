import { ConvexError } from "convex/values"
import fr from "@/messages/admin/fr.json"
import { expectLegacyPanel as legacyPanel } from "@/test-utils/menu-panel"
import { sentenceOf } from "@/test-utils/fixture-blocks"
import { NEW_STEPS_TYPE, stepsBlock } from "@/test-utils/icon-card-fixture"
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { getFunctionName, type FunctionArgs } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { localizeCanonicalNav } from "@/convex/lib/menu/canonical"
import type { NavItem } from "@/convex/lib/menu"
import { NextIntlClientProvider } from "next-intl"
import en from "@/messages/admin/en.json"
import { LeaveGuardProvider, useLeaveGuard } from "@/components/admin/leave-guard"
import { MENU_BLOCKS_FRAME, MenuBlocksPreview } from "./menu-blocks-preview"
import { MenuEditor } from "./menu-editor"
import MenusPage from "@/app/(core)/admin/(authenticated)/menus/page"
import { toast } from "@/lib/toast"

const site = vi.hoisted(() => ({ modes: "both" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return site.modes } }))
const mocks = vi.hoisted(() => ({
  blockTypes: { status: "success", data: [] },
  nav: [] as NavItem[],
  file: { _id: "file", kind: "icon", filename: "leaf.png" },
  siteConfig: { enabledLocales: ["en", "fr"], defaultLocale: "en" } as { enabledLocales: string[]; defaultLocale: string } | undefined,
  configuredSiteUrl: "" as string | undefined,
  menuLoaded: true,
  updatedAt: 1 as number | null,
  owner: undefined as
    | undefined
    | null
    | { ownerId: string; authId: string; email: string; role: "admin" },
  save: vi.fn(),
  useQuery: vi.fn(),
  confirm: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { NEW_STEPS_DEF, NEW_STEPS_TYPE } = await import("@/test-utils/icon-card-fixture")
  return withFixtureBlocks(await importOriginal(), { definitions: { [NEW_STEPS_TYPE]: NEW_STEPS_DEF } })
})
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
  usePrompt: () => vi.fn(async () => null),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.navigate }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
  useQueries: (requests: import("convex/react").RequestForQueries) =>
    Object.fromEntries(Object.entries(requests).map(([key, { query, args }]) =>
      [key, mocks.useQuery(query, args)])),
  useQuery_experimental: () => mocks.blockTypes,
  useAction: () => vi.fn(),
  useConvex: () => ({ query: vi.fn() }),
  usePaginatedQuery: () => ({ results: [{ _id: "file", storageId: "leaf", filename: "leaf.png", url: "/old.png", kind: "icon", mimeType: "image/png" }], status: "Exhausted", loadMore: vi.fn() }),
  useMutation: vi.fn((reference) => {
    expect(getFunctionName(reference)).toBe("cms/menus:saveCanonical")
    return mocks.save
  }),
}))

function renderEditor(adminLocale: "en" | "fr" = "en") {
  return render(
    <NextIntlClientProvider locale={adminLocale} messages={adminLocale === "fr" ? fr : en}>
      <MenuEditor slug="primary" />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.mocked(toast.success).mockReset()
  vi.mocked(toast.error).mockReset()
  mocks.confirm.mockReset().mockResolvedValue(true)
  mocks.navigate.mockReset()
  mocks.siteConfig = { enabledLocales: ["en", "fr"], defaultLocale: "en" }
  mocks.configuredSiteUrl = ""
  mocks.file = { _id: "file", kind: "icon", filename: "leaf.png" }
  mocks.menuLoaded = true
  mocks.updatedAt = 1
  mocks.nav = [
    { id: "first", label: { en: "First", fr: "Premier" } },
    { id: "later", label: { en: "Later" } },
  ]
  mocks.owner = {
    ownerId: "owner-1",
    authId: "owner-auth-1",
    email: "owner@example.com",
    role: "admin",
  }
  mocks.useQuery.mockReset().mockImplementation((reference, args) => {
    const name = getFunctionName(reference)
    if (args !== "skip" && name === "cms/media:iconFileByStorageId") return args.storageId === "leaf" ? mocks.file : null
    if (args !== "skip" && name === "cms/media:getStorageUrls") return { leaf: "https://test.convex.cloud/api/storage/leaf" }
    if (args !== "skip" && name === "cms/media:getById") return { iconColour: { one: true, light: "#eeeeee" } }
    if (name === "cms/menus:getResolvedForEditor" && args !== "skip") {
      expect(args).toMatchObject({ slug: "primary", languageVersion: 7 })
      return { nav: localizeCanonicalNav(mocks.nav, args.locale) }
    }
    if (name === "cms/owner:getOwnerSession") return mocks.owner
    if (name === "cms/settings:getSiteConfig") {
      return mocks.siteConfig && { ...mocks.siteConfig, languageVersion: 7 }
    }
    if (name === "cms/menus:getConfiguredSiteUrl") {
      return args === "skip" ? undefined : mocks.configuredSiteUrl
    }
    if (name === "cms/menus:getCanonical" && args === "skip") return undefined
    if (name === "cms/menus:getCanonical") {
      return !mocks.menuLoaded ? undefined : mocks.updatedAt === null ? null : { slug: "primary", nav: mocks.nav, updatedAt: mocks.updatedAt }
    }
    return undefined
  })
  mocks.save.mockReset().mockResolvedValue({ id: "menu-id", updatedAt: 2 })
})

test("permission loading starts no menu-content subscription or mutation controls", () => {
  mocks.owner = undefined
  renderEditor()
  expect(
    mocks.useQuery.mock.calls.some(
      ([reference, args]) =>
        getFunctionName(reference) === "cms/menus:getCanonical" &&
        args === "skip"
    )
  ).toBe(true)
  expect(screen.queryByRole("button", { name: /save menu/i })).toBeNull()
  expect(screen.queryByRole("button", { name: /copy from/i })).toBeNull()
})

test("an unrelated identity starts no menu-content subscription", () => {
  mocks.owner = null
  renderEditor()
  expect(screen.getByText(/do not have access to this menu/i)).toBeTruthy()
  expect(
    mocks.useQuery.mock.calls.some(
      ([reference, args]) =>
        getFunctionName(reference) === "cms/menus:getCanonical" &&
        args === "skip"
    )
  ).toBe(true)
})

test.each([undefined, null])("admin menu origin is skipped without a resolved owner (%s)", (owner) => {
  mocks.owner = owner
  renderEditor()
  expect(mocks.useQuery.mock.calls.some(([reference, args]) =>
    getFunctionName(reference) === "cms/menus:getConfiguredSiteUrl" && args === "skip"
  )).toBe(true)
  expect(mocks.useQuery.mock.calls.some(([reference, args]) =>
    getFunctionName(reference) === "cms/menus:getConfiguredSiteUrl" && args !== "skip"
  )).toBe(false)
})

test("the owner renders editable canonical panel content", () => {
  mocks.nav = [
    {
      id: "products",
      label: { en: "Products" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "featured-links",
            kind: "linkGroup",
            heading: { en: "Featured" },
            links: [
              {
                id: "launches",
                label: { en: "Launches" },
                target: { type: "external", url: "/launches" },
              },
            ],
          },
        ],
      },
    },
  ]
  renderEditor()
  expect(screen.getByDisplayValue("Products")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  expect(screen.getByDisplayValue("Featured")).toBeTruthy()
  expect(screen.getByDisplayValue("Launches")).toBeTruthy()
  expect(screen.getAllByRole("textbox").length).toBeGreaterThan(0)
  expect(
    mocks.useQuery.mock.calls.some(
      ([reference]) =>
        getFunctionName(reference) === "cms/pages:listLinkablePages"
    )
  ).toBe(false)
})

test("saves one canonical payload without locale rows or legacy items", async () => {
  renderEditor()
  fireEvent.change(
    screen.getAllByPlaceholderText("Navigation item label")[0]!,
    {
      target: { value: "Updated first" },
    }
  )
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "en",
      expectedUpdatedAt: 1,
      nav: [
        { id: "first", label: { en: "Updated first", fr: "Premier" } },
        { id: "later", label: { en: "Later" } },
      ],
    })
  )
})

test("saving a Dutch-default tab leaves an untouched French label absent", async () => {
  mocks.siteConfig = {
    enabledLocales: ["nl", "fr"],
    defaultLocale: "nl",
  }
  mocks.nav = [
    { id: "first", label: { nl: "Eerste", fr: "Premier" } },
    { id: "later", label: { nl: "Later" } },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  const labels = screen.getAllByRole("textbox", {
    name: "Navigation item label",
  })
  expect(labels).toHaveLength(2)
  expect(labels[0]).toHaveValue("Premier")
  expect(labels[1]).toHaveValue("")
  expect(labels[1]).toHaveAttribute("placeholder", "Later")
  expect(screen.queryByText(/Empty fields show NL text/)).toBeNull()
  expect(
    screen.queryByRole("button", { name: /add navigation item/i })
  ).toBeNull()
  expect(screen.queryByRole("button", { name: /delete item/i })).toBeNull()

  fireEvent.change(labels[0]!, { target: { value: "Premier traduit" } })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "fr",
      expectedUpdatedAt: 1,
      nav: [
        { id: "first", label: { nl: "Eerste", fr: "Premier traduit" } },
        { id: "later", label: { nl: "Later" } },
      ],
    })
  )
})

test("saving a Dutch-default secondary tab omits blank text and preserves decorative alt", async () => {
  mocks.siteConfig = {
    enabledLocales: ["nl", "fr"],
    defaultLocale: "nl",
  }
  mocks.nav = [
    {
      id: "products",
      label: { nl: "Producten", fr: "Produits" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "featured",
            kind: "featured",
            image: {
              url: "https://example.com/feature.jpg",
              alt: { nl: "Omslag", fr: "" },
            },
            heading: { nl: "Uitgelicht", fr: "En vedette" },
            description: { nl: "Lees meer", fr: "En savoir plus" },
            target: { type: "external", url: "https://example.com/producten" },
          },
        ],
      },
    },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  fireEvent.change(screen.getByDisplayValue("Produits"), {
    target: { value: "" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  fireEvent.change(screen.getByDisplayValue("En vedette"), {
    target: { value: "" },
  })
  fireEvent.change(screen.getByDisplayValue("En savoir plus"), {
    target: { value: "" },
  })
  expect(screen.getByLabelText("Image alt text")).toHaveValue("")
  expect(screen.getByLabelText("Image alt text")).toHaveAttribute(
    "placeholder",
    "Omslag"
  )
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "fr",
      expectedUpdatedAt: 1,
      nav: [
        {
          id: "products",
          label: { nl: "Producten" },
          panel: {
            columns: 1,
            sections: [
              {
                id: "featured",
                kind: "featured",
                image: {
                  url: "https://example.com/feature.jpg",
                  alt: { nl: "Omslag", fr: "" },
                },
                heading: { nl: "Uitgelicht" },
                description: { nl: "Lees meer" },
                target: { type: "external", url: "https://example.com/producten" },
              },
            ],
          },
        },
      ],
    })
  )
})

test("copying Dutch text explicitly authors the secondary-language keys", async () => {
  mocks.siteConfig = {
    enabledLocales: ["nl", "fr"],
    defaultLocale: "nl",
  }
  mocks.nav = [
    { id: "first", label: { nl: "Eerste" } },
    { id: "later", label: { nl: "Later" } },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  fireEvent.keyDown(screen.getByRole("button", { name: "Copy from…" }), {
    key: "ArrowDown",
  })
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy from NL" }))
  expect(screen.getByDisplayValue("Eerste")).toBeTruthy()
  expect(screen.getByDisplayValue("Later")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "fr",
      expectedUpdatedAt: 1,
      nav: [
        { id: "first", label: { nl: "Eerste", fr: "Eerste" } },
        { id: "later", label: { nl: "Later", fr: "Later" } },
      ],
    })
  )
})

test("secondary locales use default structure and edit only localized leaves", async () => {
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  const labels = screen.getAllByRole("textbox", {
    name: "Navigation item label",
  })
  fireEvent.change(labels[1]!, { target: { value: "Plus tard" } })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "fr",
      expectedUpdatedAt: 1,
      nav: [
        { id: "first", label: { en: "First", fr: "Premier" } },
        { id: "later", label: { en: "Later", fr: "Plus tard" } },
      ],
    })
  )
})

test("a missing canonical menu renders empty navigation and saves with its slug", async () => {
  const existingQuery = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((reference, args) =>
    getFunctionName(reference) === "cms/menus:getCanonical" && args !== "skip"
      ? null
      : existingQuery(reference, args)
  )
  renderEditor()
  expect(screen.queryByPlaceholderText("Navigation item label")).toBeNull()
  expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Add navigation item" }))
  fireEvent.change(screen.getByPlaceholderText("Navigation item label"), {
    target: { value: "First item" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      slug: "primary",
      locale: "en",
      expectedUpdatedAt: null,
      nav: [expect.objectContaining({ label: { en: "First item" } })],
    })
  )
})

type SavePayload = FunctionArgs<typeof api.cms.menus.saveCanonical>
type SaveAcknowledgement = { id: string; updatedAt: number }

// Model our token contract: a successful save advances storage, a refusal writes nothing.
function storeMenuSave(payload: SavePayload): SaveAcknowledgement {
  if (payload.expectedUpdatedAt !== mocks.updatedAt)
    throw new ConvexError({ code: "MENU_CHANGED" })
  mocks.updatedAt = (mocks.updatedAt ?? 0) + 1
  mocks.nav = structuredClone(payload.nav)
  return { id: "menu-id", updatedAt: mocks.updatedAt }
}

function pendingMenuSave() {
  let acknowledge!: (saved: SaveAcknowledgement) => void
  let refuse!: (error: Error) => void
  const pending = new Promise<SaveAcknowledgement>((resolve, reject) => {
    acknowledge = resolve
    refuse = reject
  })
  // Each guard lists exactly its two expected calls; a third call cannot silently pass.
  mocks.save
    .mockImplementation(() => {
      throw new Error("Unlisted menu save")
    })
    .mockImplementationOnce(() => pending)
    .mockImplementationOnce(storeMenuSave)
  return { acknowledge, refuse }
}

function editMenuLabel(from: string, to: string) {
  fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } })
}

function clickSaveMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
}

for (const scenario of [
  "existing-default",
  "existing-secondary",
  "first-save",
] as const) {
  test(`pending save continuation uses the acknowledged revision: ${scenario}`, async () => {
    const locale = scenario === "existing-secondary" ? "fr" : "en"
    if (scenario === "first-save") {
      mocks.updatedAt = null
      mocks.nav = []
    }
    const pending = pendingMenuSave()
    renderEditor()
    if (locale === "fr") {
      const tab = screen.getByRole("tab", { name: "FR — Edit Français" })
      expect(tab).toBeEnabled()
      fireEvent.click(tab)
      expect(tab).toHaveAttribute("aria-selected", "true")
    }
    if (scenario === "first-save") {
      fireEvent.click(
        screen.getByRole("button", { name: "Add navigation item" })
      )
      fireEvent.change(screen.getByPlaceholderText("Navigation item label"), {
        target: { value: "Submitted" },
      })
    } else editMenuLabel(locale === "fr" ? "Premier" : "First", "Submitted")
    clickSaveMenu()
    expect(mocks.save).toHaveBeenCalledTimes(1)
    const first: SavePayload = mocks.save.mock.calls[0]![0]
    expect(first).toMatchObject({
      locale,
      expectedUpdatedAt: scenario === "first-save" ? null : 1,
    })
    editMenuLabel("Submitted", "Newer draft")
    const acknowledged = storeMenuSave(first)
    expect(acknowledged.updatedAt).toBe(mocks.updatedAt)
    await act(async () => pending.acknowledge(acknowledged))
    expect(screen.getByDisplayValue("Newer draft")).toBeTruthy()
    clickSaveMenu()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save.mock.calls[1]![0]).toMatchObject({
      locale,
      expectedUpdatedAt: acknowledged.updatedAt,
    })
    expect(mocks.nav[0]!.label[locale]).toBe("Newer draft")
    expect(mocks.updatedAt).toBe(acknowledged.updatedAt + 1)
    expect(toast.error).not.toHaveBeenCalled()
  })
}

for (const locale of ["en", "fr"] as const) {
  function startPendingDraft() {
    const pending = pendingMenuSave()
    const view = renderEditor()
    if (locale === "fr")
      fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
    editMenuLabel(locale === "fr" ? "Premier" : "First", "Submitted")
    clickSaveMenu()
    editMenuLabel("Submitted", "Newer draft")
    return {
      ...pending,
      view,
      submitted: mocks.save.mock.calls[0]![0] as SavePayload,
    }
  }

  test(`acknowledged R2 never adopts reactive external R3: ${locale}`, async () => {
    const pending = startPendingDraft()
    const acknowledged = storeMenuSave(pending.submitted)
    expect(acknowledged.updatedAt).toBe(2)
    mocks.updatedAt = 3
    mocks.nav = [
      { id: "first", label: { en: "External", fr: "Externe" } },
      { id: "later", label: { en: "Later" } },
    ]
    rerenderEditor(pending.view) // R3 is visible to the query before R2 is acknowledged.
    await act(async () => pending.acknowledge(acknowledged))
    clickSaveMenu()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("This menu was changed elsewhere. Copy your changes, then reload.")
    )
    expect(mocks.save).toHaveBeenCalledTimes(2)
    expect(mocks.save.mock.calls[1]![0]).toMatchObject({
      locale,
      expectedUpdatedAt: 2,
    })
    expect(mocks.updatedAt).toBe(3)
    expect(mocks.nav[0]!.label[locale]).toBe(
      locale === "fr" ? "Externe" : "External"
    )
    expect(screen.getByDisplayValue("Newer draft")).toBeTruthy()
  })

  test(`edit queued after acknowledgement preserves its revision before state flush: ${locale}`, async () => {
    const pending = startPendingDraft()
    const acknowledged = storeMenuSave(pending.submitted)
    let editedBeforeFlush = false
    vi.mocked(toast.success).mockImplementationOnce(() => {
      // handleSave queues the acknowledgement before this callback and isSaving release.
      editedBeforeFlush = Boolean(screen.getByDisplayValue("Newer draft"))
      editMenuLabel("Newer draft", "Edited after acknowledgement")
      return "toast-id"
    })
    await act(async () => pending.acknowledge(acknowledged))
    expect(editedBeforeFlush).toBe(true)
    expect(
      screen.getByDisplayValue("Edited after acknowledgement")
    ).toBeTruthy()
    clickSaveMenu()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save.mock.calls[1]![0]).toMatchObject({
      locale,
      expectedUpdatedAt: acknowledged.updatedAt,
    })
    expect(mocks.nav[0]!.label[locale]).toBe("Edited after acknowledgement")
    expect(toast.error).not.toHaveBeenCalled()
  })

  test(`failed pending save keeps the original draft revision: ${locale}`, async () => {
    const pending = startPendingDraft()
    await act(async () => pending.refuse(new Error("save refused")))
    expect(screen.getByDisplayValue("Newer draft")).toBeTruthy()
    expect(mocks.updatedAt).toBe(1)
    clickSaveMenu()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
    expect(mocks.save.mock.calls[1]![0]).toMatchObject({
      locale,
      expectedUpdatedAt: 1,
    })
    expect(mocks.nav[0]!.label[locale]).toBe("Newer draft")
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
}

test("cancelled discard keeps values and token; confirmed discard clears them and next edit captures current revision", async () => {
  mocks.save
    .mockImplementation(() => {
      throw new Error("Unlisted menu save")
    })
    .mockImplementationOnce(storeMenuSave)
    .mockImplementationOnce(storeMenuSave)
  const view = renderEditor()
  editMenuLabel("First", "Retained draft")
  mocks.updatedAt = 3
  rerenderEditor(view)
  mocks.confirm.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
  expect(screen.getByDisplayValue("Retained draft")).toBeTruthy()
  clickSaveMenu()
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith("This menu was changed elsewhere. Copy your changes, then reload.")
  )
  expect(mocks.save.mock.calls[0]![0]).toMatchObject({
    locale: "en",
    expectedUpdatedAt: 1,
  })
  expect(screen.getByDisplayValue("Retained draft")).toBeTruthy()
  mocks.confirm.mockResolvedValueOnce(true)
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  await waitFor(() => expect(screen.getByDisplayValue("Premier")).toBeTruthy())
  expect(screen.queryByDisplayValue("Retained draft")).toBeNull()
  expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
  editMenuLabel("Premier", "Après abandon")
  clickSaveMenu()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
  expect(mocks.save.mock.calls[1]![0]).toMatchObject({
    locale: "fr",
    expectedUpdatedAt: 3,
  })
  expect(mocks.nav[0]!.label.fr).toBe("Après abandon")
})

test("an unchanged submitted draft clears only after successful completion", async () => {
  let resolve!: () => void
  mocks.save.mockImplementationOnce(
    () =>
      new Promise<SaveAcknowledgement>((done) => {
        resolve = () => done({ id: "menu-id", updatedAt: 2 })
      })
  )
  renderEditor()
  fireEvent.change(screen.getByDisplayValue("First"), {
    target: { value: "Submitted" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  mocks.nav = mocks.save.mock.calls[0]![0].nav
  await act(async () => resolve())
  expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
})

test("a synchronous localized merge refusal recovers saving state and keeps the draft", async () => {
  const view = renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  fireEvent.change(screen.getByDisplayValue("Premier"), {
    target: { value: "Keep me" },
  })
  const original = mocks.nav
  mocks.nav = [mocks.nav[0]!]
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <MenuEditor slug="primary" />
    </NextIntlClientProvider>
  )
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  expect(mocks.save).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save menu" })).toBeEnabled()
  )
  expect(screen.getByDisplayValue("Keep me")).toBeTruthy()
  mocks.nav = original
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <MenuEditor slug="primary" />
    </NextIntlClientProvider>
  )
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  expect(mocks.save.mock.calls[0]![0].nav[0].label.fr).toBe("Keep me")
})

for (const region of ["main", "footer"] as const) {
  test.each(["typed-cleared", "untouched"] as const)(
    `typed_then_cleared_en_alt_is_decorative: ${region} %s`,
    async (mode) => {
      mocks.siteConfig = { enabledLocales: ["fr", "en"], defaultLocale: "fr" }
      const section = {
        id: "feature",
        kind: "featured" as const,
        heading: { fr: "Titre", en: "Heading" },
        image: {
          url: "https://example.com/feature.jpg",
          alt: { fr: "Image FR" },
        },
        target: {
          type: "external" as const,
          url: "https://example.com/feature",
        },
      }
      mocks.nav = [
        {
          id: "features",
          label: { fr: "Images", en: "Images EN" },
          panel: {
            columns: 1,
            sections: region === "main" ? [section] : [],
            ...(region === "footer" ? { footer: { sections: [section] } } : {}),
          },
        },
      ]
      renderEditor()
      fireEvent.click(screen.getByRole("tab", { name: "EN — Edit English" }))
      fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
      if (mode === "typed-cleared") {
        fireEvent.change(screen.getByLabelText("Image alt text"), {
          target: { value: "Typed EN" },
        })
        fireEvent.change(screen.getByLabelText("Image alt text"), {
          target: { value: "" },
        })
      }
      // A later field spread must retain authored-alt intent in either region.
      fireEvent.change(screen.getByDisplayValue("Heading"), {
        target: { value: "Edited heading" },
      })
      fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      const saved: NavItem[] = mocks.save.mock.calls[0]![0].nav
      const savedSection =
        region === "main"
          ? legacyPanel(saved[0]!.panel!).sections[0]!
          : saved[0]!.panel!.footer!.sections[0]!
      if (savedSection.kind !== "featured") throw new Error("Expected featured")
      expect(savedSection.image).toBeDefined()
      if (!savedSection.image) throw new Error("Expected the saved featured image")
      expect(savedSection.image.alt.fr).toBe("Image FR")
      expect(Object.hasOwn(savedSection.image.alt, "en")).toBe(
        mode === "typed-cleared"
      )
      if (mode === "typed-cleared") expect(savedSection.image.alt.en).toBe("")
      const publicNav = localizeCanonicalNav(saved, "en")
      const sections =
        region === "main"
          ? legacyPanel(publicNav[0]!.panel!).sections
          : publicNav[0]!.panel!.footer!.sections
      expect(sections).toHaveLength(mode === "typed-cleared" ? 1 : 0)
    }
  )
}

test.each(["success", "failure"] as const)(
  "locale_switch_disabled_while_saving: %s, structural FR save then EN edit",
  async (outcome) => {
    mocks.siteConfig = { enabledLocales: ["fr", "en"], defaultLocale: "fr" }
    mocks.nav = [{ id: "first", label: { fr: "Premier", en: "First" } }]
    let resolve!: () => void
    let reject!: (error: Error) => void
    const pending = new Promise<void>((yes, no) => {
      resolve = yes
      reject = no
    })
    mocks.save.mockImplementation(async (payload) => {
      mocks.nav = payload.nav
      return "menu-id"
    })
    mocks.save.mockImplementationOnce(async (payload) => {
      await pending
      mocks.nav = payload.nav
      return "menu-id"
    })
    renderEditor()
    fireEvent.click(screen.getByRole("button", { name: "Add navigation item" }))
    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Navigation item label" })[1]!,
      {
        target: { value: "Ajout FR" },
      }
    )
    fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
    for (const tab of screen.getAllByRole("tab")) expect(tab).toBeDisabled()
    const copy = screen.getByRole("button", { name: "Copy from…" })
    expect(copy).toBeDisabled()
    fireEvent.click(screen.getByRole("tab", { name: "EN — Edit English" }))
    expect(
      screen.getByRole("tab", { name: "FR — Edit Français" })
    ).toHaveAttribute("aria-selected", "true")
    await act(async () => {
      if (outcome === "success") resolve()
      else reject(new Error("save refused"))
      await pending.catch(() => {})
    })
    for (const tab of screen.getAllByRole("tab")) expect(tab).toBeEnabled()
    expect(copy).toBeEnabled()
    if (outcome === "failure") {
      fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
      )
    }
    fireEvent.click(screen.getByRole("tab", { name: "EN — Edit English" }))
    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Navigation item label" })[1]!,
      {
        target: { value: "Added EN" },
      }
    )
    fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledTimes(outcome === "success" ? 2 : 3)
    )
    const payload = mocks.save.mock.calls.at(-1)![0]
    expect(payload.locale).toBe("en")
    expect(payload.nav[1].label).toEqual({ fr: "Ajout FR", en: "Added EN" })
  }
)

test("dirty state clears after reverting and uses the menu name for heading and document title", () => {
  renderEditor()
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
    "Main navigation"
  )
  expect(document.title).toBe("Main navigation")
  fireEvent.change(screen.getByDisplayValue("First"), {
    target: { value: "Changed" },
  })
  expect(screen.getByRole("button", { name: "Save menu" })).toBeEnabled()
  fireEvent.change(screen.getByDisplayValue("Changed"), {
    target: { value: "First" },
  })
  expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
})

test("leave and locale confirms cancel without changing the draft; confirmed leave navigates", async () => {
  renderEditor()
  fireEvent.change(screen.getByDisplayValue("First"), {
    target: { value: "Draft" },
  })
  mocks.confirm.mockResolvedValue(false)
  fireEvent.click(screen.getByRole("link", { name: "Menus" }))
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: en.menus.editor.leaveConfirm,
    })
  )
  expect(mocks.navigate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: en.menus.editor.discardConfirm,
    })
  )
  expect(screen.getByDisplayValue("Draft")).toBeTruthy()
  mocks.confirm.mockResolvedValue(true)
  fireEvent.click(screen.getByRole("link", { name: "Menus" }))
  await waitFor(() =>
    expect(mocks.navigate).toHaveBeenCalledWith("/admin/menus")
  )
})

test("an edited menu lends its leave question to the admin links; a clean, saved or closed one does not", async () => {
  // Stands where a side-menu link stands: outside the editor.
  function AdminLink() {
    const guard = useLeaveGuard()
    return <button type="button" onClick={() => guard.hasUnsavedChanges() && void guard.confirmLeave()}>Media</button>
  }
  const page = (editor: React.ReactNode) => (
    <NextIntlClientProvider locale="en" messages={en}>
      <LeaveGuardProvider><AdminLink />{editor}</LeaveGuardProvider>
    </NextIntlClientProvider>
  )
  const view = render(page(<MenuEditor slug="primary" />))
  const leave = () => fireEvent.click(screen.getByRole("button", { name: "Media" }))
  const edit = (from: string, to: string) =>
    fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } })

  leave()
  expect(mocks.confirm).not.toHaveBeenCalled()

  mocks.confirm.mockResolvedValue(false)
  edit("First", "Draft")
  leave()
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({ title: en.menus.editor.leaveConfirm })
  expect(screen.getByDisplayValue("Draft")).toBeTruthy()

  mocks.save.mockImplementationOnce(async ({ nav }) => {
    mocks.nav = nav
    mocks.updatedAt = 2
    return { id: "menu-id", updatedAt: 2 }
  })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  leave()
  expect(mocks.confirm).toHaveBeenCalledTimes(1)

  edit("Draft", "Draft again")
  view.rerender(page(null))
  leave()
  expect(mocks.confirm).toHaveBeenCalledTimes(1)
})

test("copy overwrite confirm cancels without changing any localized text", async () => {
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  mocks.confirm.mockResolvedValue(false)
  fireEvent.keyDown(screen.getByRole("button", { name: "Copy from…" }), {
    key: "ArrowDown",
  })
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy from EN" }))
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: "Replace existing FR text with EN text?",
    })
  )
  expect(screen.getByDisplayValue("Premier")).toBeTruthy()
  expect(
    screen.getAllByRole("textbox", { name: "Navigation item label" })[1]
  ).toHaveValue("")
})

const BOTH = "Replace existing {to} text and blocks with {from} text and blocks?"
test.each([
  ["FR", "EN", ["en", "fr"], BOTH],
  ["EN", "FR", ["en", "fr"], BOTH],
  // No blocks to bring: the own ones stay, so only words are replaced.
  ["FR", "EN", ["fr"], "Replace existing {to} text with {from} text?"],
  ["EN", "FR", ["en"], null],
  ["EN", "FR", ["fr"], null],
])("the question on %s before a copy from %s names all that is lost: blocks in %j", async (to, from, withBlocks, question) => {
  const body = (locale: string) => ({ id: `b-${locale}`, type: "rich-text", enabled: true, primary: { body: sentenceOf(locale) } })
  mocks.nav = [{
    id: "news", label: { en: "News", fr: "Nouvelles" },
    panel: { columns: 1, sections: [], blocks: Object.fromEntries(withBlocks.map((locale) => [locale, [body(locale)]])) },
  }] as unknown as NavItem[]
  renderEditor()
  if (to === "FR") fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  const copy = () => {
    fireEvent.keyDown(screen.getByRole("button", { name: "Copy from…" }), { key: "ArrowDown" })
    fireEvent.click(screen.getByRole("menuitem", { name: `Copy from ${from}` }))
  }
  const label = () => screen.getByRole("textbox", { name: "Navigation item label" })
  const [own, other] = to === "EN" ? ["News", "Nouvelles"] : ["Nouvelles", "News"]
  if (question) {
    mocks.confirm.mockResolvedValue(false)
    copy()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith({ title: question.replace("{to}", to).replace("{from}", from) }))
    expect(label()).toHaveValue(own)
    expect(screen.queryByText("Unsaved changes")).toBeNull()
    mocks.confirm.mockResolvedValue(true)
  }
  copy()
  await waitFor(() => expect(label()).toHaveValue(other))
  if (!question) expect(mocks.confirm).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const [lang, source] = [to.toLowerCase(), from.toLowerCase()]
  const kept = withBlocks.includes(source) ? source : lang
  expect(mocks.save.mock.lastCall![0].nav[0].panel.blocks[lang]).toEqual([body(kept)])
})

test.each([false, true])("Copy from EN then Save retains French addresses (unsaved override: %s)", async (unsaved) => {
  mocks.siteConfig = { enabledLocales: ["en", "fr", "nl"], defaultLocale: "en" }
  mocks.nav = [{ id: "partner", label: { en: "Partner", fr: "Partenaire" }, target: {
    type: "external", url: "https://partner.example.com/help",
    localizedUrls: { fr: "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" },
  } }]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  if (unsaved) {
    fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.expand }))
    fireEvent.change(screen.getByRole("textbox", { name: "Address" }), { target: { value: "https://partner.example.com/nouveau" } })
  }
  fireEvent.keyDown(screen.getByRole("button", { name: "Copy from…" }), { key: "ArrowDown" })
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy from EN" }))
  await waitFor(() => expect(screen.getByDisplayValue("Partner")).toBeInTheDocument())
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const saved = mocks.save.mock.calls[0]![0] as FunctionArgs<typeof api.cms.menus.saveCanonical>
  expect(saved.nav[0]!.label).toMatchObject({ en: "Partner", fr: "Partner" })
  expect(saved.nav[0]!.target).toEqual({
    type: "external", url: "https://partner.example.com/help",
    localizedUrls: { fr: unsaved ? "https://partner.example.com/nouveau" : "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" },
  })
})

test("deleting an item confirms and cancel keeps it", async () => {
  renderEditor()
  mocks.confirm.mockResolvedValue(false)
  fireEvent.click(screen.getAllByRole("button", { name: "Delete item" })[0]!)
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
  expect(screen.getByDisplayValue("First")).toBeTruthy()
  mocks.confirm.mockResolvedValue(true)
  fireEvent.click(screen.getAllByRole("button", { name: "Delete item" })[0]!)
  await waitFor(() => expect(screen.queryByDisplayValue("First")).toBeNull())
})

for (const region of ["main", "footer"] as const) {
  for (const kind of ["linkGroup", "featured", "dynamicList"] as const) {
    test(`Save stays disabled for collapsed ${region} ${kind} addresses without touching unrelated rows`, async () => {
      const badTarget = { type: "external" as const, url: "/invalid" }
      const section =
        kind === "linkGroup"
          ? {
              id: "bad-section",
              kind,
              links: [
                {
                  id: "bad-link",
                  label: { en: "Bad link" },
                  target: badTarget,
                },
              ],
            }
          : kind === "dynamicList"
            ? {
                id: "bad-section",
                kind,
                source: { pageType: "page" as const, limit: 3 },
                seeAll: { label: { en: "All" }, target: badTarget },
              }
            : {
                id: "bad-section",
                kind,
                heading: { en: "Feature" },
                image: { alt: { en: "" } },
                target: badTarget,
              }
      mocks.nav = [
        {
          id: "bad",
          label: { en: "Bad" },
          panel: {
            columns: 1,
            sections: region === "main" ? [section] : [],
            footer: region === "footer" ? { sections: [section] } : undefined,
          },
        },
        { id: "ok", label: { en: "Okay" } },
      ]
      renderEditor()
      expect(screen.queryAllByRole("alert")).toHaveLength(0)
      fireEvent.change(screen.getByDisplayValue("Bad"), {
        target: { value: "Changed" },
      })
      expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
      fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
      expect(mocks.save).not.toHaveBeenCalled()
      expect(screen.getAllByRole("button", { name: "Expand item" })).toHaveLength(2)
      fireEvent.click(screen.getAllByRole("button", { name: "Expand item" })[0]!)
      // Sections initially open with their item; test the collapsed section
      // explicitly now that a disabled Save cannot trigger error expansion.
      fireEvent.click(screen.getByRole("button", { name: "Collapse section" }))
      expect(screen.queryAllByRole("alert")).toHaveLength(0)
      expect(screen.getByRole("button", { name: "Save menu" })).toBeDisabled()
      fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
      fireEvent.click(screen.getByRole("button", { name: "Expand section" }))
      expect(screen.getAllByRole("alert").length).toBeGreaterThan(0)
      expect(screen.getByRole("textbox", { name: "Address" })).toHaveAttribute("aria-invalid", "true")
      expect(screen.getAllByRole("button", { name: "Expand item" })).toHaveLength(1)
    })
  }
}

test("Page intent clears a previous URL and refuses save before a selection", async () => {
  mocks.nav = [
    {
      id: "item",
      label: { en: "Item" },
      target: { type: "external", url: "https://example.com" },
    },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Internal link" }))
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() =>
    expect(screen.getByText(en.menus.link.pageRequired)).toBeTruthy()
  )
  expect(mocks.save).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "Select page (EN)" })).toHaveFocus()
})

test("leaving Panneau confirms and cancellation retains its sections", async () => {
  mocks.nav = [
    {
      id: "item",
      label: { en: "Item" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "list",
            kind: "dynamicList",
            source: { pageType: "page", limit: 3 },
          },
        ],
      },
    },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  expect(
    screen.getByRole("tab", { name: "Panel", selected: true })
  ).toBeTruthy()
  mocks.confirm.mockResolvedValue(false)
  fireEvent.mouseDown(screen.getAllByRole("tab", { name: "No link" })[0]!)
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Delete the panel and its sections to choose “No link”?",
      })
    )
  )
  expect(
    screen.getByRole("tab", { name: "Panel", selected: true })
  ).toBeTruthy()
  mocks.confirm.mockResolvedValue(true)
  fireEvent.mouseDown(screen.getAllByRole("tab", { name: "No link" })[0]!)
  await waitFor(() => expect(screen.queryByText("Panel columns")).toBeNull())
})

test("empty secondary-locale icons distinguish every field type and authored empty alt", async () => {
  mocks.siteConfig = { defaultLocale: "fr", enabledLocales: ["fr", "en"] }
  mocks.nav = [
    {
      id: "item",
      label: { fr: "Élément" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "feature",
            kind: "featured",
            heading: { fr: "Vedette" },
            image: {
              url: "https://example.com/image.jpg",
              alt: { fr: "Image" },
            },
            target: { type: "external", url: "https://example.com" },
          },
          {
            id: "group",
            kind: "linkGroup",
            heading: { fr: "Groupe" },
            links: [
              {
                id: "link",
                label: { fr: "Lien" },
                target: { type: "external", url: "https://example.com" },
              },
            ],
          },
          {
            id: "list",
            kind: "dynamicList",
            heading: { fr: "Liste" },
            source: { pageType: "page", limit: 3 },
            seeAll: {
              label: { fr: "Tout voir" },
              target: { type: "external", url: "https://example.com" },
            },
          },
        ],
      },
    },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: "EN — Edit English" }))
  expect(
    screen.getByLabelText("Empty: this item does not appear in EN.")
  ).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  expect(
    screen.getByLabelText("Empty: this link does not appear in EN.")
  ).toBeTruthy()
  expect(
    screen.getByLabelText("Empty: the See all link does not appear in EN.")
  ).toBeTruthy()
  expect(screen.getAllByLabelText("Empty: no heading in EN.")).toHaveLength(2)
  expect(
    screen.getAllByLabelText("Empty: this section does not appear in EN.")
  ).toHaveLength(2)
  fireEvent.change(screen.getByLabelText("Image alt text"), {
    target: { value: "Typed" },
  })
  fireEvent.change(screen.getByLabelText("Image alt text"), {
    target: { value: "" },
  })
  expect(
    screen.getAllByLabelText("Empty: this section does not appear in EN.")
  ).toHaveLength(1)
  expect(screen.queryByRole("tab", { name: "Internal link" })).toBeNull()
})

test("link deletion confirms and cancellation keeps the complete group", async () => {
  mocks.nav = [
    {
      id: "item",
      label: { en: "Item" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "group",
            kind: "linkGroup",
            links: [
              {
                id: "link",
                label: { en: "Keep link" },
                target: { type: "external", url: "https://example.com" },
              },
            ],
          },
        ],
      },
    },
  ]
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  mocks.confirm.mockResolvedValue(false)
  const deletes = screen.getAllByRole("button", { name: "Delete" })
  fireEvent.click(deletes[1]!)
  await waitFor(() =>
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: "Delete the link?",
      destructive: true,
    })
  )
  expect(screen.getByDisplayValue("Keep link")).toBeTruthy()
})

test("disabled item dims the editable card without a state badge", () => {
  mocks.nav = [{ id: "item", label: { en: "Disabled" }, isDisabled: true }]
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  const card = screen.getByDisplayValue("Disabled").closest(".bg-card")!
  expect(card).toHaveClass("opacity-50")
  expect(card).toContainElement(screen.getByRole("tab", { name: "No link" }))
  expect(
    screen.queryByText("Disabled", { selector: '[data-slot="badge"]' })
  ).not.toBeInTheDocument()
  expect(screen.getByDisplayValue("Disabled")).toBeEnabled()
})

test("Menus shows only primary/footer and configures by item count, not stored row presence", () => {
  mocks.useQuery.mockImplementation((reference, args) => {
    const name = getFunctionName(reference)
    if (name === "cms/owner:getOwnerSession") return mocks.owner
    if (name === "cms/menus:getCanonical")
      return { slug: args.slug, nav: args.slug === "primary" ? mocks.nav : [] }
    throw new Error(`Unexpected query ${name}`)
  })
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <MenusPage />
    </NextIntlClientProvider>
  )
  expect(screen.getAllByRole("link")).toHaveLength(2)
  expect(
    screen.getByRole("link", { name: /Main navigation/ })
  ).toHaveTextContent("Configured")
  expect(
    screen.getByRole("link", { name: /Footer navigation/ })
  ).toHaveTextContent("Not configured")
  expect(screen.queryByText("Mobile navigation")).toBeNull()
  expect(screen.queryByRole("button", { name: /create menu/i })).toBeNull()
})

function rerenderEditor(view: ReturnType<typeof renderEditor>) {
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <MenuEditor slug="primary" />
    </NextIntlClientProvider>
  )
}

test.each(["menu-first", "settings-first"])("FR site load order: %s", (order) => {
  mocks.nav = [{ id: "french", label: { fr: "Accueil" } }]
  if (order === "menu-first") mocks.siteConfig = undefined
  else {
    mocks.siteConfig = { enabledLocales: ["fr"], defaultLocale: "fr" }
    mocks.menuLoaded = false
  }
  const view = renderEditor()
  expect(screen.getByText("Loading menu…")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Save menu" })).toBeNull()
  mocks.siteConfig = { enabledLocales: ["fr"], defaultLocale: "fr" }
  mocks.menuLoaded = true
  rerenderEditor(view)
  expect(screen.getByDisplayValue("Accueil")).toBeTruthy()
})

test("dirty draft pins its French locale and revision across reactive default and menu changes", async () => {
  mocks.siteConfig = { enabledLocales: ["fr", "en"], defaultLocale: "fr" }
  mocks.nav = [{ id: "item", label: { fr: "Original FR", en: "Original EN" } }]
  const view = renderEditor()
  fireEvent.change(screen.getByPlaceholderText("Navigation item label"), { target: { value: "Brouillon FR" } })
  mocks.siteConfig = { enabledLocales: ["fr", "en"], defaultLocale: "en" }
  mocks.updatedAt = 2
  mocks.nav = [{ id: "item", label: { fr: "Autre FR", en: "Other EN" } }]
  rerenderEditor(view)
  expect(screen.getByDisplayValue("Brouillon FR")).toBeTruthy()
  mocks.save.mockRejectedValueOnce(new ConvexError({ code: "MENU_CHANGED" }))
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({
    slug: "primary", locale: "fr", expectedUpdatedAt: 1,
    nav: [{ id: "item", label: { fr: "Brouillon FR", en: "Other EN" } }],
  }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This menu was changed elsewhere. Copy your changes, then reload."))
  expect(screen.getByDisplayValue("Brouillon FR")).toBeTruthy()
  mocks.confirm.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole("tab", { name: "EN — Edit English" }))
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith({ title: "Discard unsaved changes and switch language?" }))
  expect(screen.getByDisplayValue("Brouillon FR")).toBeTruthy()
})

test("a missing menu draft always sends null even if a row arrives while editing", async () => {
  mocks.updatedAt = null
  mocks.nav = []
  const view = renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Add navigation item" }))
  mocks.updatedAt = 99
  rerenderEditor(view)
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ expectedUpdatedAt: null, locale: "en" })))
})

test("a new item still needs a label in the tab where it was created", async () => {
  mocks.nav = []
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Add navigation item" }))
  fireEvent.change(screen.getByPlaceholderText("Navigation item label"), { target: { value: "  " } })
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Correct the marked fields before saving.", expect.anything()))
  expect(mocks.save).not.toHaveBeenCalled()
})


test.each(["https://store.example.com", "http://localhost:3300"])(
  "menu editor admits the configured site address (%s) in either admin language", async (siteUrl) => {
    for (const adminLocale of ["en", "fr"] as const) {
      mocks.configuredSiteUrl = siteUrl
      mocks.nav = [{ id: "story", label: { en: "Story" }, target: { type: "external", url: "https://partner.example.com" } }]
      mocks.save.mockClear()
      const view = renderEditor(adminLocale)
      const messages = adminLocale === "fr" ? fr : en
      fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
      const address = screen.getByRole("textbox", { name: messages.menus.link.externalUrl })
      fireEvent.change(address, { target: { value: `${siteUrl}/our-story` } })
      expect(address).toHaveAttribute("aria-invalid", "false")
      expect(screen.queryByRole("alert")).toBeNull()
      const save = screen.getByRole("button", { name: messages.menus.editor.save })
      expect(save).toBeEnabled()
      fireEvent.click(save)
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
      expect(mocks.save.mock.calls[0]![0].nav[0].target).toMatchObject({ type: "external", url: `${siteUrl}/our-story` })
      view.unmount()
    }
  }
)

test("a typed address of a page of this site shows as that page right after Save", async () => {
  const siteUrl = "https://store.example.com"
  const pageId = "news-page" as import("@/convex/_generated/dataModel").Id<"pages">
  const link = en.menus.link
  mocks.configuredSiteUrl = siteUrl
  mocks.nav = [{ id: "news", label: { en: "News" } }]
  const baseQuery = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((reference, args) =>
    args !== "skip" && getFunctionName(reference) === "cms/pages:getLinkablePageSelection"
      ? { status: "available", page: {
          _id: pageId, pageType: "page", status: "published", slug: "news",
          localizedTitles: { en: "Latest news" }, localePublicationStates: { en: "published" },
        } }
      : baseQuery(reference, args)
  )
  // The server stores the address of a published page as a link to that page.
  mocks.save.mockImplementationOnce(async ({ nav }: FunctionArgs<typeof api.cms.menus.saveCanonical>) => {
    expect(nav[0]!.target).toMatchObject({ type: "external", url: `${siteUrl}/news` })
    mocks.nav = [{ id: "news", label: { en: "News" }, target: { type: "internal", pageId } }]
    mocks.updatedAt = 2
    return { id: "menu-id", updatedAt: 2 }
  })
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.expand }))
  fireEvent.mouseDown(screen.getByRole("tab", { name: link.url }))
  fireEvent.change(screen.getByRole("textbox", { name: link.externalUrl }), { target: { value: `${siteUrl}/news` } })
  fireEvent.click(screen.getByRole("button", { name: en.menus.editor.save }))
  await waitFor(() =>
    expect(screen.getByRole("tab", { name: link.page })).toHaveAttribute("aria-selected", "true")
  )
  expect(screen.getByRole("button", { name: /select page \(en\)/i })).toHaveTextContent("Latest news")
  expect(screen.queryByRole("alert")).toBeNull()
})

for (const adminLocale of ["en", "fr"] as const) {
  for (const contentLocale of ["en", "fr"] as const) {
    for (const method of ["paste", "type"] as const) {
      test.each([
        "javascript:void(0)", "JaVaScRiPt:console.log(1)", "//evil.example",
        "/\\evil.example", "https://user:pass@evil.example", "/", "/fr/",
      ])(`Address validates immediately on ${method} in ${contentLocale} tab (${adminLocale} admin): %s`, async (input) => {

        const messages = adminLocale === "fr" ? fr : en
        mocks.nav = [{
          id: "help", label: { en: "Help", fr: "Aide" },
          target: { type: "external", url: "https://partner.example.com/help", localizedUrls: { nl: "https://partner.example.com/hulp" } },
        }]
        renderEditor(adminLocale)
        if (contentLocale === "fr") fireEvent.click(screen.getByRole("tab", { name: /^FR —/ }))
        fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
        const address = screen.getByRole("textbox", { name: messages.menus.link.externalUrl })
        if (contentLocale === "fr") {
          expect(address).toHaveValue("")
          expect(address).toHaveAttribute("placeholder", "https://partner.example.com/help")
          expect(screen.queryByRole("tab", { name: messages.menus.link.url })).toBeNull()
        } else fireEvent.change(address, { target: { value: "" } })
        fireEvent.click(address)
        if (method === "paste") {
          fireEvent.paste(address, { clipboardData: { getData: () => input } })
          fireEvent.change(address, { target: { value: input } })
        } else {
          for (let length = 1; length <= input.length; length++) {
            fireEvent.change(address, { target: { value: input.slice(0, length) } })
          }
        }
        expect(screen.getByRole("alert")).toHaveTextContent(messages.menus.link.urlError)
        expect(address).toHaveAttribute("aria-invalid", "true")
        expect(address).toHaveAttribute("aria-describedby", screen.getByRole("alert").id)
        const save = screen.getByRole("button", { name: messages.menus.editor.save })
        expect(save).toBeDisabled()
        fireEvent.click(save)
        expect(mocks.save).not.toHaveBeenCalled()
        fireEvent.change(address, { target: { value: "" } })
        fireEvent.change(address, { target: { value: " https://partner.example.com/aide " } })
        expect(screen.queryByRole("alert")).toBeNull()
        expect(address).toHaveAttribute("aria-invalid", "false")
        expect(save).toBeEnabled()
        fireEvent.click(save)
        await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
        const target = mocks.save.mock.calls[0]![0].nav[0].target
        expect(target).toEqual({
          type: "external",
          url: contentLocale === "en" ? "https://partner.example.com/aide" : "https://partner.example.com/help",
          localizedUrls: {
            nl: "https://partner.example.com/hulp",
            ...(contentLocale === "fr" ? { fr: "https://partner.example.com/aide" } : {}),
          },
        })
      })
    }
  }
}

test("pasting spaces into a translated Address inherits on Save and preserves other languages", async () => {
  mocks.nav = [{
    id: "help", label: { en: "Help", fr: "Aide" },
    target: { type: "external", url: "https://partner.example.com/help", localizedUrls: { fr: "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" } },
  }]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: /^FR —/ }))
  fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.expand }))
  const address = screen.getByRole("textbox", { name: "Address" })
  fireEvent.paste(address, { clipboardData: { getData: () => " " } })
  fireEvent.change(address, { target: { value: " " } })
  expect(address).toHaveValue(" ")
  expect(address).toHaveAttribute("aria-invalid", "false")
  expect(screen.queryByRole("alert")).toBeNull()
  const save = screen.getByRole("button", { name: "Save menu" })
  expect(save).toBeEnabled()
  fireEvent.click(save)
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  expect(mocks.save.mock.calls[0]![0].nav[0].target).toEqual({
    type: "external", url: "https://partner.example.com/help",
    localizedUrls: { nl: "https://partner.example.com/hulp" },
  })
})

test("clearing a translated Address inherits the shared address and preserves other languages", async () => {

  mocks.nav = [{
    id: "help", label: { en: "Help", fr: "Aide" },
    target: { type: "external", url: "https://partner.example.com/help", localizedUrls: { fr: "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" } },
  }]
  renderEditor()
  fireEvent.click(screen.getByRole("tab", { name: /^FR —/ }))
  fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.expand }))
  const address = screen.getByRole("textbox", { name: "Address" })
  expect(address).toHaveValue("https://partner.example.com/aide")
  fireEvent.change(address, { target: { value: "" } })
  expect(screen.queryByRole("alert")).toBeNull()
  const save = screen.getByRole("button", { name: "Save menu" })
  expect(save).toBeEnabled()
  fireEvent.click(save)
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  expect(mocks.save.mock.calls[0]![0].nav[0].target).toEqual({
    type: "external", url: "https://partner.example.com/help",
    localizedUrls: { nl: "https://partner.example.com/hulp" },
  })
})

test.each(["en", "fr"] as const)("menu locale tabs keep description labels and placeholders; FR has text only (%s admin)", (admin) => {
  const messages = admin === "en" ? en : fr
  mocks.nav = [{
    id: "services", label: { en: "Services", fr: "Nos services" },
    panel: { columns: 1, sections: [{
      id: "group", kind: "linkGroup", heading: { en: "Panel top", fr: "Haut du panneau" },
      links: [{ id: "brunch", label: { en: "Weekend brunch", fr: "Brunch du week-end" }, target: { type: "internal", pageId: "brunch-page" as import("@/convex/_generated/dataModel").Id<"pages"> } }],
    }] },
  }]
  const baseQuery = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((reference, args) => {
    if (getFunctionName(reference) === "cms/pages:getLinkablePageSelection") return { status: "available", page: {
      _id: "brunch-page", pageType: "page", status: "draft", slug: "brunch",
      localizedTitles: { en: "Weekend brunch", fr: "Brunch du week-end" },
      localePublicationStates: { en: "draft", fr: "draft" },
    } }
    return baseQuery(reference, args)
  })
  renderEditor(admin)
  fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
  expect(screen.getByLabelText(messages.menus.items.heading)).toBeVisible()
  const description = screen.getByLabelText(messages.menus.items.description)
  expect(description).toHaveAttribute("placeholder", messages.menus.items.descriptionPlaceholder)
  expect(screen.queryByText(messages.menus.link.archivedWarning)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("tab", { name: /^FR/ }))
  fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
  expect(screen.getByText("Brunch du week-end · Page")).toBeInTheDocument()
  expect(screen.queryByRole("tab", { name: messages.menus.link.page })).not.toBeInTheDocument()
  expect(screen.queryByRole("tab", { name: messages.menus.link.url })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: messages.menus.navigationItem.delete })).not.toBeInTheDocument()
  expect(screen.getByLabelText(messages.menus.items.heading)).toBeVisible()
  expect(screen.getByLabelText(messages.menus.items.description)).toHaveAttribute("placeholder", messages.menus.items.descriptionPlaceholder)
  for (const field of screen.getAllByRole("textbox")) expect((field as HTMLInputElement).labels?.length).toBeGreaterThan(0)
  expect(screen.queryByText(messages.menus.link.archivedWarning)).not.toBeInTheDocument()
})

// Cover the complete Save disable predicate, including overlapping conditions.
for (const adminLocale of ["en", "fr"] as const) {
  test.each([
    { changed: false, saving: false, invalid: false, reason: null },
    { changed: false, saving: false, invalid: true, reason: "invalidAddress" },
    { changed: true, saving: false, invalid: true, reason: "invalidAddress" },
    { changed: false, saving: true, invalid: false, reason: null },
    { changed: true, saving: true, invalid: false, reason: null },
    { changed: false, saving: true, invalid: true, reason: "invalidAddress" },
    { changed: true, saving: true, invalid: true, reason: "invalidAddress" },
    { changed: true, saving: false, invalid: false, reason: null },
  ] as const)(`Save shows a reason only when its cause is off screen (${adminLocale}): %j`, async ({ changed, saving, invalid, reason }) => {
    const messages = adminLocale === "fr" ? fr : en
    const originalAddress = invalid && !changed ? "javascript:void(0)" : "https://example.com/help"
    mocks.nav = [{ id: "help", label: { en: "Help", fr: "Aide" }, target: { type: "external", url: originalAddress } }]
    const pending = saving ? pendingMenuSave() : null
    renderEditor(adminLocale)
    const label = screen.getByDisplayValue("Help")
    const save = screen.getByRole("button", { name: messages.menus.editor.save })
    if (saving) {
      fireEvent.change(label, { target: { value: "Updated" } })
      // Start with a valid address, then model an edit made while the save is pending.
      if (invalid && !changed) {
        fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
        fireEvent.change(screen.getByRole("textbox", { name: messages.menus.link.externalUrl }), { target: { value: "https://example.com/help" } })
      }
      fireEvent.click(save)
      await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
    }
    fireEvent.change(label, { target: { value: changed ? "Updated" : "Help" } })
    if (invalid && (changed || saving)) {
      const expand = screen.queryByRole("button", { name: messages.menus.navigationItem.expand })
      if (expand) fireEvent.click(expand)
      fireEvent.change(screen.getByRole("textbox", { name: messages.menus.link.externalUrl }), { target: { value: "javascript:void(0)" } })
    }
    // Owner, 2026-11-25: unchanged or saving needs no line; only an off-screen cause does.
    if (changed && !saving && !invalid) expect(save).toBeEnabled()
    else expect(save).toBeDisabled()
    if (reason) {
      const descriptionId = save.getAttribute("aria-describedby")
      expect(descriptionId).toBeTruthy()
      expect(document.getElementById(descriptionId!)).toBeVisible()
      expect(save).toHaveAccessibleDescription(messages.menus.editor[reason])
    } else {
      expect(save).not.toHaveAttribute("aria-describedby")
      expect(screen.queryByText(messages.menus.editor.invalidAddress)).toBeNull()
    }
    if (pending) await act(async () => pending.acknowledge({ id: "menu-id", updatedAt: 2 }))
  })
}

test("Menus boundary buttons explain disabled movement for items, sections and links", () => {
  mocks.nav = [{
    id: "products", label: { en: "Products", fr: "Produits" },
    panel: { columns: 1, sections: [{
      id: "links", kind: "linkGroup", heading: { en: "Links" },
      links: [{ id: "help", label: { en: "Help" }, target: { type: "external", url: "https://example.com/help" } }],
    }] },
  }]
  renderEditor()
  fireEvent.click(screen.getByRole("button", { name: "Expand item" }))
  const disabled = screen.getAllByRole("button").filter((button) => button.hasAttribute("disabled") && button.textContent !== en.menus.editor.save)
  expect(disabled).toHaveLength(6) // Two arrows each for the item, section and link; an unchanged Save needs no reason.
  for (const button of disabled) {
    const id = button.getAttribute("aria-describedby")
    expect(id).toBeTruthy()
    expect(document.getElementById(id!)).toBeVisible()
    expect(button).toHaveAccessibleDescription(en.menus.reorder.onlyItem)
  }
})


test.each(["MEDIA_TRASHED", "MENU_TARGET_UNAVAILABLE"] as const)(
  "a refused menu save displays the mapped %s message",
  async (code) => {
    mocks.save.mockRejectedValueOnce(new ConvexError(code === "MEDIA_TRASHED" ? code : { code }))
    renderEditor()
    editMenuLabel("First", "Edited first")
    clickSaveMenu()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      code === "MEDIA_TRASHED" ? "This image is in the Trash. Restore it from the Trash, or choose another image. (MEDIA_TRASHED)" : en.caughtErrors.menuTargetUnavailable
    ))
  }
)

test.each([
  ["en", "EN — Edit English", "MENU_TARGET_UNAVAILABLE", "News › Rich text: A linked page is no longer available. Choose another page."],
  ["en", "FR — Edit Français", "MEDIA_TRASHED", "Nouvelles › Rich text: This image is in the Trash. Restore it from the Trash, or choose another image. (MEDIA_TRASHED)"],
  ["fr", "EN", "MENU_IMAGE_UNAVAILABLE", "News › Texte enrichi : Cette image a été supprimée de la médiathèque. Choisissez une autre image."],
] as const)("a refused block is named with its panel, and the typed words stay: admin in %s, %s, %s", async (admin, tab, code, message) => {
  const block = (id: string) => ({ id, type: "rich-text", enabled: true, primary: { body: "" } })
  mocks.nav = [{ id: "news", label: { en: "News", fr: "Nouvelles" }, panel: { columns: 1, sections: [], blocks: { en: [block("b")], fr: [block("c")] } } }] as unknown as NavItem[]
  mocks.save.mockRejectedValueOnce(new ConvexError({ code, itemId: "news", blockId: "b", blockType: "rich-text" }))
  renderEditor(admin)
  if (tab.startsWith("FR")) fireEvent.click(screen.getByRole("tab", { name: tab }))
  const messages = admin === "fr" ? fr : en
  fireEvent.click(screen.getByRole("button", { name: messages.menus.navigationItem.expand }))
  const hide = () => screen.getByRole("button", { name: admin === "fr" ? /^Désactiver Texte enrichi/ : /^Disable Rich text/ })
  fireEvent.click(hide())
  fireEvent.click(screen.getByRole("button", { name: messages.menus.editor.save }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
  expect(hide()).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByText(messages.menus.editor.unsavedChanges)).toBeVisible()
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))

test("menu expand and collapse buttons announce their state", () => {
  mocks.nav = [{
    id: "products", label: { en: "Products", fr: "Produits" },
    panel: {
      columns: 1,
      sections: [{
        id: "group", kind: "linkGroup", heading: { en: "Group" },
        links: [{ id: "launches", label: { en: "Launches" }, target: { type: "external", url: "/launches" } }],
      }],
    },
  }]
  renderEditor()

  const item = screen.getByRole("button", { name: "Expand item" })
  expect(item).toHaveAttribute("aria-expanded", "false")
  expect(item).not.toHaveAttribute("aria-controls")
  fireEvent.click(item)
  expect(item).toHaveAttribute("aria-expanded", "true")
  expect(document.getElementById(item.getAttribute("aria-controls")!)).toContainElement(
    screen.getByRole("button", { name: "Collapse section" })
  )

  const section = screen.getByRole("button", { name: "Collapse section" })
  expect(section).toHaveAttribute("aria-expanded", "true")
  expect(document.getElementById(section.getAttribute("aria-controls")!)).not.toBeNull()
  fireEvent.click(section)
  expect(section).toHaveAttribute("aria-expanded", "false")
  expect(section).not.toHaveAttribute("aria-controls")

  fireEvent.click(item)
  expect(item).toHaveAttribute("aria-expanded", "false")

  // A translated language uses the localized item row.
  fireEvent.click(screen.getByRole("tab", { name: /^FR —/ }))
  const localized = screen.getByRole("button", { name: en.menus.navigationItem.expand })
  expect(localized).toHaveAttribute("aria-expanded", "false")
  fireEvent.click(localized)
  expect(localized).toHaveAttribute("aria-expanded", "true")
})

function openContact(fields: Partial<NavItem> = {}, adminLocale: "en" | "fr" = "en") {
  mocks.nav = [{ id: "contact", label: { en: "Contact", fr: "Écrire" },
    target: { type: "external", url: "https://example.com" }, ...fields }]
  const view = renderEditor(adminLocale)
  fireEvent.click(screen.getByRole("button", { name: (adminLocale === "fr" ? fr : en).menus.navigationItem.expand }))
  return view
}

test.each(["System", "Media"])("D2 saves %s and previews both themes", async (kind) => {
  const { container } = openContact()
  fireEvent.click(screen.getByRole("button", { name: "Choose icon" }))
  const dialog = within(screen.getByRole("dialog"))
  if (kind === "System") {
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Mail" } })
    fireEvent.click(dialog.getByRole("button", { name: "Mail" }))
    expect(screen.getByRole("button", { name: "Left" })).toHaveAttribute("aria-pressed", "true")
    expect(container.querySelectorAll("header svg:first-child")).toHaveLength(2)
  } else {
    fireEvent.mouseDown(dialog.getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    fireEvent.click(dialog.getByRole("button", { name: /^leaf PNG/i }))
    fireEvent.click(screen.getByRole("button", { name: "Right" }))
    expect(container.querySelector("header img")?.parentElement?.previousElementSibling).toHaveTextContent("Contact")
    expect(container.querySelector("header img")).toHaveAttribute("src", "https://test.convex.cloud/api/storage/leaf")
    expect(container.querySelector("header.dark [style]")?.getAttribute("style")).toContain("mask")
  }
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  expect(mocks.save.mock.calls[0][0].nav[0]).toMatchObject(kind === "System"
    ? { icon: "Mail", iconPlacement: "left" }
    : { icon: { storageId: "leaf" }, iconPlacement: "right" })
})

test.each(["leaf", "missing"])("D2 reopens and removes %s without stale artwork", async (id) => {
  const { container } = openContact({ icon: { storageId: id as import("@/convex/_generated/dataModel").Id<"_storage">, url: "/stale.png" }, iconPlacement: "right" })
  expect(container.querySelector('[src="/stale.png"]')).toBeNull()
  if (id === "leaf") expect(screen.getByRole("button", { name: "Right" })).toHaveAttribute("aria-pressed", "true")
  else expect(container.querySelector("img")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Remove" }))
  expect(screen.queryByRole("group", { name: "Position" })).toBeNull()
  expect(container.querySelector("header img")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const row = mocks.save.mock.calls[0][0].nav[0]
  expect(row).not.toHaveProperty("icon")
  expect(row).not.toHaveProperty("iconPlacement")
})

test.each(["Music", "HelpCircle", "AlertCircle", "CheckCircle", "Home", "Unlock"])("D2 opens %s as selected and preserves raw value", async (icon) => {
  openContact({ icon })
  expect(screen.getByRole("button", { name: "Change" })).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Right" }))
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  expect(mocks.save.mock.calls[0][0].nav[0]).toMatchObject({ icon, iconPlacement: "right" })
})

test.each(["light", "dark"])("a site that shows %s only has one header preview", (modes) => {
  site.modes = modes
  try {
    const { container } = openContact()
    const headers = container.querySelectorAll("header")
    expect(headers).toHaveLength(1)
    expect(headers[0].classList.contains("dark")).toBe(modes === "dark")
  } finally {
    site.modes = "both"
  }
})

test("D2 translated preview follows the label without shared controls", async () => {
  const { container } = openContact({ icon: "Mail" })
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  await waitFor(() => expect(container.querySelector("header")).toHaveTextContent("Écrire"))
  expect(container.querySelectorAll("header svg")).toHaveLength(2)
  expect(screen.queryByRole("group", { name: "Position" })).toBeNull()
})

test.each(["retagged", "trashed with live Image alias"])("D2 picker and previews reject %s Media", async (state) => {
  const view = openContact()
  fireEvent.click(screen.getByRole("button", { name: "Choose icon" }))
  const dialog = within(screen.getByRole("dialog"))
  fireEvent.mouseDown(dialog.getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
  fireEvent.click(dialog.getByRole("button", { name: /^leaf PNG/i }))
  fireEvent.click(screen.getByRole("button", { name: "Right" }))
  expect(screen.getByRole("group", { name: "Position" })).toBeInTheDocument()
  expect(view.container.querySelector("header img")).toBeTruthy()
  expect(view.container.querySelector("header.dark [style]")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const [saved] = mocks.save.mock.calls[0][0].nav
  view.unmount()
  // The lookup returns the same row after retagging, or a different surviving alias.
  mocks.file = { ...mocks.file, kind: "image", _id: state === "retagged" ? "file" : "alias" }
  const { container } = openContact(saved)
  expect(container.querySelector("img, header [style], header svg")).toBeNull()
  expect(screen.queryByRole("group", { name: "Position" })).toBeNull()
  expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument()
  expect(container.querySelectorAll("header")).toHaveLength(2)
  for (const header of container.querySelectorAll("header")) expect(header).toHaveTextContent("Contact")
})

test.each([false, true])("D2 panel parent decorates only the destination, populated=%s", (populated) => {
  const { container } = openContact({
    icon: "Mail", iconPlacement: "right",
    panel: { columns: 1, sections: populated ? [{
      id: "group", kind: "linkGroup", links: [{
        id: "child", label: { en: "Child" }, target: { type: "external", url: "/child" },
      }],
    }] : [] },
  })
  expectPlacement(container, "Contact", populated)
})

function expectPlacement(container: HTMLElement, label: string, populated: boolean) {
  expect(container.querySelectorAll("header")).toHaveLength(2)
  for (const header of container.querySelectorAll("header")) {
    const labels = within(header).getAllByText(label)
    expect(labels).toHaveLength(populated ? 2 : 1)
    expect(header.querySelectorAll("svg")).toHaveLength(1)
    expect(labels.at(-1)?.nextElementSibling?.tagName).toBe("svg")
    if (populated) expect(labels[0].querySelector("svg")).toBeNull()
  }
}

test.each([false, true])("D2 dynamic panel follows published cards in both previews, populated=%s", (populated) => {
  const base = mocks.useQuery.getMockImplementation()!
  const source = { pageType: "page", limit: 3 } as const
  mocks.useQuery.mockImplementation((query, args) => {
    if (getFunctionName(query) === "cms/pages:listRecentPublicRelationCards") {
      expect(args).toEqual({ ...source, locale: "en", languageVersion: 7 })
      return populated ? [{ title: "Published" }] : []
    }
    return base(query, args)
  })
  const { container } = openContact({
    icon: "Mail", iconPlacement: "right",
    panel: { columns: 1, sections: [{ id: "recent", kind: "dynamicList", source }] },
  })
  expectPlacement(container, "Contact", populated)
})

test("D2 both previews collapse a group only in the language without a published destination", () => {
  const base = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((query, args) => {
    if (getFunctionName(query) !== "cms/menus:getResolvedForEditor" || args === "skip") return base(query, args)
    const result = base(query, args)
    const child = result.nav[0].panel.sections[0].links[0]
    child.target = { type: "internal", url: args.locale === "en" ? "/child" : undefined }
    return result
  })
  const { container } = openContact({
    icon: "Mail", iconPlacement: "right",
    panel: { columns: 1, sections: [{
      id: "group", kind: "linkGroup", links: [{
        id: "child", label: { en: "Child", fr: "Enfant" },
        target: { type: "internal", pageId: "child" as import("@/convex/_generated/dataModel").Id<"pages"> },
      }],
    }] },
  })
  expectPlacement(container, "Contact", true)
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  expectPlacement(container, "Écrire", false)
})

test("D2 both previews place resolved panel child icons beside their labels", () => {
  const url = "https://test.convex.cloud/api/storage/leaf"
  const base = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((query, args) => {
    const result = base(query, args)
    if (getFunctionName(query) === "cms/menus:getResolvedForEditor" && args !== "skip") {
      result.nav[0].panel.sections[0].links[1].icon = { url }
    }
    return result
  })
  const { container } = openContact({
    panel: { columns: 1, sections: [{
      id: "group", kind: "linkGroup", links: [
        { id: "mail", label: { en: "Email" }, target: { type: "external", url: "/email" },
          icon: "Mail", iconPlacement: "right" },
        { id: "leaf", label: { en: "Nature" }, target: { type: "external", url: "/nature" },
          icon: { storageId: "leaf" as import("@/convex/_generated/dataModel").Id<"_storage"> }, iconPlacement: "left" },
      ],
    }] },
  })
  expect(container.querySelectorAll("header")).toHaveLength(2)
  for (const header of container.querySelectorAll("header")) {
    expect(within(header).getByText("Email").nextElementSibling?.tagName).toBe("svg")
    expect(within(header).getByText("Nature").previousElementSibling?.querySelector("img")).toHaveAttribute("src", url)
  }
})

test("a block of a panel stands below the links in both previews, and a menu without blocks gets no frame", () => {
  const panel = (blocks?: object) => ({
    panel: { columns: 2, sections: [{
      id: "group", kind: "linkGroup" as const,
      links: [{ id: "mail", label: { en: "Email" }, target: { type: "external" as const, url: "/email" } }],
    }], ...blocks },
  }) as Parameters<typeof openContact>[0]
  const plain = openContact(panel())
  expect(plain.container.querySelector("iframe")).toBeNull()
  plain.unmount()
  const { container } = openContact(panel({ blocks: { en: [{ id: "b", type: "rich-text", enabled: true, primary: { body: "" } }] } }))
  const frames = [...container.querySelectorAll("header")].map((header) => ({
    link: within(header).getByText("Email"),
    frame: header.querySelector("iframe")!,
  }))
  expect(frames).toHaveLength(2)
  for (const { link, frame } of frames) {
    expect(frame).toHaveAttribute("src", "/admin/menus/live-frame/en")
    expect(link.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
})

// The News panel of the test site: blocks in English and French, and no address of its own.
const textBlock = (id: string, enabled = true) => ({ id, type: "rich-text", enabled, primary: { body: "" } })
const newsPanel = (fields: object = {}) => ({
  target: undefined,
  panel: { columns: 1, sections: [], blocks: { en: [textBlock("b")], fr: [textBlock("c")] } },
  ...fields,
}) as Parameters<typeof openContact>[0]
const inPreviews = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll("header")].map((header) => within(header).queryAllByText(label).length)

test.each([["hides", /^Disable Rich text/], ["removes", /^Remove Rich text/]])("an owner %s the only block of an item without an address: both previews leave the item out, as the public menu after Save", async (_, button) => {
  const { container } = openContact(newsPanel())
  expect(inPreviews(container, "Contact")).toEqual([1, 1])
  fireEvent.click(screen.getByRole("button", { name: button }))
  await waitFor(() => expect(inPreviews(container, "Contact")).toEqual([0, 0]))
  // The other language has its own block.
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  await waitFor(() => expect(inPreviews(container, "Écrire")).toEqual([1, 1]))
})

test("an item with an address or a link stays in both previews when its only block is hidden", () => {
  const address = openContact(newsPanel({ target: { type: "external", url: "/news" } }))
  fireEvent.click(screen.getByRole("button", { name: /^Disable Rich text/ }))
  expect(inPreviews(address.container, "Contact")).toEqual([1, 1])
  expect(address.container.querySelector("iframe")).toBeNull()
  address.unmount()
  const { container } = openContact(newsPanel({ panel: {
    columns: 1, blocks: { en: [textBlock("b")] },
    sections: [{ id: "group", kind: "linkGroup", links: [{ id: "mail", label: { en: "Email" }, target: { type: "external", url: "/email" } }] }],
  } }))
  fireEvent.click(screen.getByRole("button", { name: /^Disable Rich text/ }))
  expect(inPreviews(container, "Email")).toEqual([1, 1])
})

test("an owner puts links in the place of the only block: both previews show them before Save", () => {
  const { container } = openContact(newsPanel())
  fireEvent.click(screen.getByRole("button", { name: /^Disable Rich text/ }))
  fireEvent.click(screen.getByRole("button", { name: "Add link group — Panel sections" }))
  fireEvent.click(screen.getByRole("button", { name: "Add link" }))
  fireEvent.change(screen.getByPlaceholderText(en.menus.items.buttonLabelPlaceholder), { target: { value: "All news" } })
  // Visitors do not get a link without an address.
  expect(inPreviews(container, "Contact")).toEqual([0, 0])
  fireEvent.mouseDown(screen.getAllByRole("tab", { name: "External link" }).at(-1)!)
  fireEvent.change(screen.getByPlaceholderText(en.menus.link.externalUrlPlaceholder), { target: { value: "/news" } })
  expect(inPreviews(container, "Contact")).toEqual([1, 1])
  expect(inPreviews(container, "All news")).toEqual([1, 1])
})

test("an item that is switched on again shows its block in both previews before Save", () => {
  const { container } = openContact(newsPanel({ isDisabled: true }))
  expect(inPreviews(container, "Contact")).toEqual([0, 0])
  fireEvent.click(screen.getByRole("button", { name: "Disable item" }))
  expect(inPreviews(container, "Contact")).toEqual([1, 1])
  expect(container.querySelectorAll("header iframe")).toHaveLength(2)
})

/** Presses the three ways to lose a panel, answers No, and gives what each question adds. */
async function lostWithPanel(words: typeof en = en) {
  mocks.confirm.mockResolvedValue(false)
  fireEvent.click(screen.getByRole("button", { name: words.menus.navigationItem.delete }))
  fireEvent.click(screen.getByRole("button", { name: words.menus.navigationItem.removePanel }))
  fireEvent.mouseDown(screen.getAllByRole("tab", { name: words.menus.link.none })[0]!)
  const asked = (part: "title" | "description") => [...new Set(mocks.confirm.mock.calls.map(([question]) => question[part]))]
  await waitFor(() => expect(asked("title")).toHaveLength(3))
  return asked("description")
}

test("an owner who deletes an item or its panel is told which languages lose blocks", async () => {
  openContact(newsPanel())
  expect(await lostWithPanel()).toEqual(["Its blocks (English and French) are also deleted when you save the menu."])
})

test("the question names a language whose blocks are not on the screen, in the language of the admin", async () => {
  openContact(newsPanel({ panel: { columns: 1, sections: [], blocks: { fr: [textBlock("c")] } } }), "fr")
  expect(await lostWithPanel(fr as typeof en)).toEqual(["Ses blocs (français) seront aussi supprimés quand vous enregistrez le menu."])
})

test("a site with one language names none, and a panel without blocks adds nothing", async () => {
  mocks.siteConfig = { enabledLocales: ["en"], defaultLocale: "en" }
  const own = openContact(newsPanel({ panel: { columns: 1, sections: [], blocks: { en: [textBlock("b")] } } }))
  expect(await lostWithPanel()).toEqual(["Its blocks are also deleted when you save the menu."])
  own.unmount()
  mocks.confirm.mockClear()
  openContact(newsPanel({ panel: { columns: 1, sections: [] } }))
  expect(await lostWithPanel()).toEqual([undefined])
})

const rename = (value: string) => fireEvent.change(screen.getByPlaceholderText(en.menus.navigationItem.labelPlaceholder), { target: { value } })
const pressSave = () => fireEvent.click(screen.getByRole("button", { name: "Save menu" }))
const sampleLinkText = (id: string) => ({ ...textBlock(id), primary: { body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
  { type: "text", text: "Our shop", marks: [{ type: "link", attrs: { href: "https://example.com/shop" } }] }] }] }) } })

test("Save asks about the warnings of the blocks: Review first saves nothing, Save anyway saves, and the same list is asked once", async () => {
  openContact(newsPanel({ panel: { columns: 1, sections: [], blocks: { en: [stepsBlock(NEW_STEPS_TYPE, [""]), sampleLinkText("b")] } } }))
  rename("Steps")
  mocks.confirm.mockResolvedValueOnce(false)
  pressSave()
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
  expect(mocks.confirm.mock.calls[0]![0]).toEqual({
    title: "Save the menu with warnings?", confirmText: "Save anyway", cancelText: "Review first",
    description: expect.stringMatching(/^[^\n]+: missing icon\.\n[^\n]+ still links to a sample address \(such as example\.com\)\. Replace it with your own link\.$/),
  })
  await waitFor(() => expect(screen.getByRole("button", { name: "Save menu" })).toBeEnabled())
  expect(mocks.save).not.toHaveBeenCalled()
  pressSave()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  rename("Our steps")
  pressSave()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2))
  expect(mocks.confirm).toHaveBeenCalledTimes(2)
})

test("after a save without warnings Save anyway no longer counts: the next sample address is asked about again", async () => {
  openContact(newsPanel({ panel: { columns: 1, sections: [], blocks: { en: [sampleLinkText("b")] } } }))
  const save = async (times: number) => {
    pressSave()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(times))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(times))
  }
  rename("Shop")
  await save(1)
  expect(mocks.confirm).toHaveBeenCalledTimes(1)
  // Nothing that visitors see has a sample address now.
  fireEvent.click(screen.getByRole("button", { name: en.menus.navigationItem.disable }))
  await save(2)
  expect(mocks.confirm).toHaveBeenCalledTimes(1)
  // The server of this test still has the item, so its sample address is back.
  expect(screen.getByRole("button", { name: en.menus.navigationItem.disable })).toHaveAttribute("aria-pressed", "false")
  rename("Our shop")
  await save(3)
  expect(mocks.confirm).toHaveBeenCalledTimes(2)
})

test.each<[string, object]>([
  ["block", { panel: { columns: 1, sections: [], blocks: { en: [{ ...stepsBlock(NEW_STEPS_TYPE, [""]), enabled: false }] } } }],
  ["item", { isDisabled: true, panel: { columns: 1, sections: [], blocks: { en: [stepsBlock(NEW_STEPS_TYPE, [""])] } } }],
])("Save asks nothing about a %s that visitors do not see", async (_, fields) => {
  openContact(newsPanel(fields))
  rename("Steps")
  pressSave()
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1))
  expect(mocks.confirm).not.toHaveBeenCalled()
})

test("the crossed eye of a block means the same as that of its menu item: pressed is hidden", () => {
  openContact({ panel: { columns: 1, sections: [], blocks: { en: [
    { id: "b", type: "rich-text", enabled: true, primary: { body: "" } },
  ] } } } as Parameters<typeof openContact>[0])
  const ofItem = screen.getAllByRole("button", { name: "Disable item" })[0]!
  const ofBlock = screen.getByRole("button", { name: /^Disable Rich text/ })
  const sign = (button: HTMLElement) => button.querySelector("svg")!.getAttribute("class")
  for (const pressed of ["false", "true", "false"]) {
    expect(ofBlock).toHaveAttribute("aria-pressed", pressed)
    expect(sign(ofBlock)).toBe(sign(ofItem))
    fireEvent.click(ofBlock)
  }
})

test("each document that the preview loads gets the blocks, also the one of another language", async () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={en}>
      <MenuBlocksPreview blocks={[]} locale="en" mode="light" columns={2} />
    </NextIntlClientProvider>
  )
  const inside = container.querySelector("iframe")!.contentWindow!
  const send = vi.spyOn(inside, "postMessage")
  for (const times of [1, 2]) {
    fireEvent(window, new MessageEvent("message", {
      source: inside, origin: window.location.origin, data: { source: MENU_BLOCKS_FRAME, ready: true },
    }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(times))
  }
})

test.each([true, false])("D2 hides unpublished French destinations in both previews, panel=%s", (panel) => {
  const base = mocks.useQuery.getMockImplementation()!
  mocks.useQuery.mockImplementation((query, args) => {
    const result = base(query, args)
    if (getFunctionName(query) === "cms/menus:getResolvedForEditor" && args !== "skip") {
      const parent = result.nav[0]
      parent.target = { type: "internal", url: args.locale === "en" ? "/contact" : undefined }
      if (panel) parent.panel.sections[0].links[0].target = { type: "internal", url: "/child" }
    }
    return result
  })
  const { container } = openContact({
    icon: "Mail", iconPlacement: "right",
    target: { type: "internal", pageId: "parent" as import("@/convex/_generated/dataModel").Id<"pages"> },
    panel: panel ? { columns: 1, sections: [{
      id: "group", kind: "linkGroup", links: [{
        id: "child", label: { en: "Child", fr: "Enfant" },
        target: { type: "internal", pageId: "child" as import("@/convex/_generated/dataModel").Id<"pages"> },
      }],
    }] } : undefined,
  })
  expectPlacement(container, "Contact", panel)
  fireEvent.click(screen.getByRole("tab", { name: "FR — Edit Français" }))
  expect(container.querySelectorAll("header")).toHaveLength(2)
  for (const header of container.querySelectorAll("header")) {
    expect(within(header).queryAllByText("Écrire")).toHaveLength(panel ? 1 : 0)
    expect(header.querySelector("svg")).toBeNull()
    if (panel) expect(within(header).getByText("Enfant")).toBeVisible()
  }
})
