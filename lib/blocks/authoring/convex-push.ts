import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import {
  childError,
  createConvexRunner,
  redact,
  resolveDeployment,
  skipReason,
} from "../../../scripts/lib/local-setup"
import { isLocalDevelopment } from "../../assert-local-dev"
import { parseEnvText } from "../../env-text"
import { localStateDirectory } from "../../local-state/directory"
import {
  convexCloudDeploymentName,
  usesThisMachineBackend,
} from "../../setup/owner-code-command"
import { rootFile } from "./paths"

const PUSH_TIMEOUT_MS = 90_000

function text(root: string, file: string): string | null {
  try {
    return readFileSync(join(/* turbopackIgnore: true */ root, file), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

/** One line about `error` in the terminal only: the console of a dev server can also
 * go to the browser. The values of the settings are hidden. */
export function sayInTerminal(root: string, what: string, error: unknown): void {
  let line = "the text is not shown, because the settings could not be read"
  try {
    const secrets = [".env.local", ".env"].flatMap((file) => [...parseEnvText(text(root, file) ?? "").values()])
    line = redact(error instanceof Error ? error.message : String(error), secrets).replace(/\s+/g, " ")
  } catch {
    // Without the settings nothing can be hidden, so the text is not shown.
  }
  process.stderr.write(`[formulacms] ${what}: ${line}\n`)
}

/** The development backend that this site reads, or null: then nothing may be pushed.
 * `asked` is the address that answers the questions: another backend gets no push. */
function ownDevelopmentBackend(root: string, asked: string | undefined): string | null {
  if (!isLocalDevelopment()) return null
  const envLocalText = text(root, ".env.local")
  const envText = text(root, ".env")
  const files = { processEnv: process.env, envLocalText, envText }
  if (skipReason(files) !== null) return null
  const deployment = resolveDeployment(files)
  if (!deployment.ok) return null
  const settings = [envLocalText, envText].map((file) => parseEnvText(file ?? ""))
  const address = [process.env, ...settings.map((file) => Object.fromEntries(file))]
    .map((values) => values.NEXT_PUBLIC_CONVEX_URL?.trim())
    .find(Boolean)
  if (!asked || !address || new URL(asked).origin !== new URL(address).origin) return null
  if (deployment.kind === "dev") {
    if (convexCloudDeploymentName(address) !== deployment.name) return null
  } else {
    if (!usesThisMachineBackend({ CONVEX_DEPLOYMENT: deployment.value, NEXT_PUBLIC_CONVEX_URL: address }))
      return null
    // Each site on this computer has its own port. The Convex command reads it here too.
    const own = JSON.parse(text(root, ".convex/local/default/config.json") ?? "null") as {
      deploymentName?: string
      ports?: { cloud?: number }
    } | null
    if (own?.deploymentName !== deployment.name || String(own.ports?.cloud) !== new URL(address).port)
      return null
  }
  return deployment.value
}

/** Runs the Convex command once. The answer is what went wrong, or null. */
async function runPush(root: string, deployment: string): Promise<string | null> {
  // The command reads its backend from this file only, so a key in .env.local cannot choose another one.
  const envFile = rootFile(
    root,
    join(relative(root, localStateDirectory(root)), `convex-push-${randomUUID()}.env`)
  )
  try {
    mkdirSync(dirname(envFile), { recursive: true })
    writeFileSync(envFile, `CONVEX_DEPLOYMENT=${deployment}\n`, { flag: "wx", mode: 0o600 })
    const run = createConvexRunner(root, process.env, { timeout: PUSH_TIMEOUT_MS, killSignal: "SIGKILL" })
    const result = await run(
      ["run", "--push", "--typecheck", "disable", "--env-file", envFile, "--inline-query", "1"],
      { stdin: "", convexDeployment: deployment }
    )
    if (result.code === 0) return null
    return result.code === null ? `it did not end within ${PUSH_TIMEOUT_MS / 1000} seconds` : childError(result)
  } finally {
    rmSync(envFile, { force: true })
  }
}

/** Brings the code in `convex/` to the development backend of this site, once. It
 * returns after the Convex command has ended. "pushed" is not a proof: ask Convex. */
export async function pushToDevelopmentBackend(
  root: string,
  asked: string | undefined
): Promise<"pushed" | "failed" | "not allowed"> {
  let backend: string | null = null
  try {
    backend = ownDevelopmentBackend(root, asked)
  } catch {
    // A setting that cannot be read is not a yes.
  }
  if (!backend) return "not allowed"
  const problem = await runPush(root, backend).catch((error: unknown) => error)
  if (problem === null) return "pushed"
  sayInTerminal(root, "The Convex command did not take the block change", problem)
  return "failed"
}
