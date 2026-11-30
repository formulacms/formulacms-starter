// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest"
const mocks = vi.hoisted(() => ({ local: vi.fn(), route: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/assert-local-dev", () => ({ isLocalDevelopment: mocks.local }))
vi.mock("@/app/(core)/admin/(authenticated)/pages/local-ai-routing", () => ({ loadLocalToolEngine: mocks.route }))
import { ADMIN_AI_WRITING_SERVER_BINDING } from "./contributions/ai-writing.server"

beforeEach(() => { vi.clearAllMocks() })

test("outside local development every route is null, with no local state read", async () => {
  mocks.local.mockReturnValue(false)
  expect(await ADMIN_AI_WRITING_SERVER_BINDING!.loadRouteData()).toEqual({ pageCreation: null, editorialCopy: null, structuredOutlineMeta: null })
  expect(mocks.route).not.toHaveBeenCalled()
})

test("Page creator has a separate route and Writing keeps both existing bindings", async () => {
  mocks.local.mockReturnValue(true)
  const writing = { engine: "claude", ready: false, status: "signed-out", modelsReady: false }
  const pageCreator = { engine: "codex", ready: true, status: "plan", modelsReady: true }
  mocks.route.mockImplementation(async (id: string) => id === "pageCreator" ? pageCreator : writing)
  const routes = await ADMIN_AI_WRITING_SERVER_BINDING!.loadRouteData()
  expect(mocks.route.mock.calls.map(([id]) => id)).toEqual(["writing", "pageCreator"])
  expect(routes.pageCreation).toBe(pageCreator)
  expect(routes.editorialCopy).toBe(writing)
  expect(routes.structuredOutlineMeta).toBe(writing)
})
