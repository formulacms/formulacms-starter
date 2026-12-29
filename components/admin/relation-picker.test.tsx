import { fireEvent, screen } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { MultiRelationPicker } from "./relation-picker"

const mocks = vi.hoisted(() => ({
  onChange: vi.fn(),
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
}))

vi.mock("@/lib/use-debounced-value", () => ({
  useDebouncedValue: (value: string) => value,
}))

describe("MultiRelationPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.useQuery.mockImplementation((reference) => {
      if (getFunctionName(reference).endsWith("searchTargets")) {
        return [
          {
            id: "about-page" as Id<"pages">,
            type: "page",
            title: "About us",
            address: "about-us",
          },
        ]
      }
      return undefined
    })
  })

  test.each([
    ["2027-02-09T19:00:00.000Z", "Feb 9, 2027, 14:00"],
    ["2027-02-09", "2027-02-09"],
    ["Library", "Library"],
  ])("an event chosen by its second line %s reads %s in Montreal", (subtitle, shown) => {
    mocks.useQuery.mockReturnValue([{ id: "workshop" as Id<"pages">, type: "event", title: "Dance workshop", subtitle }])
    render(<MultiRelationPicker pageTypes={["page"]} value={[]} onChange={mocks.onChange} locale="en" />)
    expect(screen.getByRole("option", { name: /Dance workshop/ })).toHaveTextContent(shown)
  })

  test("keeps an allowed Page target selectable without archive filtering", () => {
    render(
      <MultiRelationPicker
        pageTypes={["page"]}
        value={[]}
        onChange={mocks.onChange}
        locale="en"
      />
    )

    expect(
      screen.getByRole("option", { name: /About us/i })
    ).toBeInTheDocument()
    expect(screen.getByText("/about-us")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("option", { name: /About us/i }))
    expect(mocks.onChange).toHaveBeenCalledWith(["about-page"])
    expect(
      mocks.useQuery.mock.calls.some(([reference]) =>
        getFunctionName(reference).endsWith("getArchivedContentTypes")
      )
    ).toBe(false)
  })
})
