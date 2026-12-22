import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "dotenv"

export type CommandResult = { code: number | null; stdout: string; diagnostic?: string }
export type CommandOptions = { cwd: string; env: NodeJS.ProcessEnv; privateFiles?: boolean }
export type CommandRunner = (
  command: string, args: string[], options: CommandOptions
) => Promise<CommandResult>

/** No shell, no secret arguments, no replay of provider output or setup banners. */
export const runCommand: CommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    const previousMask = options.privateFiles ? process.umask(0o077) : undefined
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        stdio: ["ignore", "pipe", "pipe"],
      })
    } finally {
      if (previousMask !== undefined) process.umask(previousMask)
    }
    let stdout = ""
    let diagnostic: string | undefined
    let diagnosticTail = ""
    const inspectDiagnostic = (chunk: string) => {
      diagnosticTail = (diagnosticTail + chunk).slice(-16_384)
      // Only our fixed strict-build instruction is allowed through. Never
      // replay provider errors, document contents, secrets or setup banners.
      const match = diagnosticTail.match(
        /Push build could not read [\p{L}\p{N}_.:/%-]{1,1024}\. Push in two steps: first push the new backend function without using it in pages, then push the pages that use it\./u
      )
      if (match) diagnostic = match[0]
    }
    // Keep the end of output (Vercel prints its deployment URL last). Never
    // replay stderr: exports and setup helpers can print sensitive information.
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(-4 * 1024 * 1024)
      inspectDiagnostic(chunk)
    })
    child.stderr?.setEncoding("utf8").on("data", inspectDiagnostic)
    const interrupt = () => child.kill("SIGINT")
    const terminate = () => child.kill("SIGTERM")
    process.once("SIGINT", interrupt)
    process.once("SIGTERM", terminate)
    const cleanup = () => {
      process.removeListener("SIGINT", interrupt)
      process.removeListener("SIGTERM", terminate)
    }
    child.once("error", () => {
      cleanup()
      reject(new Error(`Could not start ${command}. Check that it is installed.`))
    })
    child.once("close", (code) => {
      cleanup()
      resolve({ code, stdout, ...(diagnostic ? { diagnostic } : {}) })
    })
  })

export async function checkedCommand(
  runner: CommandRunner, label: string, command: string, args: string[], options: CommandOptions
): Promise<string> {
  const result = await runner(command, args, options)
  if (result.code !== 0) {
    throw new Error(`${label} ${result.code === null ? "was interrupted" : `failed (exit ${result.code})`}.${result.diagnostic ? ` ${result.diagnostic}` : ""}`)
  }
  return result.stdout.trim()
}

async function developmentEnvironmentKeys(root: string): Promise<Set<string>> {
  const keys = new Set<string>()
  for (const name of [".env.local", ".env"]) {
    let source: string
    try { source = await readFile(join(root, name), "utf8") }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }
    for (const key of Object.keys(parse(source))) keys.add(key)
  }
  return keys
}

export async function withShellProvenance(
  root: string, env: NodeJS.ProcessEnv, initialEnv: Record<string, string | undefined>
): Promise<NodeJS.ProcessEnv> {
  // The CLI parent uses @next/env's pre-dotenv snapshot. Convex's --cmd child
  // inherits loaded values, so pass only shell-set dotenv key NAMES, never values.
  const keys = [...await developmentEnvironmentKeys(root)].filter((key) => initialEnv[key] !== undefined)
  return { ...env, FORMULACMS_PUSH_SHELL_KEYS: JSON.stringify(keys) }
}

/** Let Vercel's pulled production values win over development dotenv values.
 * Parse only: never populate process.env or print file contents.
 */
export async function pageBuildEnvironment(
  root: string, env: NodeJS.ProcessEnv, targetUrl: string, productionRoot = root
): Promise<NodeJS.ProcessEnv> {
  const result = { ...env }
  let production: Record<string, string> = {}
  try { production = parse(await readFile(join(productionRoot, ".vercel/.env.production.local"), "utf8")) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  const shellKeys = new Set<string>(JSON.parse(env.FORMULACMS_PUSH_SHELL_KEYS ?? "[]"))
  for (const key of await developmentEnvironmentKeys(root)) {
    if (shellKeys.has(key)) continue
    if (Object.hasOwn(production, key)) delete result[key]
    // Next loads dotenv again: an empty value blocks development fallback.
    else result[key] = ""
  }
  result.NEXT_PUBLIC_CONVEX_URL = targetUrl
  result.FORMULACMS_PUSH_BUILD = env.FORMULACMS_PUSH_BUILD ?? ""
  return result
}
