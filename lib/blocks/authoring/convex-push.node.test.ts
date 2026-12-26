import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createConvexRunner } from "../../../scripts/lib/local-setup"
import { pushToDevelopmentBackend } from "./convex-push"

const CLOUD = "CONVEX_DEPLOYMENT=dev:happy-animal-123\nNEXT_PUBLIC_CONVEX_URL=https://happy-animal-123.convex.cloud\n"
const CLOUD_ADDRESS = "https://happy-animal-123.convex.cloud"
const LOCAL = "CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nNEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\n"
let root: string
const put = (path: string, contents: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), contents)
}
/** Stands in for the installed Convex command. */
const command = (code: string) => put("node_modules/convex/main.cjs", code)
const localBackendAt = (cloud: number) =>
  put(".convex/local/default/config.json", JSON.stringify({ deploymentName: "anonymous-agent", ports: { cloud, site: cloud + 1 } }))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "convex-push-"))
  put("node_modules/convex/package.json", JSON.stringify({ bin: { convex: "main.cjs" } }))
  command(`const { readFileSync, writeFileSync } = require("node:fs")
const args = process.argv.slice(2)
const file = args[args.indexOf("--env-file") + 1]
writeFileSync("started.json", JSON.stringify({ args: args.map((arg) => arg === file ? "FILE" : arg), settings: readFileSync(file, "utf8") }))`)
  for (const key of ["CI", "CONVEX_DEPLOYMENT", "NEXT_PUBLIC_CONVEX_URL", "CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"])
    vi.stubEnv(key, undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

test.each([
  ["a cloud development backend", CLOUD, "dev:happy-animal-123", CLOUD_ADDRESS],
  ["a backend on this computer", LOCAL, "anonymous:anonymous-agent", "http://127.0.0.1:3210/"],
])("%s gets the code through a file that names only this backend", async (_, settings, deployment, asked) => {
  put(".env.local", settings)
  localBackendAt(3210)
  expect(await pushToDevelopmentBackend(root, asked)).toBe("pushed")
  expect(JSON.parse(readFileSync(join(root, "started.json"), "utf8"))).toEqual({
    args: ["run", "--push", "--typecheck", "disable", "--env-file", "FILE", "--inline-query", "1"],
    settings: `CONVEX_DEPLOYMENT=${deployment}\n`,
  })
  expect(readdirSync(join(root, ".formulacms/local"))).toEqual([])
})

// convex-backend issue 387: a leftover deploy key made the Convex command reach production.
test.each([
  ["a production backend", CLOUD.replace("dev:", "prod:")],
  ["a deploy key in .env.local", `${CLOUD}CONVEX_DEPLOY_KEY=prod:happy-animal-123|key\n`],
  ["a name that is not the backend the site reads", CLOUD.replace("dev:happy-animal-123", "dev:other-animal-456")],
  ["the backend of another site on this computer", LOCAL.replace("3210", "3212")],
  ["no backend", ""],
])("%s: no program starts", async (_, settings) => {
  put(".env.local", settings)
  localBackendAt(3210)
  // The questions go to the address of the settings, so only the case itself can refuse.
  const asked = /NEXT_PUBLIC_CONVEX_URL=(.*)/.exec(settings)?.[1]
  expect(await pushToDevelopmentBackend(root, asked)).toBe("not allowed")
  expect(existsSync(join(root, "started.json"))).toBe(false)
})

// Found in review: the command line asked site A (--backend-url) and the push changed site B (the settings).
test.each([
  ["another site on this computer", "http://127.0.0.1:3212"],
  ["a cloud backend", CLOUD_ADDRESS],
  ["no address", undefined],
])("the questions go to %s: the backend of the settings gets no push", async (_, asked) => {
  put(".env.local", LOCAL)
  localBackendAt(3210)
  expect(await pushToDevelopmentBackend(root, asked)).toBe("not allowed")
  expect(existsSync(join(root, "started.json"))).toBe(false)
})

test("a live site starts no program", async () => {
  put(".env.local", CLOUD)
  vi.stubEnv("NODE_ENV", "production")
  expect(await pushToDevelopmentBackend(root, CLOUD_ADDRESS)).toBe("not allowed")
  expect(existsSync(join(root, "started.json"))).toBe(false)
})

test("a failed push prints one line in the terminal, without the values of the settings", async () => {
  put(".env.local", `${CLOUD}REVALIDATE_SECRET=not-for-the-terminal\n`)
  command(`console.error("Schema error\\nREVALIDATE_SECRET=not-for-the-terminal"); process.exit(1)`)
  const written = vi.spyOn(process.stderr, "write").mockReturnValue(true)
  expect(await pushToDevelopmentBackend(root, CLOUD_ADDRESS)).toBe("failed")
  expect(written.mock.calls).toEqual([
    ["[formulacms] The Convex command did not take the block change: Schema error REVALIDATE_SECRET=[hidden]\n"],
  ])
})

test("a Convex command over its time limit has ended when the runner answers", async () => {
  command(`process.on("SIGTERM", () => {})
require("node:fs").writeFileSync("pid", String(process.pid))
setInterval(() => {}, 1000)`)
  const run = createConvexRunner(root, process.env, { timeout: 1500, killSignal: "SIGKILL" })
  expect(await run([], { stdin: "", convexDeployment: "dev:happy-animal-123" })).toMatchObject({ code: null })
  const pid = Number(readFileSync(join(root, "pid"), "utf8"))
  expect(() => process.kill(pid, 0)).toThrow("ESRCH")
})
