import { use } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider, createFormatter, createTranslator } from "next-intl"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import AdminDashboardPage from "./page"

// A slow or failed read is unknown, never "0" or "No pages yet".

type Read = "slow" | "failed" | unknown[]
const mocks = vi.hoisted(() => ({
  reads: {} as Record<string, "slow" | "failed" | unknown[]>,
  refresh: vi.fn(),
  notice: null as Promise<null> | null,
}))

vi.mock("next/server", () => ({ connection: async () => {} }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: (reference: never) => {
    const read = mocks.reads[getFunctionName(reference)]
    if (read === "slow") return new Promise(() => {})
    if (read === "failed") return Promise.reject(new Error("UNAUTHENTICATED"))
    return Promise.resolve(read)
  },
}))
vi.mock("@/components/admin/version-notice", () => ({
  VersionNotice: () => (mocks.notice ? use(mocks.notice) : null),
}))
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: never) =>
    createTranslator({ locale: "en", messages: en, namespace }),
  getFormatter: async () => createFormatter({ locale: "en", timeZone: "UTC" }),
}))

const page = {
  _id: "page-1",
  pageType: "page",
  status: "published",
  updatedAt: 1_700_000_000_000,
  localizedTitles: { en: "About us" },
}

function setReads(pages: Read, media: Read) {
  mocks.reads = { "cms/pages:listSummaries": pages, "cms/media:list": media }
}

async function renderDashboard() {
  const element = AdminDashboardPage()
  await vi.advanceTimersByTimeAsync(1_500)
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {await element}
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.refresh.mockReset()
  mocks.notice = null
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test.each(["slow", "failed"] as const)(
  "a %s backend shows the part error with Try again, never a false zero",
  async (read) => {
    setReads(read, read)
    const view = await renderDashboard()

    expect(screen.queryByText("0")).toBeNull()
    expect(screen.queryByText(en.dashboard.noPages)).toBeNull()
    expect(screen.getAllByRole("alert")).toHaveLength(3)
    expect(screen.getAllByText(en.inventory.adminError.partFailed)).toHaveLength(3)
    // The failed stat cards are not links: Try again is a button.
    expect(screen.queryByRole("link", { name: /Pages/ })).toBeNull()
    expect(view.container.querySelector("a button")).toBeNull()
    fireEvent.click(screen.getAllByRole("button", { name: en.inventory.adminError.retry })[0]!)
    expect(mocks.refresh).toHaveBeenCalledOnce()
  }
)

test("real empty data still shows zero counts and the empty state", async () => {
  setReads([], [])
  await renderDashboard()

  expect(screen.getAllByText("0")).toHaveLength(2)
  expect(screen.getByText(en.dashboard.noPages)).toBeInTheDocument()
  expect(screen.queryByRole("alert")).toBeNull()
})

test("loaded data shows the counts and recent pages; one failed read stays local", async () => {
  setReads([page, { ...page, _id: "page-2", localizedTitles: { en: "Contact" } }], "failed")
  await renderDashboard()

  expect(screen.getByRole("link", { name: /2\s*Pages/ })).toHaveAttribute("href", "/admin/pages")
  expect(screen.getByRole("link", { name: "About us" })).toBeInTheDocument()
  expect(screen.getAllByRole("alert")).toHaveLength(1)
  expect(screen.getByText(en.dashboard.stats.mediaFiles).closest("a")).toBeNull()
})

test("GitHub has not answered yet: the Dashboard is there without the notice", async () => {
  mocks.notice = new Promise(() => {})
  setReads([page], [])
  await renderDashboard()

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(en.dashboard.title)
  expect(screen.getByRole("link", { name: "About us" })).toBeInTheDocument()
})
