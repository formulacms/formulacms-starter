import { render } from "@/test-utils/admin-i18n"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { ADMISSION_CAUSES } from "@/lib/blocks/authoring/admission-feedback"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { BlockCardActions } from "./block-card-actions"
import type { BlockLifecycleSummary } from "./block-use-pages"

const mocks = vi.hoisted(() => ({
  use: undefined as unknown,
  refresh: vi.fn(),
  rename: vi.fn(),
  archive: vi.fn(),
  renewLogin: vi.fn(),
  startDeletion: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock("convex/react", () => ({ useQueries: () => ({ use: mocks.use }) }))
vi.mock("@/app/(core)/admin/(authenticated)/blocks/actions", () => ({
  renameBlockAction: mocks.rename,
  setBlockArchivedAction: mocks.archive,
  setStarterShippedAction: vi.fn(),
}))
vi.mock("@/lib/auth/renew-login", () => ({ renewLogin: mocks.renewLogin }))
vi.mock("@/components/providers/deletion-overlay-provider", () => ({
  useBlockDeletion: () => ({ startDeletion: mocks.startDeletion }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success, error: mocks.error } }))

const unused: BlockLifecycleSummary = {
  archived: false,
  complete: true,
  hasHistory: false,
  pageCount: 0,
  deletedPageCount: 0,
  menus: [],
  usageCount: 0,
  pages: [],
}
const used: BlockLifecycleSummary = {
  ...unused,
  pageCount: 1,
  usageCount: 1,
  pages: [
    {
      pageId: "p1" as Id<"pages">,
      title: "Accueil",
      slug: "accueil",
      locales: ["fr"],
      count: 1,
      deleted: false,
      uses: [{ locale: "fr", status: "draft", count: 1 }],
    },
  ],
}

function show(props: Partial<Parameters<typeof BlockCardActions>[0]> = {}, locale: "en" | "fr" = "en") {
  const ui = (
    <ConfirmProvider>
      <BlockCardActions type="quote" label="Quote" archived={false} canManage canDelete canShip={false} shipped={false} {...props} />
    </ConfirmProvider>
  )
  const view = render(ui, { locale })
  return { ...view, again: () => view.rerender(ui) }
}
const menu = () => screen.getByRole("button", { name: /^Actions (for|pour) Quote$/ })
async function choose(name: string) {
  fireEvent.keyDown(menu(), { key: "Enter" })
  fireEvent.click(await screen.findByRole("menuitem", { name }))
}
const button = (name: string) => screen.getByRole("button", { name })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.use = unused
  mocks.archive.mockResolvedValue({ status: "done" })
})

describe("the actions of a card", () => {
  it.each([
    ["a custom block", true, ["Rename", "Archive", "Delete"]],
    ["a block of FormulaCMS", false, ["Rename", "Archive"]],
  ])("an active card of %s has its actions in one menu", async (_case, canDelete, names) => {
    show({ canDelete })
    expect(screen.getAllByRole("button")).toEqual([menu()])
    fireEvent.keyDown(menu(), { key: "Enter" })
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(names)
  })

  it.each([
    [true, ["Restore", "Delete"]],
    [false, ["Restore"]],
  ])("an archived card has buttons and no menu (delete: %s)", (canDelete, names) => {
    show({ archived: true, canDelete })
    expect(screen.getAllByRole("button").map((item) => item.textContent)).toEqual(names)
  })
})

describe("rename", () => {
  it("has one name field, saves it and gives the focus back to the menu", async () => {
    mocks.rename.mockResolvedValue({ label: "Citation" })
    show()
    await choose("Rename")
    const fields = await screen.findAllByRole("textbox")
    expect(fields).toHaveLength(1)
    expect(fields[0]).toHaveValue("Quote")
    fireEvent.change(fields[0]!, { target: { value: "Citation" } })
    fireEvent.click(button("Rename"))
    await waitFor(() => expect(mocks.rename).toHaveBeenCalledExactlyOnceWith({ type: "quote", label: "Citation" }))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
    await waitFor(() => expect(menu()).toHaveFocus())
  })

  // Rename explains the definition defect through one toast.
  it.each(["en", "fr"] as const)("says in %s why the block has a definition that refuses it", async (locale) => {
    const messages = locale === "fr" ? fr : en
    const [[cause, rule]] = Object.entries(ADMISSION_CAUSES) as [[keyof typeof en.blocks.admission, string]]
    mocks.rename.mockResolvedValue({ status: "refused", reason: "admission", rule, cause })
    show({}, locale)
    await choose(messages.blocks.lifecycle.rename)
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Citation" } })
    fireEvent.click(button(messages.blocks.lifecycle.rename))
    await waitFor(() => expect(mocks.error).toHaveBeenCalledExactlyOnceWith(`${messages.blocks.admission.rename} ${messages.blocks.admission[cause]}`))
    expect(mocks.success).not.toHaveBeenCalled()
  })
})

describe("archive and delete", () => {
  it.each([
    ["en", "Archive", "Archive Quote?", "Archive", "Please remove the existing instances of this block from these pages."],
    ["en", "Delete", "Delete Quote (quote)?", "Delete Block Type", "Please remove the existing instances of this block from these pages."],
    ["fr", "Archiver", "Archiver Quote ?", "Archiver", "Veuillez retirer ce bloc de ces pages."],
    ["fr", "Supprimer", undefined, undefined, "Veuillez retirer ce bloc de ces pages."],
  ] as const)("%s: %s of a used block shows one line and the pages, and refuses", async (locale, item, title, confirm, sentence) => {
    mocks.use = used
    show({}, locale)
    await choose(item)
    const dialog = await screen.findByRole("dialog")
    if (title) expect(dialog).toHaveAccessibleName(title)
    expect(dialog).toHaveAccessibleDescription(sentence)
    expect(screen.getByRole("link", { name: /Accueil/ })).toHaveAttribute("href", "/admin/pages/p1")
    const [, last] = screen.getAllByRole("button")
    expect(last).toBeDisabled()
    if (confirm) expect(last).toHaveTextContent(confirm)
  })

  it.each([
    ["en", "Delete", "menu", "Please remove the existing instances of this block from these menus.", "Main navigation, News, French"],
    ["en", "Archive", "page and menu", "Please remove the existing instances of this block from these pages and menus.", "Main navigation, News, French"],
    ["fr", "Supprimer", "menu", "Veuillez retirer ce bloc de ces menus.", "Navigation principale, News, français"],
    ["fr", "Archiver", "page and menu", "Veuillez retirer ce bloc de ces pages et de ces menus.", "Navigation principale, News, français"],
  ] as const)("%s: %s of a block that a %s uses names the menu and the item, and refuses", async (locale, item, where, sentence, title) => {
    mocks.use = {
      ...(where === "menu" ? unused : used),
      usageCount: 1,
      menus: [{ menuId: "m1" as Id<"menus">, slug: "primary", itemId: "news", item: "News", uses: [{ locale: "fr", status: "published", count: 1 }] }],
    }
    show({}, locale)
    await choose(item)
    expect(await screen.findByRole("dialog")).toHaveAccessibleDescription(sentence)
    const rows = screen.getAllByRole("link")
    expect(rows).toHaveLength(where === "menu" ? 1 : 2)
    expect(rows.at(-1)).toHaveAttribute("href", "/admin/menus/primary")
    expect(rows.at(-1)).toHaveTextContent(title)
    expect(screen.getAllByRole("button").at(-1)).toBeDisabled()
  })

  it("an unused block: Delete asks once, says one sentence and needs no archive step", async () => {
    show()
    await choose("Delete")
    expect(await screen.findByRole("dialog")).toHaveAccessibleDescription("This cannot be undone.")
    fireEvent.click(button("Delete Block Type"))
    expect(mocks.startDeletion).toHaveBeenCalledExactlyOnceWith({ type: "quote", label: "Quote" })
    expect(mocks.archive).not.toHaveBeenCalled()
  })

  it("an unused block: Archive has no explaining sentence and renews the login first", async () => {
    show()
    await choose("Archive")
    expect(await screen.findByRole("dialog")).not.toHaveAccessibleDescription()
    fireEvent.click(button("Archive"))
    await waitFor(() => expect(mocks.archive).toHaveBeenCalledExactlyOnceWith({ type: "quote", archived: true }))
    expect(mocks.renewLogin).toHaveBeenCalledBefore(mocks.archive)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(mocks.success).toHaveBeenCalledOnce()
  })

  it("a page takes the block between the look and the click: the dialog stays and lists it", async () => {
    mocks.archive.mockImplementation(async () => {
      mocks.use = used
      return { status: "blocked" }
    })
    show()
    await choose("Archive")
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }))
    expect(await screen.findByRole("link", { name: /Accueil/ })).toBeInTheDocument()
    expect(button("Archive")).toBeDisabled()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  it.each([
    ["the answer is not there yet", undefined, ""],
    ["the check is not complete", { ...unused, complete: false }, "The check of where this Block Type is used could not finish."],
    ["Convex answers with an error", new Error("raw"), en.blocks.lifecycle.unavailable],
  ])("stays off while %s", async (_case, use, sentence) => {
    mocks.use = use
    show()
    await choose("Delete")
    const dialog = await screen.findByRole("dialog")
    expect(button("Delete Block Type")).toBeDisabled()
    if (sentence) expect(dialog).toHaveAccessibleDescription(sentence)
    else expect(dialog).not.toHaveAccessibleDescription()
  })

  it("Cancel gives the focus back to the menu", async () => {
    show()
    await choose("Delete")
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(menu()).toHaveFocus())
  })

  it("restores without a question", async () => {
    show({ archived: true })
    fireEvent.click(button("Restore"))
    await waitFor(() => expect(mocks.archive).toHaveBeenCalledExactlyOnceWith({ type: "quote", archived: false }))
  })
})
