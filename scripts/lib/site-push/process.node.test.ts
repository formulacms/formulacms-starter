import { ChildProcess, spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { expect, test, vi } from "vitest"
import { strictPushBuildReadError } from "../../../lib/cms/cache"
import { checkedCommand, pageBuildEnvironment, PAGES_BUILT, runCommand, withShellProvenance } from "./process"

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

test("the long answer of convex function-spec stays whole", async () => {
  const answer = "process.stdout.write(JSON.stringify({ url: 1, functions: Array(6e6).fill(0) }))"
  const { stdout } = await runCommand(process.execPath, ["-e", answer], { cwd: process.cwd(), env: { NODE_ENV: "test" } })
  expect(JSON.parse(stdout).url).toBe(1)
})

test.each([
  { name: "after the page build", text: PAGES_BUILT, code: 1, unsure: true },
  { name: "after the page build, with the exit of an interruption", text: PAGES_BUILT, code: 130, unsure: true },
  { name: "in the page build", text: "vercel build failed", code: 1, unsent: true },
  { name: "with a schema that does not fit", text: `${PAGES_BUILT}\n✖ Schema validation failed.`, code: 1 },
  { name: "with a push that was refused at its start", text: `${PAGES_BUILT}\nError: Unable to start push to http://127.0.0.1`, code: 1 },
  { name: "never", text: PAGES_BUILT, code: 0 },
])("a deployment that fails $name: unsure is $unsure, unsent is $unsent", async ({ text, code, unsure, unsent }) => {
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  const result = await runCommand(process.execPath, ["-e", "console.error(process.argv[1]); process.exitCode = Number(process.argv[2])", text, String(code)], options)
  expect(result.unsure).toBe(unsure)
  expect(result.unsent).toBe(unsent)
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
  expect(instruction).toBe(`The build could not read ${label} from the live site. Put your site online in two steps: first with the new backend function but without a page that uses it, then with the pages that use it.`)
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  const args = ["-e", "process.stderr.write('private fixture before\\n' + process.argv[1] + '\\nprivate fixture after'); process.exitCode = 1", instruction]
  const result = await runCommand(process.execPath, args, options)
  expect(result.diagnostic).toBe(instruction)
  await expect(checkedCommand(async () => result, "Build", "fixture", [], options))
    .rejects.toThrow(`Build failed (exit 1). ${instruction}`)
})

test("a wrong value in site/allow.json: the owner reads the sentence, and nothing else of the build", async () => {
  const sentence = 'The file site/allow.json has a wrong value in "forms", "http://buttondown.com": write the exact https address without a path, such as "https://example.com".'
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  const args = ["-e", "process.stderr.write('private fixture before\\nError: ' + process.argv[1] + '\\n    at private.ts:1'); process.exitCode = 1", sentence]
  const message = await checkedCommand(runCommand, "Build", process.execPath, args, options).catch((error: Error) => error.message)
  expect(message).toBe(`Build failed (exit 1). ${sentence}`)
})

const place = "\n    at site/blocks/price-list/renderer.tsx:11"
const log = (sentence: string) => `${sentence} Error: No mark for Vera's order\n    at ad (components/ui/badge.tsx:4:2)\n    at x (site/blocks/price-list/renderer.tsx:11:38)\n    at y (site/blocks/price-list/renderer.tsx:30:1)\n`
const onPrices = 'The block "price-list" on the page /en/prices is not shown, because it has an error.'
test.each([
  { name: "a block on two pages, one of them twice", code: 0, stderr: log(onPrices) + log(onPrices) + log(onPrices.replace("/en/prices", "/fr/équipe")), names: [onPrices + place, onPrices.replace("/en/prices", "/fr/équipe") + place] },
  { name: "the footer", code: 0, stderr: "The footer of the site is not shown, because it has an error. Error: Vera's order\n    at a (site/footer/index.tsx:7:3)\n", names: ["The footer of the site is not shown, because it has an error.\n    at site/footer/index.tsx:7"] },
  { name: "the scripts", code: 0, stderr: "The scripts of the site do not run, because they have an error. Error: Vera's order\n    at a (site/scripts.tsx:7:3)\n", names: ["The scripts of the site do not run, because they have an error.\n    at site/scripts.tsx:7"] },
  { name: "a block that fails for every value", code: 1, stderr: "Block field coverage unverified: site/blocks/price-list/renderer.tsx (block price-list, presentation default) could not render.\n  Vera's order\n", names: ['The block "price-list" is not shown, because it has an error.'] },
])("a page build without $name stops and names it, never the message of the error", async ({ code, stderr, names }) => {
  const options = { cwd: process.cwd(), env: { NODE_ENV: "test" as const } }
  const args = (text: string) => ["-e", "process.stderr.write(process.argv[1]); process.exitCode = Number(process.argv[2])", text]
  const stop = (text: string, exit: number) => checkedCommand(runCommand, "Build", process.execPath, [...args(text), String(exit)], options).then(() => "", (error: Error) => error.message)
  const message = await stop(stderr, code)
  expect(message.split("\nThe live site was not changed.")[0]).toBe(["The new pages have an error.", ...names].join("\n"))
  // `convex deploy` passes on what our build script prints: site:prod reads the same names in it.
  expect(await stop(`The build of your pages failed: ${message}\n`, 1)).toBe(message)
  expect(message).not.toContain("Vera")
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
