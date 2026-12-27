import { fireEvent, screen, waitFor } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import { tellBlockStates } from "@/components/admin/blocks/block-states"
import { DuplicateBlockDialog } from "./duplicate-block-dialog"

const push = vi.hoisted(() => vi.fn())
const read = vi.hoisted(() => vi.fn())
const live = {}
vi.mock("@/app/(core)/admin/(authenticated)/blocks/state-actions", () => ({ readBlockStatesAction: read }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/admin/blocks/example" }))
vi.mock("@/components/admin/use-resilient-query", () => ({ useResilientQuery: () => ({ data: live }) }))

test.each(["en", "fr"] as const)("keyboard dialog, focus return, localized refusals and one submission (%s)", async locale => {
  const fr = locale === "fr"
  const action = vi.fn().mockResolvedValueOnce({ reason: "taken" })
    .mockResolvedValueOnce({ type: "second-copy" })
  push.mockClear()
  render(<DuplicateBlockDialog capability={{ action, type: "example", revision: "saved" }} disabled={false} />, { locale })
  const trigger = screen.getByRole("button", { name: fr ? "Dupliquer" : "Duplicate" })
  const open = async () => {
    trigger.focus()
    fireEvent.click(trigger)
    const input = await screen.findByRole("textbox", { name: fr ? "Nom du bloc" : "Block name" })
    await waitFor(() => expect(input).toHaveFocus())
    expect(input).toHaveValue("")
    return input
  }
  const first = await open()
  fireEvent.change(first, { target: { value: "Unused" } })
  fireEvent.keyDown(first, { key: "Escape" })
  await waitFor(() => expect(trigger).toHaveFocus())
  await open()
  const cancel = screen.getByRole("button", { name: fr ? "Annuler" : "Cancel" })
  cancel.focus()
  fireEvent.keyDown(cancel, { key: "Tab" })
  fireEvent.click(cancel)
  await waitFor(() => expect(trigger).toHaveFocus())
  const input = await open()
  const confirm = screen.getByRole("button", { name: fr ? "Dupliquer le bloc" : "Duplicate block" })
  confirm.focus()
  fireEvent.keyDown(confirm, { key: "Tab" })
  expect(input).toHaveFocus()
  fireEvent.click(confirm)
  expect(screen.getByRole("alert")).toHaveTextContent(fr ? "Saisissez un nom de bloc." : "Enter a block name.")
  expect(action).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: " Existing " } })
  fireEvent.click(confirm)
  expect(await screen.findByRole("alert")).toHaveTextContent(fr ? "Ce nom existe déjà" : "This name is already used")
  expect(input).toHaveFocus()
  expect(input).toHaveAttribute("aria-invalid", "true")
  expect(push).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: " Second copy " } })
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.submit(input.closest("form")!)
  fireEvent.submit(input.closest("form")!)
  await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/admin/blocks/second-copy?created=1"))
  expect(action.mock.calls).toEqual([["Existing"], ["Second copy"]])
})

test("a block that Convex does not have yet: the sentence follows its state while the dialog is open", async () => {
  vi.stubEnv("NODE_ENV", "development")
  const { ready } = en.blocks
  const is = (state?: string) => read.mockResolvedValue({ states: state ? { example: state } : {}, writing: null, away: false })
  const alert = (words: string) => waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(words))
  is("waiting")
  render(<DuplicateBlockDialog capability={{ action: vi.fn(async () => ({ reason: "unconfirmed" as const })), type: "example", revision: "saved" }} disabled={false} />)
  fireEvent.click(screen.getByRole("button", { name: "Duplicate" }))
  const input = await screen.findByRole("textbox")
  // Nothing is asked before there is something to say.
  expect(read).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "Second copy" } })
  fireEvent.click(screen.getByRole("button", { name: "Duplicate block" }))
  await alert(ready.waiting)
  // Refused: a reload opens nothing.
  expect(sessionStorage).toHaveLength(0)
  for (const [state, words] of [["failed", ready.failed], ["waiting", ready.waiting], [undefined, ready.failed]] as const) {
    is(state)
    tellBlockStates()
    await alert(words)
  }
  is("ready")
  tellBlockStates()
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  expect(input).toHaveAttribute("aria-invalid", "false")
  expect(input).toHaveValue("Second copy")
  vi.unstubAllEnvs()
})
