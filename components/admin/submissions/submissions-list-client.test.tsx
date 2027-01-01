import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { AdminI18nProvider, LONG_SENDER_NAME, render } from "@/test-utils/admin-i18n"
import SubmissionDetailPage from "@/app/(core)/admin/(authenticated)/submissions/[id]/page"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { SubmissionsListClient } from "./submissions-list-client"
import { NotificationActions, NotificationDetails } from "./notification-actions"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { NOT_SENT_REASON } from "@/lib/forms/not-sent-reason"

const mocks = vi.hoisted(() => ({
  usePaginatedQuery: vi.fn(),
  sendAgain: vi.fn(), remove: vi.fn(), toast: vi.fn(), refresh: vi.fn(), replace: vi.fn(),
  live: undefined as Record<string, unknown> | undefined,
  forms: undefined as { form: string; name: string | null; deleted: boolean }[] | undefined,
  owner: { ownerId: "owner" } as { ownerId: string } | null,
  locale: "en" as "en" | "fr",
  detail: null as Record<string, unknown> | null,

}))

vi.mock("convex/react", () => ({
  usePaginatedQuery: mocks.usePaginatedQuery,
  useQuery: (ref: unknown, args: unknown) => args === "skip" ? undefined : getFunctionName(ref as Parameters<typeof getFunctionName>[0]) === "cms/owner:getOwnerSession" ? mocks.owner
    : getFunctionName(ref as Parameters<typeof getFunctionName>[0]) === "cms/formSubmissions:listFormsForAdmin" ? mocks.forms : mocks.live,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref) === "cms/formSubmissions:remove" ? mocks.remove : mocks.sendAgain,

}))

vi.mock("@/lib/toast", () => ({ toast: { success: mocks.toast } }))

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }), notFound: () => { throw new Error("not-found") } }))
vi.mock("next/server", () => ({ connection: async () => undefined }))
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl")
  return {
    getLocale: async () => mocks.locale,
    getTranslations: async (namespace: "submissionsRoute") =>
      createTranslator({ locale: mocks.locale, messages: mocks.locale === "fr" ? fr : en, namespace }),
  }
})
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: async (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "cms/modules:effective") return { modules: [{ id: "inbox", outcome: "on" }] }
    if (name === "cms/settings:getSiteConfig") return { defaultLocale: "en" }
    if (name === "cms/formSubmissions:getForAdmin") return mocks.detail
    throw new Error(`Unexpected server query: ${name}`)
  },
}))

const row = (id: string, notifyStatus: string, notifyError?: string, readAt?: number) => ({
  _id: id, createdAt: Date.UTC(2026, 10, 26, 15, 0), readAt, notifyStatus, notifyError,
  form: "contact", formName: null, senderEmail: `${id}@example.test`, start: `Visitor ${id} · Hello, I would like a quote.`,
})

/** Drops the stacked date and email status copy that the From cell shows below `xl`. */
const columnOnly = (elements: HTMLElement[]) => elements.filter((element) => !element.closest(".xl\\:hidden"))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.owner = { ownerId: "owner" }
  mocks.live = undefined
  mocks.forms = undefined
  mocks.sendAgain.mockResolvedValue({ status: "queued" })
  mocks.remove.mockResolvedValue(null)
  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(),
    results: [],
    status: "Exhausted",
  })
})

/** An entry of the form of a pasted section, as the list gets it. */
const formRow = (id: string, more: object = {}) => ({
  _id: id, createdAt: Date.UTC(2026, 10, 26, 15, 0), notifyStatus: "sent", form: "form-quote", formName: "Quote",
  senderEmail: "ada@example.test", sourceLocale: "fr", start: "Ada · I need\na quote", ...more,
})

test.each([["en", en], ["fr", fr]] as const)("the entries of a pasted form stand between the old messages (%s)", (locale, messages) => {
  const m = messages.submissionsRoute
  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(), status: "Exhausted", results: [formRow("a"), row("b", "sent"), formRow("c", { senderEmail: undefined, notifyStatus: undefined })],
  })
  render(<SubmissionsListClient />, { locale })
  const [first, second, third] = screen.getAllByRole("row").slice(1).map((one) => within(one))
  expect(first!.getByRole("link", { name: /^Quote\s*ada@example\.test$/ })).toHaveAttribute("href", "/admin/submissions/a")
  // The start of the answers also stands under the sender, because the Message column hides below `2xl`.
  expect(first!.getAllByText("Ada · I need a quote")).toHaveLength(2)
  expect(second!.getByRole("link", { name: new RegExp(`^${m.filter.contactForm}\\s*b@example\\.test$`) })).toBeInTheDocument()
  expect(second!.getAllByText("Visitor b · Hello, I would like a quote.")).toHaveLength(2)
  expect(third!.getByText(m.noSender)).toBeInTheDocument()
  // Stored before these forms sent email: not sent, no fault, and it can be sent now.
  expect(columnOnly(third!.getAllByText(m.status.failed))).toHaveLength(1)
  expect(third!.queryByText(m.reason.other)).toBeNull()
  expect(third!.getByRole("button", { name: m.actions.sendAgain })).toBeEnabled()
})

test.each([["en", en], ["fr", fr]] as const)("the Inbox asks for one form, one status and one address together (%s)", async (locale, messages) => {
  const m = messages.submissionsRoute, asked = () => mocks.usePaginatedQuery.mock.lastCall?.[1]
  mocks.forms = [{ form: "form-gone", name: "Quote", deleted: true }, { form: "form-quote", name: "Quote", deleted: false }, { form: "contact", name: null, deleted: false }]
  render(<SubmissionsListClient />, { locale })
  expect(asked()).toEqual({ status: "all" })
  const filter = screen.getByRole("combobox", { name: m.filter.formLabel })
  const labels = [...filter.querySelectorAll("option")].map((option) => [option.value, option.textContent])
  expect(labels[0]).toEqual(["", m.filter.allForms])
  expect(Object.fromEntries(labels)).toMatchObject({ contact: m.filter.contactForm, "form-quote": "Quote", "form-gone": m.filter.deletedForm.replace("{name}", "Quote") })
  fireEvent.change(filter, { target: { value: "form-quote" } })
  fireEvent.change(screen.getByRole("combobox", { name: m.filter.label }), { target: { value: "unread" } })
  expect(asked()).toEqual({ status: "unread", form: "form-quote" })
  expect(screen.getByText(m.noMatch)).toBeInTheDocument()
  fireEvent.change(screen.getByRole("searchbox", { name: m.search.label }), { target: { value: " ADA@example.test " } })
  await waitFor(() => expect(asked()).toEqual({ status: "unread", form: "form-quote", email: "ADA@example.test" }))
  expect(screen.getByText(m.search.empty)).toBeInTheDocument()
})

test("a page without a hit is not an empty Inbox, and a form whose last message is deleted leaves the filter", () => {
  mocks.forms = [{ form: "form-quote", name: "Quote", deleted: false }]
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "CanLoadMore", results: [] })
  const { rerender } = render(<SubmissionsListClient />)
  expect(screen.queryByText(en.submissionsRoute.empty)).toBeNull()
  expect(screen.getByRole("button", { name: en.submissionsRoute.loadMore })).toBeEnabled()
  fireEvent.change(screen.getByRole("combobox", { name: "Filter by form" }), { target: { value: "form-quote" } })
  mocks.forms = []
  rerender(<SubmissionsListClient />)
  expect(mocks.usePaginatedQuery.mock.lastCall?.[1]).toEqual({ status: "all" })
})

test("names the status filter and keeps it keyboard-focusable", () => {
  render(<SubmissionsListClient />)

  const filter = screen.getByRole("combobox", { name: "Filter by status" })
  filter.focus()
  expect(filter).toHaveFocus()

  fireEvent.change(filter, { target: { value: "unread" } })
  expect(filter).toHaveValue("unread")
})

test.each([["en", en], ["fr", fr]] as const)("the Inbox list speaks %s, with a reason and a fix for every unsent email", (locale, messages) => {
  const m = messages.submissionsRoute
  const { unmount } = render(<SubmissionsListClient />, { locale })
  expect(screen.getByText(m.empty)).toBeInTheDocument()
  expect(screen.queryByText(/contact-form block/)).toBeNull()
  unmount()

  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(),
    status: "Exhausted",
    results: [row("a", "failed", "email_not_configured"), row("b", "sent", undefined, 1), row("c", "failed", "something_new"), row("d", "pending")],
  })
  const view = render(<SubmissionsListClient />, { locale })
  for (const header of Object.values(m.columns)) expect(screen.getByRole("columnheader", { name: header })).toBeInTheDocument()
  const filter = screen.getByRole("combobox", { name: m.filter.label })
  expect([...filter.querySelectorAll("option")].map((option) => option.textContent)).toEqual([m.filter.all, m.filter.unread, m.filter.failed])
  const table = within(screen.getByRole("table"))
  expect(columnOnly(table.getAllByText(m.reason.emailNotConfigured))).toHaveLength(1)
  expect(columnOnly(table.getAllByText(m.reason.other))).toHaveLength(1)
  expect(columnOnly(table.getAllByText(m.status.failed))).toHaveLength(2)
  expect(columnOnly(table.getAllByText(m.status.sent))).toHaveLength(1)
  expect(columnOnly(table.getAllByText(m.status.pending))).toHaveLength(1)
  expect(table.getAllByText(m.new)).toHaveLength(3)
  expect(view.container.textContent).not.toMatch(/email_not_configured|something_new|\bfailed\b/)
  // The red tinted badge measured 4:1; every status badge uses a neutral variant.
  expect(view.container.querySelector('[data-variant="destructive"]')).toBeNull()
})

test.each([["en", en], ["fr", fr]] as const)("every stored not-sent code has a plain %s line", (_locale, messages) => {
  for (const key of new Set(Object.values(NOT_SENT_REASON))) {
    expect(messages.submissionsRoute.reason[key]).toMatch(/\.$/)
  }
})

test.each([["en", en], ["fr", fr]] as const)("the %s Inbox shows module-off recovery for both stop reasons", (locale, messages) => {
  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(), status: "Exhausted",
    results: [row("provider", "failed", "provider_off"), row("email", "failed", "email_off")],
  })
  render(<SubmissionsListClient />, { locale })
  expect(columnOnly(screen.getAllByText(messages.submissionsRoute.reason.providerOff))).toHaveLength(1)
  expect(columnOnly(screen.getAllByText(messages.submissionsRoute.reason.emailOff))).toHaveLength(1)
  expect(screen.queryByText(messages.submissionsRoute.reason.other)).not.toBeInTheDocument()
})


test.each([["en", en], ["fr", fr]] as const)("the %s Inbox table has a named keyboard-scrollable region", (locale, messages) => {
  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(), status: "Exhausted", results: [row("a", "sent")],
  })
  render(<SubmissionsListClient />, { locale })
  const region = screen.getByRole("region", { name: messages.submissionsRoute.title })
  expect(region).toHaveClass("overflow-x-auto")
  expect(region).not.toHaveClass("overflow-hidden")
  expect(region).toHaveAttribute("tabindex", "0")
  region.focus()
  expect(region).toHaveFocus()
  for (const name of [messages.submissionsRoute.columns.status, messages.submissionsRoute.columns.read]) {
    expect(within(region).getByRole("columnheader", { name })).toBeInTheDocument()
  }
})

// Owner, 2026-11-28: in a ~614 px window the Read column and Delete were cut
// off. jsdom has no layout, so this pins the responsive classes. The sidebar
// takes 240 px from `md`, so the From column gets at least 180 px only when
// rows stay stacked (From + Read) below `xl`. Date and Email status show from
// `xl` and are copied under the sender below it; Message shows from `2xl`;
// Read never hides.
const LONG_EMAIL = "alexandria.montgomery.wellington@internationalcommunicationsgroup.example"

test.each([["en", en], ["fr", fr]] as const)("the %s Inbox keeps Read and Delete visible in narrow windows", (locale, messages) => {
  const m = messages.submissionsRoute
  mocks.usePaginatedQuery.mockReturnValue({
    loadMore: vi.fn(), status: "Exhausted",
    results: [{ ...row("a", "failed", "email_not_configured"), form: "form-long", formName: LONG_SENDER_NAME, senderEmail: LONG_EMAIL }],
  })
  render(<SubmissionsListClient />, { locale })
  const header = (name: string) => screen.getByRole("columnheader", { name })
  const [date, from, message, status, read] = within(screen.getAllByRole("row")[1]!).getAllByRole("cell")
  expect(header(m.columns.message)).toHaveClass("hidden", "2xl:table-cell")
  expect(message).toHaveClass("hidden", "2xl:table-cell")
  for (const [name, cell] of [[m.columns.date, date], [m.columns.status, status]] as const) {
    expect(header(name)).toHaveClass("hidden", "xl:table-cell")
    expect(cell).toHaveClass("hidden", "xl:table-cell")
  }
  expect(from).toHaveTextContent(LONG_SENDER_NAME)
  // The email and the name may break anywhere at every width when space runs
  // out (an address or a one-word surname has no break); word breaks still win.
  const anywhere = /overflow-wrap:anywhere/
  expect(from!.className).not.toMatch(anywhere)
  for (const line of [within(from!).getByText(LONG_EMAIL), within(from!).getByText(LONG_SENDER_NAME)]) {
    expect(line.className.split(/\s+/).filter((name) => anywhere.test(name))).toEqual(["[overflow-wrap:anywhere]"])
  }
  const phoneDate = within(from!).getByRole("link", { name: date!.textContent! })
  expect(phoneDate).toHaveAttribute("href", "/admin/submissions/a")
  const phone = phoneDate.closest<HTMLElement>(".xl\\:hidden")!
  expect(from).toContainElement(phone)
  expect(within(phone).getByText(m.status.failed)).toBeInTheDocument()
  expect(within(phone).getByText(m.reason.emailNotConfigured)).toBeInTheDocument()
  const anyHidden = /(^|\s)([a-z0-9-]+:)*hidden(\s|$)/
  for (const element of [header(m.columns.from), header(m.columns.read), from!, read!]) {
    expect(element.className).not.toMatch(anyHidden)
  }
  expect(within(read!).getByText(m.new)).toBeInTheDocument()
  expect(within(read!).getByRole("button", { name: m.actions.sendAgain })).toBeInTheDocument()
  expect(within(read!).getByRole("button", { name: m.actions.delete })).toBeInTheDocument()
})

const failedRow = { _id: "message-1" as Id<"formSubmissions">, notifyStatus: "failed" as const, notifyResendCount: 0 }

test.each([["en", en], ["fr", fr]] as const)("%s Send again locks double clicks and announces queueing", async (locale, messages) => {
  let finish!: (value: { status: string }) => void
  mocks.sendAgain.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  render(<NotificationActions submission={failedRow} />, { locale })
  const button = screen.getByRole("button", { name: messages.submissionsRoute.actions.sendAgain })
  fireEvent.click(button)
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(mocks.sendAgain).toHaveBeenCalledTimes(1)
  expect(mocks.sendAgain).toHaveBeenCalledWith({ id: "message-1", expectedResendCount: 0 })
  await act(async () => finish({ status: "queued" }))
  expect(screen.getByRole("status")).toHaveTextContent(messages.submissionsRoute.actions.queued)
  expect(screen.getByRole("button", { name: messages.submissionsRoute.actions.sendAgain })).toBeDisabled()
})

test.each([["en", en], ["fr", fr]] as const)("%s Send again shows the server's specific module-off fix", async (locale, messages) => {
  mocks.sendAgain.mockResolvedValue({ status: "blocked", reason: "provider_off" })
  render(<NotificationActions submission={failedRow} />, { locale })
  fireEvent.click(screen.getByRole("button", { name: messages.submissionsRoute.actions.sendAgain }))
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(messages.submissionsRoute.reason.providerOff))
})

test("Send again appears only for unsent/unknown messages and only for the owner", () => {
  const view = render(<NotificationActions submission={{ ...failedRow, notifyStatus: "pending" }} />)
  expect(screen.queryByRole("button", { name: en.submissionsRoute.actions.sendAgain })).toBeNull()
  view.rerender(<NotificationActions submission={{ ...failedRow, notifyStatus: "sent" }} />)
  expect(screen.queryByRole("button", { name: en.submissionsRoute.actions.sendAgain })).toBeNull()
  view.rerender(<NotificationActions submission={{ ...failedRow, notifyError: "delivery_unknown" }} />)
  expect(screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })).toBeEnabled()
  mocks.owner = null
  view.rerender(<NotificationActions submission={failedRow} />)
  expect(screen.queryByRole("button")).toBeNull()
})


test.each([["en", en], ["fr", fr]] as const)("%s delete asks for confirmation and Cancel restores trigger focus", async (locale, messages) => {
  render(<NotificationActions submission={failedRow} />, { locale })
  const trigger = screen.getByRole("button", { name: messages.submissionsRoute.actions.delete })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole("alertdialog", { name: messages.submissionsRoute.actions.deleteTitle })
  expect(within(dialog).getByText(messages.submissionsRoute.actions.deleteDescription)).toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole("button", { name: messages.submissionsRoute.actions.cancel }))
  expect(mocks.remove).not.toHaveBeenCalled()
  await waitFor(() => expect(trigger).toHaveFocus())
})

test.each([["en", en], ["fr", fr]] as const)("%s confirm locks duplicate deletes and restores focus to the Inbox filter", async (locale, messages) => {
  let finish!: (value: null) => void
  mocks.remove.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [row("a", "failed")] })
  const view = render(<SubmissionsListClient />, { locale })
  fireEvent.click(screen.getByRole("button", { name: messages.submissionsRoute.actions.delete }))
  const confirm = screen.getByRole("button", { name: messages.submissionsRoute.actions.deleteConfirm })
  fireEvent.click(confirm)
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(mocks.remove).toHaveBeenCalledTimes(1)
  expect(mocks.remove).toHaveBeenCalledWith({ id: "a" })
  // Reactive removal may arrive before the mutation promise resolves.
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [] })
  view.rerender(<SubmissionsListClient />)
  await act(async () => finish(null))
  await waitFor(() => expect(screen.getByRole("combobox", { name: messages.submissionsRoute.filter.label })).toHaveFocus())
  expect(screen.queryByRole("button", { name: messages.submissionsRoute.actions.delete })).toBeNull()
  expect(mocks.toast).toHaveBeenCalledWith(messages.submissionsRoute.actions.deleted)
})

test("failed deletion stays in the confirm dialog with a recovery line", async () => {
  mocks.remove.mockRejectedValue(new Error("test refusal"))
  render(<NotificationActions submission={failedRow} />)
  fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.delete }))
  fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.deleteConfirm }))
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(en.submissionsRoute.actions.deleteFailed))
  expect(screen.getByRole("alertdialog")).toBeInTheDocument()
})

test("detail deletion returns to the Inbox", async () => {
  render(<NotificationActions submission={failedRow} detail />)
  fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.delete }))
  fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.deleteConfirm }))
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/admin/submissions"))
})

test.each([["en", "Delivery unknown"], ["fr", "Livraison incertaine"]] as const)("%s Inbox distinguishes unknown delivery from not sent", (locale, label) => {
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [row("uncertain", "failed", "delivery_unknown")] })
  render(<SubmissionsListClient />, { locale })
  expect(columnOnly(screen.getAllByText(label))).toHaveLength(1)
})


test("detail email fields follow reactive completion rather than the page's old snapshot", () => {
  const submission = { ...failedRow, notifyStatus: "pending" as const, notifyAttempts: 0 }
  const view = render(<dl><NotificationDetails submission={submission} /></dl>)
  expect(screen.getByText(en.submissionsRoute.status.pending)).toBeInTheDocument()
  mocks.live = { ...submission, notifyStatus: "sent", notifyAttempts: 2, notifiedAt: Date.UTC(2026, 10, 27, 12) }
  view.rerender(<dl><NotificationDetails submission={submission} /></dl>)
  expect(screen.getByText(en.submissionsRoute.status.sent)).toBeInTheDocument()
  expect(screen.getByText("2")).toBeInTheDocument()
  expect(screen.getByText(en.submissionsRoute.detail.notifiedAt)).toBeInTheDocument()
  expect(screen.queryByText(en.submissionsRoute.status.pending)).toBeNull()
})

afterEach(() => { vi.useRealTimers() })

// Completion may be faster than the second click, including removal by the failed filter.
test.each([
  ["list", "provider_rejected"], ["list", "delivery_unknown"],
  ["detail", "provider_rejected"], ["detail", "delivery_unknown"],
  ["failed-filter", "provider_rejected"], ["failed-filter", "delivery_unknown"],
] as const)("%s Send again keeps one gesture locked across a fast %s generation", async (consumer, reason) => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 10, 27, 12)
  vi.setSystemTime(now)
  const initial = { ...row("gesture", "failed"), notifyResendCount: 0 }
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [initial] })
  const element = () => consumer === "detail"
    ? <NotificationActions submission={{ ...failedRow, _id: "gesture" as Id<"formSubmissions"> }} detail />
    : <SubmissionsListClient />
  const view = render(element())
  if (consumer === "failed-filter") fireEvent.change(screen.getByRole("combobox", { name: "Filter by status" }), { target: { value: "failed" } })
  const sendButton = () => screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })
  await act(async () => { fireEvent.click(sendButton(), { detail: 1 }) })
  if (consumer === "failed-filter") {
    mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [] })
    view.rerender(element())
    expect(screen.queryByRole("button", { name: en.submissionsRoute.actions.sendAgain })).toBeNull()
  }
  const completed = { ...initial, notifyStatus: "failed" as const, notifyError: reason, notifyResendCount: 1 }
  if (consumer === "detail") mocks.live = completed
  else mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [completed] })
  view.rerender(element())
  // Reviewers' exact order: generation 1 / failed is visible BEFORE click two.
  await act(async () => { fireEvent.click(sendButton(), { detail: 2 }) })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(1)
  expect(sendButton()).toBeDisabled()
  await act(async () => { vi.advanceTimersByTime(2_999) })
  expect(sendButton()).toBeDisabled()
  await act(async () => { vi.advanceTimersByTime(1) })
  expect(sendButton()).toBeEnabled()
  // A delayed continuation of the same pointer gesture still cannot rearm it.
  await act(async () => { fireEvent.click(sendButton(), { detail: 2 }) })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent.click(sendButton(), { detail: 1 }) })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(2)
  expect(mocks.sendAgain).toHaveBeenLastCalledWith({ id: "gesture", expectedResendCount: 1 })
})

test("Send again waits for its queued generation even after the gesture window", async () => {
  vi.useFakeTimers()
  const view = render(<NotificationActions submission={failedRow} />)
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })) })
  await act(async () => { vi.advanceTimersByTime(3_000) })
  const button = screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(mocks.sendAgain).toHaveBeenCalledTimes(1)
  view.rerender(<NotificationActions submission={{ ...failedRow, notifyResendCount: 1 }} />)
  expect(screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })).toBeEnabled()
})

test.each(["blocked", "error"] as const)("Send again recovers after a %s queue request and permits keyboard activation", async (outcome) => {
  if (outcome === "blocked") mocks.sendAgain.mockResolvedValueOnce({ status: "blocked", reason: "provider_off" })
  else mocks.sendAgain.mockRejectedValueOnce(new Error("offline"))
  render(<NotificationActions submission={failedRow} />)
  const button = screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })
  await act(async () => { fireEvent.click(button, { detail: 0 }) })
  expect(button).toBeEnabled()
  await act(async () => { fireEvent.click(button, { detail: 0 }) })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(2)
  expect(button).toBeDisabled()
})

test("the failed filter keeps a pending click guard when a row remounts before acknowledgement", async () => {
  let finish!: (value: { status: string }) => void
  mocks.sendAgain.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  const results = [{ ...row("pending-gesture", "failed"), notifyResendCount: 0 }]
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results })
  const view = render(<SubmissionsListClient />)
  fireEvent.change(screen.getByRole("combobox", { name: "Filter by status" }), { target: { value: "failed" } })
  fireEvent.click(screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain }), { detail: 1 })
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [] })
  view.rerender(<SubmissionsListClient />)
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results })
  view.rerender(<SubmissionsListClient />)
  const button = screen.getByRole("button", { name: en.submissionsRoute.actions.sendAgain })
  expect(button).toBeDisabled()
  fireEvent.click(button, { detail: 1 })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(1)
  await act(async () => { finish({ status: "queued" }) })
  expect(button).toBeDisabled()
})

test("a resend gesture guard belongs only to its Inbox message", async () => {
  mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [row("first", "failed"), row("second", "failed")] })
  render(<SubmissionsListClient />)
  const buttons = screen.getAllByRole("button", { name: en.submissionsRoute.actions.sendAgain })
  await act(async () => { fireEvent.click(buttons[0]!) })
  expect(buttons[0]).toBeDisabled()
  expect(buttons[1]).toBeEnabled()
  await act(async () => { fireEvent.click(buttons[1]!) })
  expect(mocks.sendAgain).toHaveBeenCalledTimes(2)
  expect(mocks.sendAgain).toHaveBeenLastCalledWith({ id: "second", expectedResendCount: 0 })
})

// Server and browser use the request zone, independent of either host.
// The default clock is 24-hour, with no seconds in either admin language.
const MONTREAL = "America/Montreal"
const receivedAt = Date.UTC(2026, 10, 26, 20, 0) // 15:00 in Montreal
const notifiedAt = Date.UTC(2026, 10, 26, 20, 1)
const VIEWER_TIME = {
  en: { received: "Nov 26, 2026, 15:00", notified: "Nov 26, 2026, 15:01" },
  fr: { received: "26 nov. 2026, 15:00", notified: "26 nov. 2026, 15:01" },
} as const
const detailRow = () => ({
  ...row("a", "sent", undefined, 1), _id: "a" as Id<"formSubmissions">, notifyStatus: "sent" as const,
  createdAt: receivedAt, notifyAttempts: 1, notifiedAt, sourceLocale: "en", page: "/contact",
  lines: [{ name: "message", label: "Message", kind: "longText", value: "Hello." }],
})

test.each([["en", en], ["fr", fr]] as const)("%s message page and Inbox list show one time in the viewer's zone", async (locale, messages) => {
  mocks.locale = locale
  mocks.detail = detailRow()
  const { received: expected, notified } = VIEWER_TIME[locale]
  try {
    vi.stubEnv("TZ", "UTC") // the server renders the page
    const page = await SubmissionDetailPage({ params: Promise.resolve({ id: "a" }) })
    vi.stubEnv("TZ", MONTREAL) // the viewer's browser renders it
    const view = render(page, { locale })
    const received = screen.getByText(messages.submissionsRoute.detail.received).nextElementSibling
    expect(received?.textContent).toBe(expected)
    expect(screen.getByText(messages.submissionsRoute.detail.notifiedAt).nextElementSibling?.textContent)
      .toBe(notified)
    view.unmount()
    mocks.usePaginatedQuery.mockReturnValue({ loadMore: vi.fn(), status: "Exhausted", results: [detailRow()] })
    render(<SubmissionsListClient />, { locale })
    expect(columnOnly(within(screen.getByRole("table")).getAllByRole("link", { name: expected }))).toHaveLength(1)
  } finally {
    vi.unstubAllEnvs()
  }
})

test.each(["en", "fr"] as const)("%s message times hydrate without a server/browser mismatch", async (locale) => {
  const submission = detailRow()
  mocks.live = submission
  const tree = <AdminI18nProvider locale={locale}><dl><NotificationDetails submission={submission} /></dl></AdminI18nProvider>
  const errors: unknown[] = []
  const consoleError = vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args) })
  const container = document.createElement("div")
  document.body.append(container)
  try {
    vi.stubEnv("TZ", "UTC")
    container.innerHTML = renderToString(tree)
    expect(container.textContent).toContain(VIEWER_TIME[locale].notified)
    vi.stubEnv("TZ", MONTREAL)
    const root = await act(async () => hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error) }))
    expect(errors).toEqual([])
    expect(within(container).getByText(VIEWER_TIME[locale].notified)).toBeInTheDocument()
    act(() => root.unmount())
  } finally {
    vi.unstubAllEnvs()
    consoleError.mockRestore()
    container.remove()
  }
})

test.each([["en", en], ["fr", fr]] as const)("%s message page wraps a long sender inside its cell on phones", async (locale, messages) => {
  mocks.locale = locale
  const email = "marie-eve.tremblay-lavoie@services-compagnie-generale.example"
  mocks.detail = { ...detailRow(), senderEmail: email }
  render(await SubmissionDetailPage({ params: Promise.resolve({ id: "a" }) }), { locale })
  const from = screen.getByText(messages.submissionsRoute.detail.from).nextElementSibling!
  expect(from).toHaveTextContent(email)
  expect(from).toHaveClass("min-w-0", "[overflow-wrap:anywhere]")
  expect(from.className).not.toMatch(/break-all/)
})
