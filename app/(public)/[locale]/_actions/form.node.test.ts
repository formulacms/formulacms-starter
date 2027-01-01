import { ConvexError } from "convex/values"
import { beforeEach, expect, test, vi } from "vitest"
import { questionsOf } from "@/convex/lib/blocks/formInputs"
import { writeMarks } from "@/lib/forms/answers"
import { FIXTURE_INPUTS_TYPE, fixtureInputs, fixtureInputsDef } from "@/test-utils/fixture-blocks"
import { sendFormAction } from "./form"

const mocks = vi.hoisted(() => ({ mutation: vi.fn(), refresh: vi.fn(), updateTag: vi.fn(), page: vi.fn(), menu: vi.fn(), origin: "https://site.test" }))
vi.mock("next/cache", () => ({ refresh: mocks.refresh, updateTag: mocks.updateTag }))
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: mocks.origin, host: "site.test", "x-forwarded-proto": "https", "user-agent": "A browser" }) }))
vi.mock("convex/nextjs", () => ({ fetchMutation: mocks.mutation, fetchQuery: async () => ({ languageVersion: 3 }) }))
vi.mock("@/lib/cms/public-page", () => ({ readPublicPage: mocks.page }))
vi.mock("@/lib/cms/public-menu", () => ({ readPublicMenu: mocks.menu }))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_INPUTS_TYPE, fixtureInputsDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_INPUTS_TYPE]: fixtureInputsDef } })
})

const OLD = { nameLabel: "Name", emailLabel: "Email", messageLabel: "Message", sendText: "Send" }
const marksOf = (texts: object) => writeMarks(questionsOf(fixtureInputs, { ...OLD, ...texts }))
const cached = (texts: object) => mocks.page.mockResolvedValue({ content: { en: { blocks: [{ id: "b1", type: FIXTURE_INPUTS_TYPE, enabled: true, primary: { ...OLD, ...texts } }] } } })
function sent(more: Record<string, string> = {}) {
  const data = new FormData()
  for (const [name, value] of Object.entries({
    $ACTION_REF_1: "", _form: fixtureInputsDef.formId, _page: "page1", _block: "b1", _locale: "en", _marks: marksOf({}), x_f7k2: "", name: "Ada", email: "ada@example.test", message: "Hello there", ...more,
  })) data.append(name, value)
  return sendFormAction({ status: "idle" }, data)
}
const VALUES = { name: ["Ada"], email: ["ada@example.test"], message: ["Hello there"] }

beforeEach(() => {
  vi.clearAllMocks(); mocks.origin = "https://site.test"
  vi.stubEnv("CONTACT_IP_PROOF_SECRET", "form-action-test-fixture")
  mocks.mutation.mockResolvedValue(null)
})

test("the browser gives answers, identifiers, the marks and the key, and nothing else goes to the mutation", async () => {
  expect(await sent({ _key: "k1", _price: "0" })).toEqual({ status: "sent" })
  expect(mocks.mutation.mock.calls[0]![1]).toEqual({
    formId: fixtureInputsDef.formId, pageId: "page1", blockId: "b1", locale: "en", marks: marksOf({}), key: "k1", trap: "", userAgent: "A browser",
    answers: Object.entries(VALUES).map(([name, [value]]) => ({ name, value })),
    ipHash: "unverified", ipHashExpiresAt: expect.any(Number), ipHashSignature: expect.stringMatching(/^[a-f0-9]{64}$/),
  })
  expect(mocks.refresh).not.toHaveBeenCalled()
})

test("each tick of a multiple choice goes to the mutation, and all of them come back", async () => {
  mocks.mutation.mockResolvedValueOnce({ kind: "throttled", retryAfter: 1 })
  const data = new FormData()
  for (const value of ["forms", "a11y"]) data.append("workshops", value)
  expect(await sendFormAction({ status: "idle" }, data)).toMatchObject({ status: "refused", values: { workshops: ["forms", "a11y"] } })
  expect(mocks.mutation.mock.calls[0]![1].answers).toEqual([{ name: "workshops", value: "forms" }, { name: "workshops", value: "a11y" }])
})

test("a refusal gives the answers back, also when the server cannot be reached or the site is paused", async () => {
  mocks.mutation.mockResolvedValueOnce({ kind: "answers", problems: { email: "email" } })
  expect(await sent()).toEqual({ status: "refused", refusal: { kind: "answers", problems: { email: "email" } }, values: VALUES, marks: marksOf({}) })
  mocks.mutation.mockRejectedValueOnce(new Error("no connection"))
  expect(await sent()).toEqual({ status: "refused", refusal: { kind: "network" }, values: VALUES, marks: marksOf({}) })
  mocks.mutation.mockRejectedValueOnce(new ConvexError({ code: "SITE_PAUSED" }))
  expect(await sent()).toEqual({ status: "refused", refusal: { kind: "unavailable" }, values: VALUES, marks: marksOf({}) })
  mocks.origin = "https://other.test"
  expect(await sent()).toEqual({ status: "refused", refusal: { kind: "unavailable" }, values: VALUES, marks: marksOf({}) })
  expect(mocks.mutation).toHaveBeenCalledTimes(3)
})

test("an old page is drawn again; the stored copy is dropped only when it is old itself", async () => {
  mocks.mutation.mockResolvedValue({ kind: "updated", problems: { name: "changed" } })
  cached({ nameLabel: "Your name" })
  expect(await sent()).toMatchObject({ status: "refused", refusal: { kind: "updated" }, values: VALUES, marks: marksOf({}) })
  expect([mocks.refresh.mock.calls.length, mocks.updateTag.mock.calls.length]).toEqual([1, 0])
  cached({})
  await sent()
  expect([mocks.refresh.mock.calls.length, mocks.updateTag.mock.calls.length]).toEqual([2, 1])
  expect(mocks.updateTag).toHaveBeenCalledWith("cms:pages")
})

test("a form in the menu names its item and no page; the stored copy of the menu is dropped only when it is old itself", async () => {
  mocks.mutation.mockResolvedValue({ kind: "updated", problems: { name: "changed" } })
  const menu = (texts: object) => mocks.menu.mockResolvedValue({ nav: [{ id: "quote", label: "Quote", panel: { columns: 1, sections: [], blocks: [{ id: "b1", type: FIXTURE_INPUTS_TYPE, enabled: true, primary: { ...OLD, ...texts } }] } }] })
  menu({ nameLabel: "Your name" })
  expect(await sent({ _page: "", _menu: "quote" })).toMatchObject({ status: "refused", refusal: { kind: "updated" }, values: VALUES })
  const given = mocks.mutation.mock.calls[0]![1]
  expect([given.menu, given.pageId]).toEqual(["quote", undefined])
  expect([mocks.refresh.mock.calls.length, mocks.updateTag.mock.calls.length]).toEqual([1, 0])
  menu({})
  await sent({ _page: "", _menu: "quote" })
  expect(mocks.updateTag.mock.calls).toEqual([["cms:menus"]])
  expect(mocks.page).not.toHaveBeenCalled()
})
