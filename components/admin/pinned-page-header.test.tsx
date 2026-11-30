import { fireEvent, render, screen, within } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { Button } from "@/components/ui/button"
import { PinnedPageHeader } from "./pinned-page-header"

test("pinned page header renders its heading and a reachable actions slot", () => {
  const save = vi.fn()
  render(
    <PinnedPageHeader
      title="General"
      subtitle="Site identity and contact details."
      actions={<Button onClick={save}>Save</Button>}
    />
  )
  const header = screen.getByRole("heading", { name: "General", level: 1 })
    .closest("header")!
  expect(within(header).getByText("Site identity and contact details."))
    .toBeInTheDocument()
  // Structure only: actual scroll and badge geometry belong to the live walk.
  expect(header).toHaveClass("sticky", "top-0", "bg-background", "border-b", "max-w-2xl")
  expect(header).toHaveAttribute("data-pinned-page-header")
  expect(header).not.toHaveClass("pt-12")
  const button = within(header).getByRole("button", { name: "Save" })
  expect(button.tabIndex).toBe(0)
  fireEvent.click(button)
  expect(save).toHaveBeenCalledOnce()
})
