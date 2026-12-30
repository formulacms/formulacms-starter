import nextEnv from "@next/env"
import { main as pushMain } from "../../site-push"
import * as pushModule from "./push"
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { buildPushPages } from "../../site-push-build"
import { failureLine } from "./block-uses"
import { backupOf, livePage } from "./block-uses.fixture"
import { pushSite, pushBuildEnvironment, hasEarlierPush } from "./push"
import { PushStore, RESTORE_PENDING, type PushRecord } from "./store"
import { type CommandRunner, type CommandOptions } from "./process"
import type { BackupTables } from "./zip"

vi.mock("@next/env", () => ({ default: {
  initialEnv: { LOCAL_ORIGIN: "http://localhost:4000", SHELL_OVERRIDE: "shell" },
  loadEnvConfig: vi.fn(),
} }))

let fixture: string
let root: string
let home: string
let calls: { command: string; args: string[]; options: CommandOptions }[]
let lines: string[]
const backend = { deploymentName: "test-site", url: "https://test-site.convex.cloud" }
const sha = "b".repeat(40)
const previousSha = "a".repeat(40)
let fail: string | undefined
let dirty: boolean
let identityUrl: string
let tables: BackupTables
const readZip = async () => tables
const writeBlockList = (...entries: { type: string; archived?: boolean }[]) =>
  writeFile(join(root, "lib/blocks/blocks.manifest.json"), JSON.stringify(entries.map((entry) => ({
    label: entry.type, description: "Fixture", icon: "Box", group: "Fixture", origin: "system", admission: { exempt: [] }, ...entry,
  }))))
const runner: CommandRunner = async (command, args, options) => {
  calls.push({ command, args, options })
  const step = args.join(" ")
  if (fail && step.startsWith(fail)) {
    if (args.includes("export")) await writeFile(args[args.indexOf("--path") + 1], "partial fixture", { mode: 0o600 })
    return { code: 1, stdout: "fixture secret: never replayed" }
  }
  if (command === "git") return { code: 0, stdout: args[0] === "status" ? (dirty ? " M fixture.ts" : "") : sha }
  if (step.startsWith("exec convex function-spec")) return { code: 0, stdout: JSON.stringify({ url: identityUrl, functions: [] }) }
  if (step.startsWith("exec convex export")) {
    await writeFile(args[args.indexOf("--path") + 1], "fixture backup", { mode: 0o600 })
  }
  return { code: 0, stdout: command === "vercel" ? "https://fixture.vercel.app\n" : "" }
}
const storeFor = () => PushStore.create({ root, home, backend, vercelProjectId: "prj_fixture" })
const push = (env: Partial<NodeJS.ProcessEnv> = {}, run = runner) => pushSite({ root, home, env: { NODE_ENV: "test", ...env }, runner: run, readZip, print: (line) => lines.push(line) })
const seed = async (kind: PushRecord["kind"] = "push", steps: PushRecord["steps"] = { backend: "passed", pages: "passed" }) => {
  const store = await storeFor()
  return store.append({
    kind, utcTime: "2026-12-04T19:00:00.000Z", commitSha: previousSha, backend,
    vercelProjectId: "prj_fixture", backupPath: store.newBackupPath(), deploymentUrl: "https://previous.vercel.app", steps,
  })
}

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(homedir(), ".formulacms-push-run-test-")))
  root = join(fixture, "app")
  home = join(fixture, "home")
  await mkdir(join(root, ".formulacms"), { recursive: true })
  await mkdir(join(root, ".vercel"))
  await mkdir(join(root, "convex/_generated"), { recursive: true })
  await mkdir(home)
  await mkdir(join(root, "lib/blocks"), { recursive: true })
  await writeBlockList({ type: "rich-text" })
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  await writeFile(join(root, ".vercel/project.json"), JSON.stringify({ projectId: "prj_fixture", orgId: "org_fixture" }))
  for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) {
    await writeFile(join(root, "convex/_generated", name), "// fixture")
  }
  calls = []; lines = []; fail = undefined; dirty = false; identityUrl = backend.url; tables = new Map()
})
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(fixture, { recursive: true, force: true }) })

describe("site:prod", () => {
  test("runs checks, backs up, builds/pushes the backend, deploys prebuilt pages and records the result", async () => {
    await seed()
    const result = await push()
    expect(calls.filter((call) => call.command !== "git").map((call) => [call.command, ...call.args])).toEqual([
      ["pnpm", "typecheck"],
      ["pnpm", "check:factories"],
      ["vercel", "pull", "--yes", "--environment=production"],
      ["pnpm", "exec", "convex", "function-spec", "--prod"],
      ["pnpm", "exec", "convex", "export", "--prod", "--include-file-storage", "--path", result.backupPath],
      ["pnpm", "deploy:backend", "-y", "--cmd", "pnpm exec tsx scripts/site-push-build.ts", "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL"],
      ["vercel", "deploy", "--prebuilt", "--prod"],
    ])
    expect(calls.find((call) => call.args[0] === "deploy:backend")?.options.env).toMatchObject({
      FORMULACMS_PUSH_BUILD: "strict", FORMULACMS_PUSH_BACKEND_URL: backend.url,
    })
    expect(calls.find((call) => call.args.includes("export"))?.options.privateFiles).toBe(true)
    expect(calls.filter((call) => call.args[0] !== "deploy:backend").every((call) => call.options.env.FORMULACMS_PUSH_BUILD === "")).toBe(true)
    expect(result).toMatchObject({ number: 2, kind: "push", commitSha: sha, backend, vercelProjectId: "prj_fixture", deploymentUrl: "https://fixture.vercel.app", steps: { checks: "passed", backup: "passed", backend: "passed", pages: "passed" } })
    expect((await (await storeFor()).readRecords()).at(-1)).toEqual(result)
    expect(lines.join("\n")).toContain(`${result.backupPath} (14 bytes)`)
    expect(lines.join("\n")).not.toContain("fixture backup")
  })

  test("a failed production settings pull refuses before backup or backend changes", async () => {
    fail = "pull --yes"
    await expect(push()).rejects.toThrow("Vercel settings failed (exit 1).")
    expect(calls.filter((c) => c.command !== "git").map((c) => c.args[0])).toEqual(["typecheck", "check:factories", "pull"])
    expect(calls.at(-1)?.options.privateFiles).toBe(true)
    const store = await storeFor()
    expect(await store.readRecords()).toEqual([])
    expect(await readdir(store.backupsPath)).toEqual([])
  })

  test("first push turns strict OFF even if the caller set it, subsequent pushes turn it on", async () => {
    await push({ FORMULACMS_PUSH_BUILD: "strict" })
    expect(calls.find((c) => c.args[0] === "deploy:backend")?.options.env.FORMULACMS_PUSH_BUILD).toBe("")
    calls = []
    await push()
    expect(calls.find((c) => c.args[0] === "deploy:backend")?.options.env.FORMULACMS_PUSH_BUILD).toBe("strict")
    expect(pushBuildEnvironment({ NODE_ENV: "test", FORMULACMS_PUSH_BUILD: "strict" }, false, backend.url).FORMULACMS_PUSH_BUILD).toBe("")
  })

  test("a backup record or failed backend push does not count as an earlier push", async () => {
    const backup = await seed("backup")
    const failed = { ...backup, kind: "push" as const, steps: { backend: "failed" as const } }
    expect(hasEarlierPush([backup, failed])).toBe(false)
    await push()
    expect(calls.find((c) => c.args[0] === "deploy:backend")?.options.env.FORMULACMS_PUSH_BUILD).toBe("")
  })

  test.each([
    { CONVEX_DEPLOY_KEY: "prod:test-site|fixture" },
    { CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3910", CONVEX_SELF_HOSTED_ADMIN_KEY: "fixture" },
  ])("uses no --prod flag when environment settings choose the backend", async (env) => {
    await push(env)
    const backendCalls = calls.filter((c) => c.args.includes("convex") || c.args[0] === "deploy:backend")
    expect(backendCalls).toHaveLength(3)
    expect(backendCalls.every((c) => !c.args.includes("--prod") && !c.args.some((arg) => arg.includes("|fixture")))).toBe(true)
  })

  test("refuses a dirty tree before checks, backup or deployment", async () => {
    dirty = true
    await expect(push()).rejects.toThrow("not saved in Git yet")
    expect(calls.every((c) => c.command === "git")).toBe(true)
  })

  test("refuses missing project configuration or generated bindings", async () => {
    await rm(join(root, ".vercel/project.json"))
    await expect(push()).rejects.toThrow("Vercel project is missing")
    await writeFile(join(root, ".vercel/project.json"), '{"projectId":"prj_fixture"}')
    await rm(join(root, "convex/_generated"), { recursive: true })
    await expect(push()).rejects.toThrow("convex/_generated is not complete")
    expect(calls.every((c) => c.command === "git")).toBe(true)
  })

  test("refuses mismatched Vercel environment settings before checks", async () => {
    await expect(push({ VERCEL_PROJECT_ID: "prj_other" })).rejects.toThrow("does not match")
    await expect(push({ VERCEL_ORG_ID: "org_other" })).rejects.toThrow("does not match")
    expect(calls.every((c) => c.command === "git")).toBe(true)
  })

  test("refuses a reported URL that does not match the deploy key before export", async () => {
    identityUrl = "https://other.convex.cloud"
    await expect(push({ CONVEX_DEPLOY_KEY: "prod:test-site|fixture" })).rejects.toThrow("do not match")
    expect(calls.some((c) => c.args.includes("export"))).toBe(false)
  })

  test("refuses a record target mismatch and an unfinished restore before export", async () => {
    const store = await storeFor()
    const existing = await seed()
    await writeFile(store.recordsPath, JSON.stringify({ ...existing, vercelProjectId: "prj_other" }) + "\n")
    await expect(push()).rejects.toThrow("does not match your saved versions")
    await writeFile(store.markerPath, "{}", { mode: 0o600 })
    await expect(push()).rejects.toThrow(RESTORE_PENDING)
    expect(calls.some((c) => c.args.includes("export"))).toBe(false)
  })

  test("the source repository cannot run the command", async () => {
    await writeFile(join(root, ".formulacms/place.json"), '{"format":1,"place":"mother"}')
    await expect(push()).rejects.toThrow("never in the source repository")
    expect(calls).toEqual([])
  })

  test.each(["typecheck", "check:factories", "exec convex export", "deploy:backend"])(
    "stops after a failed %s, without deploying pages", async (step) => {
      fail = step
      await expect(push()).rejects.toThrow("failed")
      expect(calls.some((c) => c.command === "vercel" && c.args[0] !== "pull")).toBe(false)
      expect(lines.join("\n")).not.toContain("fixture secret")
      expect(lines.join("\n")).not.toContain("Your site is online")
      const records = await (await storeFor()).readRecords()
      expect(records).toHaveLength(step === "deploy:backend" ? 1 : 0)
      if (step === "deploy:backend") expect(records[0].steps.backend).toBe("failed")
      if (step === "exec convex export") expect(await readdir((await storeFor()).backupsPath)).toEqual([])
    }
  )

  test("a block that is not shown on the new pages stops before the backend and the pages change", async () => {
    const fault = 'The block "price-list" on the page /en/prices is not shown, because it has an error.'
    // Without the block the page build itself passes.
    const build = buildPushPages(root, { NODE_ENV: "test", NEXT_PUBLIC_CONVEX_URL: backend.url, FORMULACMS_PUSH_BACKEND_URL: backend.url },
      async (command) => ({ code: 0, stdout: "", ...(command === "vercel" ? { faults: [fault] } : {}) }))
    await expect(build).rejects.toThrow(fault)
  })

  test.each([
    { from: "the settings of the site", settings: "https://bakery.example", vercel: "https://old.example", shown: "https://bakery.example" },
    { from: "the Vercel settings", settings: "", vercel: "https://my-site.vercel.app", shown: "https://my-site.vercel.app" },
    { from: "the deployment, when no other is known", settings: "", vercel: "", shown: "https://fixture.vercel.app" },
  ])("the last line gives the address for visitors: $from", async ({ settings, vercel, shown }) => {
    tables = backupOf({ siteSettings: [{ siteUrl: settings }] })
    if (vercel) await writeFile(join(root, ".vercel/.env.production.local"), `NEXT_PUBLIC_SITE_URL="${vercel}"\n`)
    const { deploymentUrl } = await push()
    expect(deploymentUrl).toBe("https://fixture.vercel.app")
    expect(lines.at(-1)).toContain(`Your site is online: ${shown}. `)
  })

  test("a page deployment failure records the backup and tells the owner to fix forward", async () => {
    await seed()
    fail = "deploy --prebuilt"
    const failure = await push().then(() => "", (error: unknown) => failureLine("Push", error))
    expect(failure).toMatch(new RegExp(`^The backend of your site is updated\\. It is not known which version of the pages is online\\. Page deployment failed \\(exit 1\\)\\. Correct the problem, then run pnpm site:prod again\\. Or go back to the code of the version of .+ \\(number 1\\): run pnpm site:rollback 1\\.$`))
    const latest = (await (await storeFor()).readRecords()).at(-1)
    expect(latest?.steps).toMatchObject({ backend: "passed", pages: "failed" })
    expect(`${lines.join("\n")} ${failure}`).not.toMatch(/restore/i)
    expect(await readFile(latest!.backupPath, "utf8")).toBe("fixture backup")
  })

  test("pages that fail twice: the message names the version whose pages were online, not the failed one", async () => {
    await seed()
    await seed("push", { backend: "passed", pages: "failed" })
    fail = "deploy --prebuilt"
    await expect(push()).rejects.toThrow(/go back to the code of the version of .+ \(number 1\)/)
  })

  test("stops before the deploy while live pages use a block that the code no longer has, then goes on", async () => {
    tables = backupOf(livePage("home", "en", "Home", ["hero"]), livePage("about", "fr", "About", ["hero", "rich-text"]))
    await expect(push()).rejects.toThrow(/^Your site was not put online\. 2 pages use this block: Hero\. Remove it from these pages on the live site, then run pnpm site:prod again: Home \(English\), About \(French\)\.$/)
    expect(calls.some((c) => c.args[0] === "deploy:backend" || c.args[0] === "deploy")).toBe(false)
    expect((await (await storeFor()).readRecords()).at(-1)?.steps).toEqual({ checks: "passed", backup: "passed", backend: "not_run", pages: "not_run" })
    // The owner removed the block and published; the old versions stay in history.
    tables = backupOf(livePage("home", "en", "Home", ["hero"], []), livePage("about", "fr", "About", ["hero", "rich-text"], ["rich-text"]))
    expect((await push()).steps.backend).toBe("passed")
  })

  test("a change of the default language that is not finished stops before the backend and the pages change", async () => {
    // With one language, and with the Multilingual module.
    for (const open of ["activeTransitionId", "activeDefaultMigrationId"]) {
      tables = new Map([["siteLanguageAuthority", new Map([["a", { _id: "a", _creationTime: 1, currentLocale: "en", [open]: "b" }]])]])
      await expect(push()).rejects.toThrow("The change of the default language is not finished. Finish it in the admin under Languages, then run pnpm site:prod again. Nothing was put online.")
    }
    expect(calls.some((call) => call.args[0] === "deploy:backend" || call.args[0] === "deploy")).toBe(false)
    tables = new Map([["siteLanguageAuthority", new Map([["a", { _id: "a", _creationTime: 1, currentLocale: "fr", lastCommittedTransitionId: "b" }]])]])
    await push()
    expect(lines.at(-1)).toMatch(/^Your site is online/)
  })

  test("the way back is named only when an earlier version with other code was online", async () => {
    const back = "To go back to the previous code, run pnpm site:rollback."
    await seed("push", { backend: "passed", pages: "failed" })
    await push()
    await push()
    expect(lines).not.toContain(back)
    await seed()
    await push()
    expect(lines.at(-1)).toBe(back)
  })

  test("a block that is archived in the code does not stop the push", async () => {
    await writeBlockList({ type: "rich-text" }, { type: "hero", archived: true })
    tables = backupOf(livePage("home", "en", "Home", ["hero"]))
    expect((await push()).steps.backend).toBe("passed")
  })

  const backupPaths = async () => {
    const { backupsPath } = await storeFor()
    return (await readdir(backupsPath)).map((name) => join(backupsPath, name))
  }

  test.each(["a block that the code does not have", "deploy:backend"])("three pushes refused by %s leave the last good backup and at most one more", async (step) => {
    await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":1}')
    const good = await push()
    if (step === "deploy:backend") fail = step
    else tables = backupOf(livePage("home", "en", "Home", ["hero"]))
    for (let run = 0; run < 3; run++) await expect(push()).rejects.toThrow()
    expect(await backupPaths()).toContain(good.backupPath)
    expect(await backupPaths()).toHaveLength(2)
  })

  test("the list of versions is missing: refused pushes never delete a backup that it does not name", async () => {
    await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":1}')
    const store = await storeFor()
    const old = [1, 2, 3].map(() => store.newBackupPath())
    for (const path of old) await writeFile(path, "old backup")
    fail = "deploy:backend"
    for (let run = 0; run < 2; run++) await expect(push()).rejects.toThrow()
    expect(await backupPaths()).toEqual(expect.arrayContaining(old))
    expect(await backupPaths()).toHaveLength(4)
  })

  test("pages that failed, then a refused push: the backups of the last version online and of the version that site:restore takes stay", async () => {
    await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":1}')
    const good = await push()
    for (fail of ["deploy --prebuilt", "deploy --prebuilt", "deploy:backend", "deploy:backend"]) await expect(push()).rejects.toThrow("failed")
    const records = await (await storeFor()).readRecords()
    expect(await backupPaths()).toEqual(expect.arrayContaining([good.backupPath, records[2].backupPath]))
    expect(await backupPaths()).toHaveLength(3)
  })

  test("a connection that is lost after the backend update began does not say that the site is unchanged", async () => {
    await seed()
    const lost: typeof runner = async (command, args, options) =>
      args[0] === "deploy:backend" ? { code: 1, stdout: "", unsure: true } : runner(command, args, options)
    const failure = await push({}, lost).then(() => "", (error: unknown) => failureLine("Push", error))
    expect(failure).toBe("It is not known which version of your site is online. The update of the backend began, but its end was not confirmed. Run pnpm site:prod again.")
    expect((await (await storeFor()).readRecords()).at(-1)).toMatchObject({ steps: { backend: "failed", pages: "not_run" } })
  })

  test("a first-push page failure never invents an earlier commit", async () => {
    fail = "deploy --prebuilt"
    await expect(push()).rejects.toThrow("Page deployment failed (exit 1). Correct the problem, then run pnpm site:prod again. There is no earlier version to go back to.")
  })
})

describe("the build wrapper", () => {
  test("the CLI parent passes pre-dotenv shell provenance through Convex to its page-build child", async () => {
    await writeFile(join(root, ".env.local"), "LOCAL_ORIGIN=http://localhost:3000\nNEXT_PUBLIC_SITE_URL=$LOCAL_ORIGIN\nSHELL_OVERRIDE=file\n")
    await writeFile(join(root, ".vercel/.env.production.local"), "NEXT_PUBLIC_SITE_URL=https://site.example\n")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    vi.spyOn(nextEnv, "loadEnvConfig").mockImplementation(() => {
      vi.stubEnv("LOCAL_ORIGIN", "http://localhost:4000")
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:4000")
      vi.stubEnv("SHELL_OVERRIDE", "shell")
      return { combinedEnv: process.env, parsedEnv: {}, loadedEnvFiles: [] }
    })
    const actualPush = pushModule.pushSite
    vi.spyOn(pushModule, "pushSite").mockImplementation((options) => actualPush({ ...options, home, runner, readZip, print: () => {} }))
    await pushMain([])
    const childEnv = calls.find((call) => call.args[0] === "deploy:backend")!.options.env
    expect(JSON.parse(childEnv.FORMULACMS_PUSH_SHELL_KEYS!)).toEqual(["LOCAL_ORIGIN", "SHELL_OVERRIDE"])
    const buildRunner = vi.fn<CommandRunner>(async () => ({ code: 0, stdout: "" }))
    // Convex injects --cmd-url-env-var-name after inheriting the parent env.
    await buildPushPages(root, { ...childEnv, NEXT_PUBLIC_CONVEX_URL: backend.url }, buildRunner)
    expect(buildRunner.mock.calls[0][2].env).not.toHaveProperty("NEXT_PUBLIC_SITE_URL")
    expect(buildRunner.mock.calls[0][2].env).toMatchObject({ LOCAL_ORIGIN: "http://localhost:4000", SHELL_OVERRIDE: "shell" })
  })

  test("drops file-sourced development dotenv values for pages, preserves shell overrides and pins target and strict mode", async () => {
    await writeFile(join(root, ".env.local"), 'NEXT_PUBLIC_SITE_URL="http://localhost:3000"\nNEXT_PUBLIC_CONVEX_URL=https://dev.convex.cloud\nFORMULACMS_PUSH_BUILD=strict\n')
    await writeFile(join(root, ".env"), 'SHARED_DEV_VALUE=development\nSHELL_OVERRIDE=development\n')
    const env = {
      NODE_ENV: "test" as const, NEXT_PUBLIC_SITE_URL: "http://localhost:3000", SHARED_DEV_VALUE: "development",
      SHELL_OVERRIDE: "production", FORMULACMS_PUSH_SHELL_KEYS: JSON.stringify(["SHELL_OVERRIDE"]), NEXT_PUBLIC_CONVEX_URL: backend.url,
      FORMULACMS_PUSH_BACKEND_URL: backend.url, FORMULACMS_PUSH_BUILD: "strict",
    }
    const buildRunner = vi.fn<CommandRunner>(async () => ({ code: 0, stdout: "" }))
    await buildPushPages(root, env, buildRunner)
    const childEnv = buildRunner.mock.calls[0][2].env
    expect(childEnv.NEXT_PUBLIC_SITE_URL).toBe("")
    expect(childEnv.SHARED_DEV_VALUE).toBe("")
    expect(childEnv).toMatchObject({ NEXT_PUBLIC_CONVEX_URL: backend.url, SHELL_OVERRIDE: "production", FORMULACMS_PUSH_BUILD: "strict" })
    expect(env.NEXT_PUBLIC_SITE_URL).toBe("http://localhost:3000")
  })

  test("checks the injected URL before starting the only Vercel build", async () => {
    const env = { NODE_ENV: "test" as const, NEXT_PUBLIC_CONVEX_URL: backend.url, FORMULACMS_PUSH_BACKEND_URL: backend.url, FORMULACMS_PUSH_BUILD: "strict" }
    const buildRunner = vi.fn<CommandRunner>(async () => ({ code: 0, stdout: "" }))
    await buildPushPages(root, env, buildRunner)
    expect(buildRunner.mock.calls.map(([command, args]) => [command, ...args])).toEqual([
      ["vercel", "build", "--prod", "--yes"], ["git", "status", "--porcelain", "--untracked-files=all"],
    ])
    buildRunner.mockClear()
    await expect(buildPushPages(root, { ...env, NEXT_PUBLIC_CONVEX_URL: "https://other.convex.cloud" }, buildRunner)).rejects.toThrow("Nothing was put online.")
    expect(buildRunner).not.toHaveBeenCalled()
  })

  test("refuses backend push when the build leaves uncommitted source changes", async () => {
    const env = { NODE_ENV: "test" as const, NEXT_PUBLIC_CONVEX_URL: backend.url, FORMULACMS_PUSH_BACKEND_URL: backend.url }
    const buildRunner: CommandRunner = async (command) => ({ code: 0, stdout: command === "git" ? " M generated.ts" : "" })
    await expect(buildPushPages(root, env, buildRunner)).rejects.toThrow("build changed")
  })

})
