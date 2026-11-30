import { useState, type ComponentProps } from "react"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./dialog"

function Harness({
  withTrigger = false,
  ...handlers
}: Pick<
  ComponentProps<typeof DialogContent>,
  "onOpenAutoFocus" | "onCloseAutoFocus"
> & { withTrigger?: boolean }) {
  const [open, setOpen] = useState(false)
  const [showOpener, setShowOpener] = useState(true)
  return (
    <>
      {showOpener && (
        <button onClick={() => setOpen(true)}>Open dialog</button>
      )}
      <button onClick={() => setOpen(true)}>Open again</button>
      <button>Caller target</button>
      <input
        aria-label="Shortcut origin"
        onKeyDown={(event) => {
          if (event.ctrlKey && event.key === "k") {
            event.preventDefault()
            setOpen(true)
          }
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        {withTrigger && <DialogTrigger>Radix trigger</DialogTrigger>}
        <DialogContent aria-describedby={undefined} {...handlers}>
          <DialogTitle>Focus return</DialogTitle>
          <input aria-label="Inside dialog" />
          <button onClick={() => setShowOpener(false)}>Remove opener</button>
          <DialogClose>Cancel</DialogClose>
        </DialogContent>
      </Dialog>
    </>
  )
}

async function openFromButton(name = "Open dialog") {
  const opener = screen.getByRole("button", { name })
  opener.focus()
  fireEvent.click(opener)
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Inside dialog" })).toHaveFocus()
  )
  return opener
}

function escapeDialog() {
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
}

describe("DialogContent focus return", () => {
  test.each(["Escape", "Cancel", "Close"])(
    "%s returns focus to a plain opening button without DialogTrigger",
    async (action) => {
      render(<Harness />)
      const opener = await openFromButton()

      if (action === "Escape") escapeDialog()
      else fireEvent.click(screen.getByRole("button", { name: action }))

      await waitFor(() => expect(opener).toHaveFocus())
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    }
  )

  test("a caller that prevents closing autofocus keeps control", async () => {
    const onCloseAutoFocus = vi.fn((event: Event) => {
      event.preventDefault()
      screen.getByRole("button", { name: "Caller target" }).focus()
    })
    render(<Harness onCloseAutoFocus={onCloseAutoFocus} />)
    const opener = await openFromButton()

    escapeDialog()

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Caller target" })).toHaveFocus()
    )
    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1)
    expect(opener).not.toHaveFocus()
  })

  test("calls the closing handler before shared restoration", async () => {
    const prevented: boolean[] = []
    const onCloseAutoFocus = vi.fn((event: Event) => {
      prevented.push(event.defaultPrevented)
    })
    render(<Harness onCloseAutoFocus={onCloseAutoFocus} />)
    const opener = await openFromButton()

    escapeDialog()

    await waitFor(() => expect(opener).toHaveFocus())
    expect(onCloseAutoFocus).toHaveBeenCalledTimes(1)
    expect(prevented).toEqual([false])
  })

  test("a DialogTrigger still receives focus after Escape", async () => {
    render(<Harness withTrigger />)
    const trigger = await openFromButton("Radix trigger")

    escapeDialog()

    await waitFor(() => expect(trigger).toHaveFocus())
  })

  test("a removed opener leaves Radix's registered trigger fallback intact", async () => {
    render(<Harness withTrigger />)
    const trigger = screen.getByRole("button", { name: "Radix trigger" })
    const opener = await openFromButton()
    fireEvent.click(screen.getByRole("button", { name: "Remove opener" }))
    expect(opener.isConnected).toBe(false)

    escapeDialog()

    await waitFor(() => expect(trigger).toHaveFocus())
  })

  test("a command-palette-style shortcut returns focus to its input", async () => {
    render(<Harness />)
    const input = screen.getByRole("textbox", { name: "Shortcut origin" })
    input.focus()
    fireEvent.keyDown(input, { key: "k", ctrlKey: true })
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Inside dialog" })).toHaveFocus()
    )

    escapeDialog()

    await waitFor(() => expect(input).toHaveFocus())
  })

  test("remembers the current opener on each opening", async () => {
    render(<Harness />)
    const first = await openFromButton()
    escapeDialog()
    await waitFor(() => expect(first).toHaveFocus())
    const second = await openFromButton("Open again")

    escapeDialog()

    await waitFor(() => expect(second).toHaveFocus())
  })

  test("honors caller opening autofocus and never restores into closing content", async () => {
    const onOpenAutoFocus = vi.fn((event: Event) => {
      event.preventDefault()
      const content = event.currentTarget as HTMLElement
      content.querySelector<HTMLInputElement>("input")!.focus()
    })
    render(<Harness withTrigger onOpenAutoFocus={onOpenAutoFocus} />)
    const trigger = screen.getByRole("button", { name: "Radix trigger" })
    await openFromButton()
    expect(onOpenAutoFocus).toHaveBeenCalledTimes(1)

    escapeDialog()

    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
