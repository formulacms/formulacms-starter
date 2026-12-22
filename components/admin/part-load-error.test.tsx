import { useState } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import { api } from "@/convex/_generated/api"

// B162 fix round 2 (F9, WCAG 2.2 SC 2.4.3): after "Try again", keyboard focus
// stays in the page. The part fails again: the new Try again has focus. It
// recovers: the part's container has focus. Never <body>.
const mocks = vi.hoisted(() => ({
  answer: { status: "pending" } as unknown,
}))

vi.mock("convex/react", () => ({
  useQuery_experimental: ({ args }: { args: unknown }) =>
    args === "skip" ? { status: "pending" } : mocks.answer,
}))

import { PartErrorBoundary, PartLoadError } from "./part-load-error"
import { useResilientQuery } from "./use-resilient-query"

const copy = en.inventory.adminError
const failure = { status: "error", error: new Error("Query timed out") }

/** A part as the screens build it: the local error only while it fails. */
function QueryPart() {
  const query = useResilientQuery(api.cms.settings.getSettings, {})
  return (
    <section aria-label="Site settings">
      {query.error ? (
        <PartLoadError onRetry={query.retry} showChangesSafe={false} />
      ) : query.data ? (
        <p>Recovered part</p>
      ) : null}
    </section>
  )
}

const boundary = { fail: true }
function Throws({ round = 0 }: { round?: number }) {
  if (boundary.fail) throw new Error("Query timed out")
  return <p data-round={round}>Recovered part</p>
}

function BoundaryPart() {
  // A sibling that must keep its state (the editor above the pane).
  const [typed] = useState("kept")
  return (
    <section aria-label="Site settings">
      <span>{typed}</span>
      <PartErrorBoundary>
        <Throws />
      </PartErrorBoundary>
    </section>
  )
}

let rerenderAll = () => {}

function view(part: "query" | "boundary") {
  const page = () => (
    <NextIntlClientProvider locale="en" messages={en}>
      <main>
        <h1>Settings</h1>
        {part === "query" ? <QueryPart /> : <BoundaryPart />}
      </main>
    </NextIntlClientProvider>
  )
  const result = render(page())
  rerenderAll = () => result.rerender(page())
  return result
}

async function pressTryAgain() {
  const button = screen.getByRole("button", { name: copy.retry })
  button.focus()
  expect(document.activeElement).toBe(button)
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  mocks.answer = failure
  boundary.fail = true
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe.each(["query", "boundary"] as const)("F9 focus after Try again (%s)", (part) => {
  test("the part fails again: the new Try again has focus", async () => {
    view(part)
    await pressTryAgain()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(screen.getByRole("button", { name: copy.retry }))
  })

  test("the part recovers: its container has focus, not <body>", async () => {
    view(part)
    mocks.answer = { status: "success", data: { siteName: "My site" } }
    boundary.fail = false
    await pressTryAgain()
    expect(screen.getByText("Recovered part")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: copy.retry })).not.toBeInTheDocument()
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toContainElement(screen.getByText("Recovered part"))
    // Moving on releases the temporary focus target.
    const container = document.activeElement as HTMLElement
    await act(async () => {
      screen.getByRole("heading", { name: "Settings" }).setAttribute("tabindex", "-1")
      screen.getByRole("heading", { name: "Settings" }).focus()
    })
    expect(container).not.toHaveAttribute("tabindex")
  })
})

// B162 fix round 5: Try again never remounts. The Convex client answers a
// retry with one "skip" render, then pending, then the OLD error again (a new
// Error object on every read), then the server's answer. The mock does the
// same: `answer` decides what non-skip renders get; each error is new.
describe("R5 the same Try again from the press to the outcome", () => {
  test("a failed retry keeps the identical button and its focus (query)", async () => {
    view("query")
    const button = screen.getByRole("button", { name: copy.retry })
    button.focus()
    mocks.answer = { status: "pending" }
    await act(async () => {
      fireEvent.click(button)
    })
    expect(screen.getByRole("button", { name: copy.retry })).toBe(button)
    expect(document.activeElement).toBe(button)
    // The old error comes back, then the server's new failure.
    for (const message of ["stale copy", "server failure"]) {
      mocks.answer = { status: "error", error: new Error(message) }
      await act(async () => {
        rerenderAll()
      })
      expect(screen.getByRole("button", { name: copy.retry })).toBe(button)
      expect(document.activeElement).toBe(button)
    }
  })

  test("content after a retry focuses the nearest surviving parent once; its tabindex leaves with focus", async () => {
    view("query")
    const button = screen.getByRole("button", { name: copy.retry })
    button.focus()
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    mocks.answer = { status: "success", data: { siteName: "My site" } }
    await act(async () => {
      fireEvent.click(button)
    })
    const part = screen.getByRole("region", { name: "Site settings" })
    expect(focus.mock.contexts).toEqual([part])
    expect(document.activeElement).toBe(part)
    expect(part).toHaveAttribute("tabindex", "-1")
    // A window switch blurs it but keeps it active: the target stays.
    fireEvent.blur(part)
    expect(part).toHaveAttribute("tabindex", "-1")
    const heading = screen.getByRole("heading", { name: "Settings" })
    heading.setAttribute("tabindex", "-1")
    heading.focus()
    expect(part).not.toHaveAttribute("tabindex")
    expect(document.querySelector('[tabindex="-1"]')).toBe(heading)
  })

  test("a first error with no Try again pressed leaves focus alone", async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <PartLoadError onRetry={() => {}} showChangesSafe={false} />
      </NextIntlClientProvider>
    )
    await act(async () => {})
    expect(document.activeElement).toBe(document.body)
  })
})

// The header group: one Try again for several failed reads; it re-runs each.
function GroupPart() {
  const settings = useResilientQuery(api.cms.settings.getSettings, {})
  const branding = useResilientQuery(api.cms.settings.getBrandingUrls, {})
  const failed = [settings, branding].filter((query) => query.error !== undefined)
  return (
    <section aria-label="Header">
      {failed.length > 0 && (
        <PartLoadError onRetry={() => failed.forEach((query) => query.retry())} showChangesSafe={false} />
      )}
    </section>
  )
}

test("R5 the group retry with the old error back keeps its one button", async () => {
  const group = () => (
    <NextIntlClientProvider locale="en" messages={en}>
      <GroupPart />
    </NextIntlClientProvider>
  )
  const { rerender } = render(group())
  const button = screen.getByRole("button", { name: copy.retry })
  button.focus()
  mocks.answer = { status: "pending" }
  await act(async () => {
    fireEvent.click(button)
  })
  expect(screen.getAllByRole("button", { name: copy.retry })).toEqual([button])
  mocks.answer = { status: "error", error: new Error("stale copy") }
  await act(async () => {
    rerender(group())
  })
  expect(screen.getAllByRole("button", { name: copy.retry })).toEqual([button])
  expect(document.activeElement).toBe(button)
})

// B162 fix round 5 (P5): after a recovery nothing holds focus, so a later
// failure leaves focus where the owner put it. jsdom has no default focus
// move on a press (fireEvent dispatches events only), so each case applies
// what Chromium 158 does: a press on non-focusable space blurs to <body>.
function SettingsPage({ round }: { round: number }) {
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      <nav aria-label="Settings sections">Settings navigation</nav>
      <iframe title="Preview" />
      <main>
        <h1>Settings</h1>
        <QueryPart key="part" />
        <span hidden>{round}</span>
      </main>
    </NextIntlClientProvider>
  )
}

const afterRecovery = {
  "outside press": () => {
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.pointerDown(screen.getByRole("navigation"))
  },
  "inside press": () => {
    fireEvent.pointerDown(screen.getByText("Recovered part"))
  },
  "press into an iframe": () => {
    const frame = screen.getByTitle("Preview")
    fireEvent.pointerDown(frame)
    frame.focus()
  },
  "no press": () => {},
}

describe.each(Object.keys(afterRecovery) as Array<keyof typeof afterRecovery>)("P5 a later failure leaves focus alone (%s)", (move) => {
  test("query part", async () => {
    const { rerender } = render(<SettingsPage round={0} />)
    mocks.answer = { status: "success", data: { siteName: "My site" } }
    await pressTryAgain()
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Site settings" }))
    afterRecovery[move]()
    const before = document.activeElement
    mocks.answer = failure
    await act(async () => {
      rerender(<SettingsPage round={1} />)
    })
    expect(screen.getByRole("button", { name: copy.retry })).not.toBe(document.activeElement)
    expect(document.activeElement).toBe(before)
  })

  test("boundary part", async () => {
    const { rerender } = render(<BoundaryPage round={0} />)
    boundary.fail = false
    await pressTryAgain()
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Site settings" }))
    afterRecovery[move]()
    const before = document.activeElement
    boundary.fail = true
    await act(async () => {
      rerender(<BoundaryPage round={1} />)
    })
    expect(screen.getByRole("button", { name: copy.retry })).not.toBe(document.activeElement)
    expect(document.activeElement).toBe(before)
  })
})

// B162 fix round 5 (B2): a render error remounts the boundary's error element
// (React re-renders a boundary that caught again from scratch), so only the
// boundary's own pressed Try again hands focus to the new button, once.
function BoundaryPage({ round }: { round: number }) {
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      <iframe title="Preview" />
      <nav aria-label="Settings sections">Settings navigation</nav>
      <main>
        <h1>Settings</h1>
        <input aria-label="Site name" />
        <section aria-label="Site settings">
          <PartErrorBoundary>
            <Throws round={round} />
          </PartErrorBoundary>
        </section>
      </main>
    </NextIntlClientProvider>
  )
}

describe("B2 the boundary's new Try again", () => {
  test("a boundary retry that fails again focuses the new button", async () => {
    render(<BoundaryPage round={0} />)
    const old = screen.getByRole("button", { name: copy.retry })
    await pressTryAgain()
    const button = screen.getByRole("button", { name: copy.retry })
    expect(button).not.toBe(old)
    expect(document.activeElement).toBe(button)
  })

  test("a boundary error with no press leaves focus where it is", async () => {
    boundary.fail = false
    const { rerender } = render(<BoundaryPage round={0} />)
    const input = screen.getByRole("textbox", { name: "Site name" })
    input.focus()
    boundary.fail = true
    await act(async () => {
      rerender(<BoundaryPage round={1} />)
    })
    expect(screen.getByRole("button", { name: copy.retry })).toBeInTheDocument()
    expect(document.activeElement).toBe(input)
  })
})

// B162 fix round 6: the press counts only while its button still has focus.
// The owner presses Try again, then moves focus before the retry commits (the
// retry is a transition). The move runs in the same act as the click, so it
// lands before the commit; the retry then fails again.
const movesBeforeCommit = {
  "focus another control": () => {
    const input = screen.getByRole("textbox", { name: "Site name" })
    input.focus()
    return input
  },
  "blur to <body>, a press on blank space": () => {
    ;(document.activeElement as HTMLElement).blur()
    return document.body
  },
  "press into the preview iframe": () => {
    const frame = screen.getByTitle("Preview")
    fireEvent.pointerDown(frame)
    frame.focus()
    return frame
  },
}

describe.each(Object.keys(movesBeforeCommit) as Array<keyof typeof movesBeforeCommit>)("B6 focus moved before the boundary retry fails again (%s)", (move) => {
  test("the new Try again does not take focus back", async () => {
    render(<BoundaryPage round={0} />)
    const old = screen.getByRole("button", { name: copy.retry })
    old.focus()
    expect(document.activeElement).toBe(old)
    let target: Element | null = null
    await act(async () => {
      fireEvent.click(old)
      target = movesBeforeCommit[move]()
    })
    const button = screen.getByRole("button", { name: copy.retry })
    expect(button).not.toBe(old)
    expect(document.activeElement).not.toBe(button)
    expect(document.activeElement).toBe(target)
  })
})
