// Release 0.5.6: every screen shows the state that the server says, and asks again while a block is not ready.
import { act, cleanup, fireEvent, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"
import { BlockReady } from "./block-ready"
import { BlockStateNote, noteNewBlock, tellBlockStates, useBlockStates } from "./block-states"

const mocks = vi.hoisted(() => ({ push: vi.fn(), again: vi.fn(async () => {}), path: "/admin/blocks/create", live: {} as object | undefined }))
const read = vi.hoisted(() => vi.fn<() => Promise<unknown>>())
vi.mock("next/navigation", () => { const router = { push: mocks.push }; return { useRouter: () => router, usePathname: () => mocks.path } })
vi.mock("@/components/admin/use-resilient-query", () => ({ useResilientQuery: () => ({ data: mocks.live }) }))
vi.mock("@/app/(core)/admin/(authenticated)/blocks/state-actions", () => ({ readBlockStatesAction: read, bringBlockToConvexAction: mocks.again }))

const is = (state?: string, writing: string | null = null, away = false) => ({ states: state ? { card: state } : {}, writing, away }) as BlockStates
const page = (initial: BlockStates | null = null) => <BlockReady type="card" initial={initial}>Created Card</BlockReady>
const wait = (ms = 0) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms)
  // The screen imports the action when it needs it.
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
})

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  vi.clearAllMocks()
  sessionStorage.clear()
  mocks.live = {}
  mocks.path = "/admin/blocks/create"
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

test.each([["en", en], ["fr", fr]] as const)("waiting, three failed tries, Try again, then ready without a click (%s)", async (locale, words) => {
  const { waiting, failed, again } = words.blocks.ready
  read.mockResolvedValue(is("waiting"))
  render(page(is("waiting")), { locale })
  expect(screen.getByRole("status")).toHaveTextContent(waiting)
  await wait()
  read.mockResolvedValue(is("failed"))
  await wait(3000)
  expect(screen.getByRole("alert")).toHaveTextContent(failed)
  fireEvent.click(screen.getByRole("button", { name: again }))
  read.mockResolvedValue(is("waiting"))
  await vi.waitFor(async () => { await wait(); expect(screen.getByRole("status")).toBeVisible() })
  expect(mocks.again).toHaveBeenCalledExactlyOnceWith("card")
  await wait(3000)
  expect(screen.getByRole("status")).toHaveTextContent(waiting)
  read.mockResolvedValue(is("ready"))
  await wait(3000)
  expect(screen.getByText("Created Card")).toBeVisible()
  // Everything is ready: no more questions.
  const asked = read.mock.calls.length
  await wait(30_000)
  expect(read).toHaveBeenCalledTimes(asked)
})

test("two tabs show the same, and a change that one tells reaches the other at once", async () => {
  read.mockResolvedValue(is("ready"))
  const Tab = () => <BlockStateNote types={["card"]} states={useBlockStates().states} />
  render(<><Tab /><Tab /></>)
  await wait()
  expect(screen.queryByRole("status")).toBeNull()
  read.mockResolvedValue(is("waiting"))
  tellBlockStates()
  await vi.waitFor(async () => { await wait(); expect(screen.getAllByText(en.blocks.ready.waiting)).toHaveLength(2) })
})

test("the first answer counts as asked, also \"not known\"; a live site does not ask", async () => {
  const Tab = () => <p>{String(useBlockStates().asked)}</p>
  let answer = (_: null) => {}
  read.mockReturnValue(new Promise((done) => { answer = done }))
  const { unmount } = render(<Tab />)
  await wait()
  expect(screen.getByText("false")).toBeVisible()
  answer(null)
  await wait()
  expect(screen.getByText("true")).toBeVisible()
  unmount()
  vi.stubEnv("NODE_ENV", "production")
  read.mockClear()
  render(<Tab />)
  expect(screen.getByText("true")).toBeVisible()
  await wait()
  expect(read).not.toHaveBeenCalled()
})

test("the live query of Convex asks at once, and a late answer does not replace a newer one", async () => {
  read.mockResolvedValue(is("waiting"))
  const { rerender } = render(page())
  await wait()
  let late = (_: unknown) => {}
  read.mockReturnValueOnce(new Promise((done) => { late = done }))
  mocks.live = {}
  rerender(page())
  await wait()
  read.mockResolvedValue(is("ready"))
  mocks.live = {}
  rerender(page())
  await wait()
  expect(screen.getByText("Created Card")).toBeVisible()
  late(is("failed"))
  await wait()
  expect(screen.getByText("Created Card")).toBeVisible()
})

test("news goes to the other tabs once, and the same answer calls nobody", async () => {
  read.mockResolvedValue(is("waiting"))
  const told = vi.fn()
  const other = new BroadcastChannel("formulacms-block-states")
  other.onmessage = told
  render(<>{page()}{page()}</>)
  await wait()
  await wait(3000)
  expect(told).not.toHaveBeenCalled()
  read.mockResolvedValue(is("failed"))
  await wait(3000)
  await vi.waitFor(async () => { await wait(); expect(screen.getAllByRole("alert")).toHaveLength(2) })
  await new Promise((done) => setImmediate(done))
  // Both can find the news at the same time; who was told tells nobody.
  expect(told.mock.calls.length).toBeLessThanOrEqual(2)
  other.close()
})

test.each([is("ready"), null])("not known: never shown as ready, and nothing is asked again and again while nothing waits (%#)", async (before) => {
  // For example an admin who is not the installation owner.
  read.mockResolvedValue(null)
  render(page(before))
  await wait()
  expect(screen.queryByText("Created Card")).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()
  await wait(30_000)
  expect(read).toHaveBeenCalledOnce()
})

test("Convex is away: the screen asks on, and stops when Convex is back", async () => {
  read.mockResolvedValue(is(undefined, null, true))
  render(page(is("ready")))
  await wait()
  expect(screen.queryByText("Created Card")).toBeNull()
  read.mockResolvedValue(is("ready"))
  await wait(3000)
  expect(screen.getByText("Created Card")).toBeVisible()
  await wait(30_000)
  expect(read).toHaveBeenCalledTimes(2)
})

test("no answer while a block waits: the sentence stays, and the screen asks on", async () => {
  read.mockResolvedValue(is("waiting"))
  render(page())
  await wait()
  read.mockRejectedValue(new Error("offline"))
  await wait(3000)
  expect(screen.getByRole("status")).toBeVisible()
  read.mockResolvedValue(is("ready"))
  await wait(3000)
  expect(screen.getByText("Created Card")).toBeVisible()
})

test("a name that a block has already is not noted: a reload opens nothing", () => {
  noteNewBlock(INSTALLED_BLOCK_TYPES[0])
  expect(sessionStorage).toHaveLength(0)
})

test.each([
  ["opens the block that was made", is("waiting"), "/admin/blocks/card?created=1"],
  ["opens nothing when no block was made", is(), null],
])("a reload during Create %s, and sends nothing again", async (_name, then, opened) => {
  window.history.replaceState(null, "", mocks.path)
  noteNewBlock("card")
  read.mockResolvedValue(is(undefined, "card"))
  render(page())
  await wait()
  // The files are still being written.
  expect(mocks.push).not.toHaveBeenCalled()
  read.mockResolvedValue(then)
  await wait(3000)
  expect(mocks.push.mock.calls).toEqual(opened ? [[opened]] : [])
  // Next.js can reload once more on the way: the note stays until the page of the block is there.
  expect(sessionStorage).toHaveLength(opened ? 1 : 0)
  cleanup()
  mocks.path = "/admin/blocks/card"
  render(page())
  await wait()
  expect(sessionStorage).toHaveLength(0)
  expect(mocks.push).toHaveBeenCalledTimes(opened ? 1 : 0)
})

test("a live site asks nothing: its blocks come with its code", async () => {
  vi.stubEnv("NODE_ENV", "production")
  render(page())
  await wait(10_000)
  expect(read).not.toHaveBeenCalled()
})

test.each([
  ["en", 'The script of this block needs the package “sample-slider”. Run “pnpm add sample-slider” in your project folder. Until then the script does not run. Some packages also need a start line in the pasted script.'],
  ["fr", 'Le script de ce bloc a besoin du paquet « sample-slider ». Lancez « pnpm add sample-slider » dans le dossier du projet. En attendant, le script ne s’exécute pas. Certains paquets ont aussi besoin d’une ligne de démarrage dans le script collé.'],
] as const)("the page of a block names the package that its script needs, until the site owner comes back from the terminal (%s)", async (locale, sentence) => {
  const missing = { ...is("ready"), packages: { card: ["sample-slider"], other: ["sample-motion"] } }
  read.mockResolvedValue(missing)
  render(page(missing), { locale })
  expect(screen.getByTestId("script-packages")).toHaveTextContent(sentence)
  expect(screen.getByText("Created Card")).toBeVisible()
  await wait()
  read.mockResolvedValue(is("ready"))
  await act(async () => { window.dispatchEvent(new Event("focus")) })
  await wait()
  expect(screen.queryByTestId("script-packages")).toBeNull()
  // Nothing is missing: coming back asks nothing more.
  const asked = read.mock.calls.length
  await act(async () => { window.dispatchEvent(new Event("focus")) })
  await wait()
  expect(read).toHaveBeenCalledTimes(asked)
})

test.each([
  ["en", "The script of this block needs the package “x && id”. Without it, the script does not run. Some packages also need a start line in the pasted script."],
  ["fr", "Le script de ce bloc a besoin du paquet « x && id ». Sans lui, le script ne s’exécute pas. Certains paquets ont aussi besoin d’une ligne de démarrage dans le script collé."],
] as const)("what is no name of a package comes without a command (%s)", (locale, sentence) => {
  render(page({ ...is("ready"), packages: { card: ["x && id"] } }), { locale })
  expect(screen.getByTestId("script-packages").textContent).toBe(sentence)
})
