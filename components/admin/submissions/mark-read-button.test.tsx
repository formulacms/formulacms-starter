import { screen } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import type { Id } from "@/convex/_generated/dataModel"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { MarkReadButton } from "./mark-read-button"

const mocks = vi.hoisted(() => ({
  markRead: vi.fn(),
  owner: null as
    | undefined
    | null
    | { ownerId: string; authId: string; email: string; role: "admin" },
  refresh: vi.fn(),
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useMutation: () => mocks.markRead,
  useQuery: mocks.useQuery,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}))

describe("MarkReadButton authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.owner = {
      ownerId: "owner-1",
      authId: "owner-auth-1",
      email: "owner@example.com",
      role: "admin",
    }
    mocks.useQuery.mockImplementation(() => mocks.owner)
  })

  test("an unrelated account does not see a read-state mutation affordance", () => {
    mocks.owner = null

    render(
      <MarkReadButton
        id={"submission-1" as Id<"formSubmissions">}
        read={false}
      />
    )

    expect(
      screen.queryByRole("button", { name: "Mark read" })
    ).not.toBeInTheDocument()
  })

  test("the installation owner sees the read-state mutation affordance", () => {
    render(
      <MarkReadButton
        id={"submission-1" as Id<"formSubmissions">}
        read={false}
      />
    )

    expect(
      screen.getByRole("button", { name: "Mark read" })
    ).toBeInTheDocument()
  })

  test.each([["en", "Mark read", "Mark unread"], ["fr", "Marquer comme lu", "Marquer comme non lu"]] as const)(
    "names the read-state action in %s", (locale, markRead, markUnread) => {
      const view = render(<MarkReadButton id={"submission-1" as Id<"formSubmissions">} read={false} />, { locale })
      expect(screen.getByRole("button", { name: markRead })).toBeInTheDocument()
      view.unmount()
      render(<MarkReadButton id={"submission-1" as Id<"formSubmissions">} read />, { locale })
      expect(screen.getByRole("button", { name: markUnread })).toBeInTheDocument()
    }
  )
})
