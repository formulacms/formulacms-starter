import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { blockProfileAny } from "@/test-utils/block-profile"
// @vitest-environment node
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  requireInstallationOwner: vi.fn(),
  mutation: vi.fn(),
  archive: vi.fn(),
  query: vi.fn(),
  revalidate: vi.fn(),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }))
vi.mock("@/lib/auth/server", () => ({
  requireAuth: mocks.requireAuth,
  fetchAuthMutation: mocks.mutation,
  fetchAuthQuery: mocks.query,
}))
vi.mock("@/lib/owner-server", () => ({
  requireInstallationOwner: mocks.requireInstallationOwner,
}))
// The operation has its own test (archive.node.test.ts); here it must not write
// in the files of this repository.
vi.mock("@/lib/blocks/authoring/persist", async (original) => ({
  ...(await original<typeof import("@/lib/blocks/authoring/persist")>()),
  setBlockArchived: mocks.archive,
}))
vi.mock("./gate", () => ({ runBlockGate: vi.fn(), runDeletionGate: vi.fn() }))

import { setBlockArchivedAction } from "./actions"

const requests = INSTALLED_BLOCK_TYPES.flatMap((type) =>
  [true, false].map((archived) => ({ type, archived }))
)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireAuth.mockResolvedValue(undefined)
  mocks.requireInstallationOwner.mockResolvedValue(undefined)
})
afterEach(() => vi.unstubAllEnvs())

describe.skipIf(requests.length === 0).each(["development", "test"] as const)("%s archive/restore", blockProfileAny(requests.map(({ type }) => type)), (env) => {
  beforeEach(() => vi.stubEnv("NODE_ENV", env))

  test.skipIf(requests.length === 0).each(requests)(
    "forwards $type archived=$archived for the owner", blockProfileAny(requests.map(({ type }) => type)),
    async (args) => {
      vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3210")
      await expect(setBlockArchivedAction(args)).resolves.toEqual({ status: "done" })
      expect(mocks.requireAuth).toHaveBeenCalledWith(
        "Sign in to manage blocks."
      )
      expect(mocks.requireInstallationOwner).toHaveBeenCalledWith(
        "Only the installation owner can edit blocks."
      )
      expect(mocks.archive).toHaveBeenCalledExactlyOnceWith(args.type, args.archived, { address: "http://127.0.0.1:3210", read: expect.any(Function), readUsage: expect.any(Function) })
      mocks.query.mockResolvedValue({ archivedTypes: [args.type] })
      expect(await mocks.archive.mock.calls[0]![2].read()).toEqual([args.type])
      expect(getFunctionName(mocks.query.mock.calls[0]![0])).toBe("cms/blocks:getBlockAuthoringState")
      await mocks.archive.mock.calls[0]![2].readUsage()
      expect(getFunctionName(mocks.query.mock.calls[1]![0])).toBe("cms/blockLibrary:getBlockUsageSummary")
      expect(mocks.query.mock.calls[1]![1]).toEqual({ type: args.type })
      expect(mocks.revalidate.mock.calls).toEqual([
        ["/admin/blocks"],
        [`/admin/blocks/${args.type}`],
      ])
      const order = [
        mocks.requireAuth,
        mocks.requireInstallationOwner,
        mocks.archive,
        mocks.revalidate,
      ].map((mock) => mock.mock.invocationCallOrder[0])
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(mocks.mutation).not.toHaveBeenCalled()
    }
  )
})

test.each(["BLOCK_TYPE_REFERENCED_BY_PUBLICATION", "BLOCK_USAGE_CHECK_INCOMPLETE"])(
  "answers blocked for %s, so that the dialog stays with the pages",
  async (code) => {
    vi.stubEnv("NODE_ENV", "development")
    mocks.archive.mockRejectedValue(new ConvexError(code))
    await expect(setBlockArchivedAction({ type: "quote-card", archived: true })).resolves.toEqual({ status: "blocked" })
    expect(mocks.revalidate).not.toHaveBeenCalled()
  }
)

test.skipIf(requests.length === 0).each(requests)(
  "production refuses $type archived=$archived before any write", blockProfileAny(requests.map(({ type }) => type)),
  async (args) => {
    vi.stubEnv("NODE_ENV", "production")
    await expect(setBlockArchivedAction(args)).rejects.toThrow(
      "Block edits is only available in local development."
    )
    expect(mocks.requireAuth).toHaveBeenCalledOnce()
    expect(mocks.requireInstallationOwner).not.toHaveBeenCalled()
    expect(mocks.archive).not.toHaveBeenCalled()
    expect(mocks.query).not.toHaveBeenCalled()
    expect(mocks.revalidate).not.toHaveBeenCalled()
  }
)

test.each(["authentication", "owner"] as const)(
  "%s refusal prevents writes",
  async (guard) => {
    vi.stubEnv("NODE_ENV", "development")
    const error = new Error(`${guard} refused`)
    if (guard === "authentication") mocks.requireAuth.mockRejectedValue(error)
    else mocks.requireInstallationOwner.mockRejectedValue(error)
    await expect(setBlockArchivedAction(requests[0] ?? { type: "uninstalled-fixture", archived: false })).rejects.toBe(error)
    expect(mocks.archive).not.toHaveBeenCalled()
    expect(mocks.revalidate).not.toHaveBeenCalled()
    if (guard === "authentication") {
      expect(mocks.requireInstallationOwner).not.toHaveBeenCalled()
    }
  }
)

// BB1: authorization still precedes the local place boundary.
test.each([undefined, "{"])("BB1 archive refuses missing or damaged place (%s)", async (marker) => {
  const previous = process.cwd()
  const root = mkdtempSync(join(tmpdir(), "bb1-archive-"))
  try {
    if (marker !== undefined) {
      mkdirSync(join(root, ".formulacms"))
      writeFileSync(join(root, ".formulacms/place.json"), marker)
    }
    process.chdir(root)
    vi.stubEnv("NODE_ENV", "development")
    mocks.archive.mockImplementation((await vi.importActual<typeof import("@/lib/blocks/authoring/persist")>("@/lib/blocks/authoring/persist")).setBlockArchived)
    await expect(setBlockArchivedAction({type: "quote-card", archived: true})).rejects.toThrow("Blocks can't be changed: the file .formulacms/place.json is missing or damaged. To restore it, run git checkout -- .formulacms/place.json.")
    expect(mocks.query).not.toHaveBeenCalled()
  } finally {
    process.chdir(previous)
    rmSync(root, {recursive: true, force: true})
  }
})
