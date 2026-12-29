import { afterEach, expect, test, vi } from "vitest"
import { newerVersion } from "./newest-version"

// A site made with 0.5.10. GitHub answers with the releases of a case.
vi.mock("@/engine.manifest.json", () => ({ default: { engineVersion: "0.5.10" } }))

type Release = { tag_name: string; draft?: boolean; prerelease?: boolean }

function github(...releases: Release[]) {
  const answer = releases.map((release) => ({ draft: false, prerelease: false, ...release }))
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(answer)))
}

afterEach(() => vi.unstubAllGlobals())

test("a newer version is found, wherever it stands in the list", async () => {
  github({ tag_name: "v0.5.11" }, { tag_name: "v0.6.0" }, { tag_name: "v0.5.10" })
  expect(await newerVersion()).toBe("0.6.0")
})

test("the same version, or a site newer than GitHub: nothing", async () => {
  github({ tag_name: "v0.5.10" }, { tag_name: "v0.5.9" })
  expect(await newerVersion()).toBeNull()
  // Text order would put 0.5.9 above 0.5.10.
  github({ tag_name: "v0.5.9" })
  expect(await newerVersion()).toBeNull()
})

test("a draft or a trial release does not count", async () => {
  github(
    { tag_name: "v0.7.0", draft: true },
    { tag_name: "v0.6.0", prerelease: true },
    { tag_name: "v0.6.0-rc.1" },
    { tag_name: "v0.5.10" }
  )
  expect(await newerVersion()).toBeNull()
})

test("no network, or GitHub refuses (403): nothing", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed") }))
  expect(await newerVersion()).toBeNull()
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "API rate limit exceeded" }, { status: 403 })))
  expect(await newerVersion()).toBeNull()
})

test("GitHub does not answer: given up after 1.5 seconds", async () => {
  vi.stubGlobal("fetch", vi.fn((_url: string, { signal }: RequestInit) =>
    new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)))
  ))
  const start = Date.now()
  expect(await newerVersion()).toBeNull()
  expect(Date.now() - start).toBeLessThan(2_500)
})
