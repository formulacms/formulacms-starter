import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

// Seam test: our hook over Convex's object-form query. The mock stands in for
// the client; it records the args each render subscribes with.
const mocks = vi.hoisted(() => ({
  calls: [] as unknown[],
  respond: (() => ({ status: "pending" })) as (args: unknown) => unknown,
}))

vi.mock("convex/react", () => ({
  useQuery_experimental: ({ args }: { args: unknown }) => {
    mocks.calls.push(args)
    return mocks.respond(args)
  },
}))

import { useResilientQuery } from "./use-resilient-query"

const query = api.cms.language.getSourcePublicationNotice
const pageA = { pageId: "page-a" as Id<"pages"> }
const pageB = { pageId: "page-b" as Id<"pages"> }
const failure = new Error("Query timed out")

beforeEach(() => {
  mocks.calls.length = 0
  mocks.respond = () => ({ status: "pending" })
})

describe("useResilientQuery", () => {
  test("T4 keeps the last good value on an error for the same args, and none for new args; the error stays until data", () => {
    const first = { notice: "first" }
    const latest = { notice: "latest" }
    let answer: unknown = { status: "success", data: first }
    mocks.respond = () => answer
    const { result, rerender } = renderHook(
      ({ args }) => useResilientQuery(query, args),
      { initialProps: { args: pageA } }
    )
    expect(result.current).toMatchObject({ data: first, error: undefined })
    answer = { status: "success", data: latest }
    rerender({ args: { ...pageA } })
    expect(result.current.data).toBe(latest)

    answer = { status: "error", error: failure }
    rerender({ args: { ...pageA } })
    expect(result.current.data).toBe(latest)
    expect(result.current.error).toBe(failure)

    rerender({ args: pageB })
    expect(result.current.data).toBeUndefined()
    expect(result.current.error).toBe(failure)

    // Round 5: pending for the same args (a retry runs) keeps the error.
    answer = { status: "pending" }
    rerender({ args: pageB })
    expect(result.current).toMatchObject({ data: undefined, error: failure })

    // New args have no error of their own yet.
    rerender({ args: { pageId: "page-c" as Id<"pages"> } })
    expect(result.current).toMatchObject({ data: undefined, error: undefined })
  })

  test("R5 a failed Try again reports the error on every render, skip and pending included, until data", () => {
    let answer: unknown = { status: "error", error: failure }
    mocks.respond = (args) => (args === "skip" ? { status: "pending" } : answer)
    const seen: Array<Error | undefined> = []
    const { result } = renderHook(() => {
      const one = useResilientQuery(query, pageA)
      // A second reader of the same query: its error stays too.
      const two = useResilientQuery(query, pageA)
      seen.push(one.error, two.error)
      return one
    })
    answer = { status: "pending" }
    seen.length = 0
    act(() => result.current.retry())
    expect(mocks.calls).toContain("skip")
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((error) => error !== undefined)).toBe(true)

    // The old error comes back as a new object, then the server fails again.
    answer = { status: "error", error: new Error("Query timed out") }
    act(() => result.current.retry())
    expect(seen.every((error) => error !== undefined)).toBe(true)

    answer = { status: "success", data: { notice: "back" } }
    act(() => result.current.retry())
    expect(result.current).toMatchObject({ data: { notice: "back" }, error: undefined })
  })

  test("T3 Try again subscribes with skip once, then the same args, and a success replaces the error", () => {
    let answer: unknown = { status: "error", error: failure }
    mocks.respond = (args) => (args === "skip" ? { status: "pending" } : answer)
    const { result } = renderHook(() => useResilientQuery(query, pageA))
    expect(result.current.error).toBe(failure)

    const before = mocks.calls.length
    answer = { status: "success", data: { notice: "back" } }
    act(() => result.current.retry())
    const after = mocks.calls.slice(before)
    expect(after[0]).toBe("skip")
    expect(after.filter((args) => args === "skip")).toHaveLength(1)
    expect(after.at(-1)).toEqual(pageA)
    expect(result.current).toMatchObject({ data: { notice: "back" }, error: undefined })
  })

  test("T3 Try again re-subscribes every reader of the same query in one commit", () => {
    mocks.respond = (args) =>
      args === "skip" ? { status: "pending" } : { status: "error", error: failure }
    const { result } = renderHook(() => ({
      one: useResilientQuery(query, pageA),
      two: useResilientQuery(query, pageA),
      other: useResilientQuery(query, pageB),
    }))
    const before = mocks.calls.length
    act(() => result.current.one.retry())
    // The first render after Try again skips both readers of page A only.
    expect(mocks.calls.slice(before, before + 3)).toEqual(["skip", "skip", pageB])
    expect(mocks.calls.slice(before + 3)).not.toContain("skip")
  })
})
