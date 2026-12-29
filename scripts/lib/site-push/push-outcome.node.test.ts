import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { failureLine } from "./block-uses"
import { backupOf } from "./block-uses.fixture"
import type { CommandResult, CommandRunner } from "./process"
import { pushSite } from "./push"
import { PushStore } from "./store"

/** What a site owner reads at the end of `pnpm site:prod`, and what the list of versions keeps. */

const backend = { deploymentName: "test-site", url: "https://test-site.convex.cloud" }
/** What `runCommand` answers when the upload of the pages, or another command that never prints PAGES_BUILT, fails. */
const failed: CommandResult = { code: 1, stdout: "", unsent: true }

let folder: string, root: string, home: string
let lines: string[], failingStep: string | undefined

const runner: CommandRunner = async (command, args) => {
  const step = [command, ...args].join(" ")
  if (failingStep && step.includes(failingStep)) return failed
  if (command === "git") return { code: 0, stdout: args[0] === "status" ? "" : "b".repeat(40) }
  if (args.includes("function-spec")) return { code: 0, stdout: JSON.stringify({ url: backend.url, functions: [] }) }
  if (args.includes("export")) await writeFile(args[args.indexOf("--path") + 1]!, "fixture backup", { mode: 0o600 })
  return { code: 0, stdout: command === "vercel" ? "https://fixture.vercel.app\n" : "" }
}
const push = (env: Record<string, string> = {}) => pushSite({
  root, home, env: { NODE_ENV: "test", ...env }, runner, print: (line) => lines.push(line),
  readZip: async () => backupOf({ siteSettings: [{ siteUrl: "https://bakery.example" }] }),
})
const refusal = () => push().then(() => "", (error: unknown) => failureLine("Push", error))
const lastVersion = async () =>
  (await (await PushStore.create({ root, home, backend, vercelProjectId: "prj_fixture" })).readRecords()).at(-1)

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(homedir(), ".formulacms-push-outcome-test-")))
  root = join(folder, "app")
  home = join(folder, "home")
  for (const path of [home, ...[".formulacms", ".vercel", "convex/_generated", "lib/blocks", "site"].map((name) => join(root, name))])
    await mkdir(path, { recursive: true })
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  await writeFile(join(root, ".vercel/project.json"), JSON.stringify({ projectId: "prj_fixture", orgId: "org_fixture" }))
  await writeFile(join(root, "lib/blocks/blocks.manifest.json"), JSON.stringify([
    { type: "price-list", label: "Price list", description: "Fixture", icon: "Box", group: "Fixture", origin: "system", admission: { exempt: [] } },
  ]))
  for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "// fixture")
  lines = []
  failingStep = undefined
})
afterEach(() => rm(folder, { recursive: true, force: true }))

test("when the upload of the pages fails, the owner reads that the backend is updated, and the version keeps that", async () => {
  failingStep = "vercel deploy"
  expect(await refusal()).toBe("The backend of your site is updated. It is not known which version of the pages is online. Page deployment failed (exit 1). Correct the problem, then run pnpm site:prod again. There is no earlier version to go back to.")
  expect((await lastVersion())?.steps).toMatchObject({ backend: "passed", pages: "failed" })
})

test("when only deleting the words of a removed field fails, the owner reads that the site is online and how to delete them", async () => {
  await writeFile(join(root, "site/removed-fields.json"), JSON.stringify([{ id: "2026-12-28-a1", block: "price-list", path: "primary.subtitle", date: "2026-12-28" }]))
  failingStep = "cms/removedFields:run"
  expect(await refusal()).toBe("Your site is online: https://bakery.example. Deleting the words of removed fields failed (exit 1). The words of the removed fields may still be there. Run pnpm site:prod again to delete them.")
  expect((await lastVersion())?.steps).toMatchObject({ backend: "passed", pages: "passed", words: "failed" })
})

test("the correct VERCEL_PROJECT_ID and VERCEL_ORG_ID let the site go online", async () => {
  await push({ VERCEL_PROJECT_ID: "prj_fixture", VERCEL_ORG_ID: "org_fixture" })
  expect(lines.at(-1)).toContain("Your site is online: https://bakery.example.")
})
