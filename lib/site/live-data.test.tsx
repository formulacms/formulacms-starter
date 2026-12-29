import { render, screen } from "@testing-library/react"
import { ConvexProvider, useMutation, useQuery, type ConvexReactClient } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { expect, test, vi } from "vitest"
import * as liveData from "./live-data"
import { SampleDataProvider } from "./sample-data"

const { useLiveData } = liveData

const seatsOf = makeFunctionReference<"query", { pageId: string }, number>("bookings:seatsOf")
const add = makeFunctionReference<"mutation", { name: string }, null>("bookings:add")

function Seats({ pageId }: { pageId?: string }) {
  const seats = useLiveData(seatsOf, pageId ? { pageId } : "skip", 12)
  return <p>Seats booked: {seats ?? "…"}</p>
}

test("the public page shows the live value of the owner's query, never the sample", () => {
  const watchQuery = vi.fn(() => ({ onUpdate: () => () => {}, localQueryResult: () => 5, journal: () => undefined }))
  const site = { watchQuery } as unknown as ConvexReactClient
  render(<ConvexProvider client={site}><Seats pageId="page-1" /><Seats /></ConvexProvider>)
  expect(screen.getByText("Seats booked: 5")).toBeInTheDocument()
  // No page chosen: still loading, not the sample.
  expect(screen.getByText("Seats booked: …")).toBeInTheDocument()
  expect(watchQuery.mock.calls.every((call: unknown[]) => JSON.stringify(call[1]) === '{"pageId":"page-1"}')).toBe(true)
})

test("site/ gets the hook only: with the provider a part would show its sample to visitors for ever", () => {
  expect(Object.keys(liveData)).toEqual(["useLiveData"])
})

test("where a block is drawn with samples the same part shows its sample, with or without a chosen page", () => {
  render(<SampleDataProvider><Seats pageId="page-1" /><Seats /></SampleDataProvider>)
  expect(screen.getAllByText("Seats booked: 12")).toHaveLength(2)
})

test("there, a direct useQuery fails instead of reading data of the site; a booking form still draws", () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const Direct = () => <p>{useQuery(seatsOf, { pageId: "page-1" })}</p>
  expect(() => render(<SampleDataProvider><Direct /></SampleDataProvider>)).toThrow("useLiveData")
  const Form = () => { useMutation(add); return <button>Book</button> }
  render(<SampleDataProvider><Form /></SampleDataProvider>)
  expect(screen.getByRole("button", { name: "Book" })).toBeInTheDocument()
})
