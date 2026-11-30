// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { readModelFavourites, useModelFavourites } from "./ai-model-favourites"

const key = "formulacms.ai.model-favourites.v1"
beforeEach(() => { localStorage.clear() })

test.each(["", "{", "null", "42", '"model"', '{"openai":false}'])("ignores invalid saved favourites %s", (raw) => {
  expect(readModelFavourites(raw, "openai")).toEqual([])
})

test("reads only unique string ids for the requested provider", () => {
  const raw = JSON.stringify({ openai: ["one", null, "one", 7, "two"], anthropic: ["other"] })
  expect(readModelFavourites(raw, "openai")).toEqual(["one", "two"])
  expect(readModelFavourites(raw, "anthropic")).toEqual(["other"])
  expect(readModelFavourites(raw, "openrouter")).toEqual([])
})

test("toggles persist across mounts and notify other pickers without altering another provider", () => {
  localStorage.setItem(key, JSON.stringify({ anthropic: ["claude"] }))
  const first = renderHook(() => useModelFavourites("openai"))
  const second = renderHook(() => useModelFavourites("openai"))
  act(() => { first.result.current.toggle("gpt") })
  expect(first.result.current.favourites).toEqual(["gpt"])
  expect(second.result.current.favourites).toEqual(["gpt"])
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ anthropic: ["claude"], openai: ["gpt"] })
  first.unmount()
  const remounted = renderHook(() => useModelFavourites("openai"))
  expect(remounted.result.current.favourites).toEqual(["gpt"])
  act(() => { second.result.current.toggle("gpt") })
  expect(remounted.result.current.favourites).toEqual([])
})

test("responds to cross-tab storage changes and provider changes", () => {
  const view = renderHook(({ provider }) => useModelFavourites(provider), { initialProps: { provider: "openai" } })
  act(() => {
    localStorage.setItem(key, JSON.stringify({ openai: ["gpt"], anthropic: ["claude"] }))
    window.dispatchEvent(new StorageEvent("storage", { key }))
  })
  expect(view.result.current.favourites).toEqual(["gpt"])
  view.rerender({ provider: "anthropic" })
  expect(view.result.current.favourites).toEqual(["claude"])
})

test("refused browser storage does not throw during a toggle", () => {
  const view = renderHook(() => useModelFavourites("openai"))
  const refused = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage unavailable") })
  try {
    expect(() => act(() => { view.result.current.toggle("gpt") })).not.toThrow()
    expect(view.result.current.favourites).toEqual([])
  } finally { refused.mockRestore() }
})
