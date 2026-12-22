import { ChildProcess, spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { expect, test, vi } from "vitest"
import { strictPushBuildReadError } from "../../../lib/cms/cache"
import { checkedCommand, pageBuildEnvironment, runCommand, withShellProvenance } from "./process"

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>()
  return { ...actual, spawn: vi.fn(actual.spawn) }
})

test.each(["convex", "vercel", "pnpm", "git"])("%s children cannot wait for hidden input", async (command) => {
  const child = Object.assign(new ChildProcess(), { stdout: new PassThrough(), stderr: new PassThrough() })
  vi.mocked(spawn).mockImplementationOnce(() => {
    queueMicrotask(() => child.emit("close", 0))
    return child
  })
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  await runCommand(command, ["fixture"], options)
  expect(spawn).toHaveBeenLastCalledWith(command, ["fixture"], {
    ...options, stdio: ["ignore", "pipe", "pipe"],
  })
})

test("exports inherit a private umask and child output is captured, never replayed", async () => {
  const root = await realpath(await mkdtemp(join(homedir(), ".formulacms-push-process-test-")))
  try {
    const path = join(root, "fixture.zip")
    const mask = process.umask()
    const result = await runCommand(process.execPath, [
      "-e", "require('node:fs').writeFileSync(process.argv[1], 'fixture'); process.stdout.write('captured'); process.stderr.write('private fixture output')", path,
    ], { cwd: root, env: { NODE_ENV: "test" }, privateFiles: true })
    expect(result).toEqual({ code: 0, stdout: "captured" })
    expect(process.umask()).toBe(mask)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await readFile(path, "utf8")).toBe("fixture")
  } finally { await rm(root, { recursive: true, force: true }) }
})

test("a failed child exposes only the step and exit, never its output", async () => {
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  await expect(checkedCommand(async () => ({ code: 1, stdout: "private fixture output" }), "Backup", "fixture", [], options))
    .rejects.toThrow("Backup failed (exit 1).")
  await expect(checkedCommand(async () => ({ code: null, stdout: "" }), "Backup", "fixture", [], options))
    .rejects.toThrow("Backup was interrupted.")
})

test.each([
  { name: "settings", key: "cms.settings.getSiteConfig", label: "cms.settings.getSiteConfig" },
  { name: "French page", key: "cms-pageid:fr:équipe", label: "cms-pageid:fr:équipe" },
  { name: "200 characters", key: "a".repeat(200), label: "a".repeat(200) },
  { name: "201 characters", key: "a".repeat(201), label: `${"a".repeat(200)}...` },
  { name: "32 image storage IDs", key: ["cms-storage-urls", ...Array.from({ length: 32 }, (_, index) => String(index).padStart(32, "a"))].join(":"),
    label: `${["cms-storage-urls", ...Array.from({ length: 32 }, (_, index) => String(index).padStart(32, "a"))].join(":").slice(0, 200)}...` },
  { name: "characters outside the diagnostic filter", key: "cms-pageid:fr:équipe?draft=1#intro &more\n", label: "cms-pageid:fr:équipe_draft_1_intro__more_" },
])("the strict-build read key $name and instruction reach the owner without raw provider errors", async ({ key, label }) => {
  const instruction = strictPushBuildReadError(key, new Error("private provider failure")).message
  expect(instruction).toBe(`Push build could not read ${label}. Push in two steps: first push the new backend function without using it in pages, then push the pages that use it.`)
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  const args = ["-e", "process.stderr.write('private fixture before\\n' + process.argv[1] + '\\nprivate fixture after'); process.exitCode = 1", instruction]
  const result = await runCommand(process.execPath, args, options)
  expect(result.diagnostic).toBe(instruction)
  await expect(checkedCommand(async () => result, "Build", "fixture", [], options))
    .rejects.toThrow(`Build failed (exit 1). ${instruction}`)
})

// Assert our environment adapter only; Next/Vercel's dotenv loading is upstream.
test.each([
  { name: ".env.local", production: true, inherited: "development", expected: undefined },
  { name: ".env.local", production: false, inherited: "development", expected: "" },
  { name: ".env", production: true, inherited: "development", expected: undefined },
  { name: ".env", production: false, inherited: "development", expected: "" },
  { name: ".env.local", production: true, inherited: "shell", expected: "shell" },
  { name: ".env.local", production: false, inherited: "shell", expected: "shell" },
  { name: ".env.local", production: true, value: "$LOCAL_ORIGIN", inherited: "http://localhost:3000", expected: undefined },
  { name: ".env.local", production: false, value: "$LOCAL_ORIGIN", inherited: "http://localhost:3000", expected: "" },
  { name: ".env.local", production: true, value: "${LOCAL_ORIGIN}", inherited: "http://localhost:3000", expected: undefined },
  { name: ".env.local", production: false, value: "${LOCAL_ORIGIN}", inherited: "http://localhost:3000", expected: "" },
  { name: ".env", production: true, value: "$LOCAL_ORIGIN", inherited: "http://localhost:3000", expected: undefined },
  { name: ".env", production: false, value: "$LOCAL_ORIGIN", inherited: "http://localhost:3000", expected: "" },
  { name: ".env", production: true, value: "${LOCAL_ORIGIN}", inherited: "http://localhost:3000", expected: undefined },
  { name: ".env", production: false, value: "${LOCAL_ORIGIN}", inherited: "http://localhost:3000", expected: "" },
  { name: ".env.local", production: true, value: "$LOCAL_ORIGIN", inherited: "shell", expected: "shell" },
  { name: ".env.local", production: true, value: "$LOCAL_ORIGIN", inherited: "http://localhost:4000", expected: undefined },
  { name: ".env.local", production: false, value: "$LOCAL_ORIGIN", inherited: "http://localhost:4000", expected: "" },
  { name: ".env.local", production: true, inherited: "development", directShell: true, expected: "development" },
  { name: ".env.local", production: false, inherited: "", directShell: true, expected: "" },
  { name: ".env.local", production: false, value: "${LOCAL_ORIGIN}", inherited: "shell", expected: "shell" },
])("production adapter $name / pulled=$production / inherited=$inherited / value=$value", async ({ name, production, inherited, expected, value = "development", directShell = inherited === "shell" }) => {
  const root = await realpath(await mkdtemp(join(homedir(), ".formulacms-env-test-")))
  try {
    const checkout = join(root, "checkout")
    await mkdir(join(checkout, ".vercel"), { recursive: true })
    await writeFile(join(root, name), `LOCAL_ORIGIN=http://localhost:3000\nNEXT_PUBLIC_SITE_URL=${value}\nNEXT_PUBLIC_CONVEX_URL=development\nFORMULACMS_PUSH_BUILD=strict\n`)
    await writeFile(join(checkout, ".vercel/.env.production.local"), production ? 'NEXT_PUBLIC_SITE_URL="production"\n' : "")
    const shell = { LOCAL_ORIGIN: "http://localhost:4000", ...(directShell ? { NEXT_PUBLIC_SITE_URL: inherited } : {}) }
    const env = await withShellProvenance(root, { NODE_ENV: "test", ...shell, NEXT_PUBLIC_SITE_URL: inherited,
      NEXT_PUBLIC_CONVEX_URL: "development", FORMULACMS_PUSH_BUILD: "strict" }, shell)
    expect(JSON.parse(env.FORMULACMS_PUSH_SHELL_KEYS!)).toEqual(directShell ? ["LOCAL_ORIGIN", "NEXT_PUBLIC_SITE_URL"] : ["LOCAL_ORIGIN"])
    const parentEnv = { ...process.env }
    const result = await pageBuildEnvironment(root, env, "https://fixture.convex.cloud", checkout)
    if (expected === undefined) expect(result).not.toHaveProperty("NEXT_PUBLIC_SITE_URL")
    else expect(result.NEXT_PUBLIC_SITE_URL).toBe(expected)
    expect(result).toMatchObject({ NEXT_PUBLIC_CONVEX_URL: "https://fixture.convex.cloud", FORMULACMS_PUSH_BUILD: "strict" })
    expect(env.NEXT_PUBLIC_SITE_URL).toBe(inherited)
    expect((await pageBuildEnvironment(root, env, "https://fixture.convex.cloud")).NEXT_PUBLIC_SITE_URL).toBe(directShell ? inherited : "")
    expect(process.env).toEqual(parentEnv)
  } finally { await rm(root, { recursive: true, force: true }) }
})
