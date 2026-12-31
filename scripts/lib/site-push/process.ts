import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parse } from "dotenv"

export type CommandResult = { code: number | null; stdout: string; diagnostic?: string; faults?: string[]; misfit?: string; unsure?: boolean; unsent?: boolean }
/** The page build prints this last. Convex changes the backend only after it. */
export const PAGES_BUILT = "The pages are built. The update of the backend begins."
/** `unsure`: the change of the backend began, and no clear answer came back. `unsent`: it never began. */
export class CommandError extends Error {
  constructor(message: string, readonly result: CommandResult) { super(message) }
}
export const unsureLine = (command: string) =>
  `It is not known which version of your site is online. The update of the backend began, but its end was not confirmed. Run ${command} again.`
/** `onFaults` gets what a page build left out. Without it, such a build stops the command. */
export type CommandOptions = { cwd: string; env: NodeJS.ProcessEnv; privateFiles?: boolean; onFaults?: (faults: string[]) => void }
export type CommandRunner = (
  command: string, args: string[], options: CommandOptions
) => Promise<CommandResult>

/** What a page build left out, with the place in the files of the site. The message of the error does not pass: it can hold words of a page. */
function pageFaults(output: string): string[] {
  const faults = new Map<string, string>()
  for (const part of output.split(/(?=The (?:block|header|footer|scripts) |Block field coverage unverified: )/)) {
    const [shown, name] = part.match(/^The (?:block "([a-z0-9-]+)"(?: on the page \/[\p{L}\p{N}_.:/%-]*)?|(?:header|footer) of the site) is not shown, because it has an error\.|^The scripts of the site do not run, because they have an error\./u) ?? []
    const block = name ?? part.match(/^Block field coverage unverified: \S+ \(block ([a-z0-9-]+), /)?.[1]
    if (!shown && !block) continue
    const fault = shown ?? `The block "${block}" is not shown, because it has an error.`
    const place = part.match(new RegExp(`^\\s+at .*?\\b(site/${block ? `blocks/${block}/` : ""}[\\w./-]+\\.tsx?:\\d+)`, "m"))?.[1]
    faults.set(fault, faults.get(fault) || (place ? `\n    at ${place}` : ""))
  }
  return [...faults].map((fault) => fault.join(""))
}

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
    let stderr = ""
    let diagnostic: string | undefined
    let diagnosticTail = ""
    const inspectDiagnostic = (chunk: string) => {
      diagnosticTail = (diagnosticTail + chunk).slice(-16_384)
      // Only our fixed strict-build instruction and our sentence about
      // site/allow.json are allowed through. Never replay provider
      // errors, document contents, secrets or setup banners.
      const match = diagnosticTail.match(
        /The build could not read [\p{L}\p{N}_.:/%-]{1,1024} from the live site\. Put your site online in two steps: first with the new backend function but without a page that uses it, then with the pages that use it\.|The file site\/allow\.json [\p{L}\p{N}\p{P}\p{S} ]{1,1024}\./u
      )
      if (match) diagnostic = match[0]
    }
    // Keep the end of output (Vercel prints its deployment URL last). Never
    // replay stderr: exports and setup helpers can print sensitive information.
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(-64 * 1024 * 1024) // function-spec prints 10 MB
      inspectDiagnostic(chunk)
    })
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-64 * 1024 * 1024)
      inspectDiagnostic(chunk)
    })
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
      const faults = [...new Set([...pageFaults(stdout), ...pageFaults(stderr)])]
      // Convex prints the whole row: only the name of its table passes.
      const output = `${stdout}${stderr}`
      const misfit = output.match(/in table "(\w+)" does not match the schema/)?.[1]
      // Convex prints these two refusals before the call that puts the functions online.
      const unsent = code !== 0 && !output.includes(PAGES_BUILT)
      const unsure = code !== 0 && !unsent && !/Schema validation failed|Unable to start push to/.test(output)
      resolve({ code, stdout, ...(unsure ? { unsure } : {}), ...(unsent ? { unsent } : {}), ...(misfit ? { misfit } : {}), ...(diagnostic ? { diagnostic } : {}), ...(faults.length ? { faults } : {}) })
    })
  })

export async function checkedCommand(
  runner: CommandRunner, label: string, command: string, args: string[], options: CommandOptions
): Promise<string> {
  const result = await runner(command, args, options)
  if (result.faults && !options.onFaults) {
    throw new CommandError(["The new pages have an error.", ...result.faults, ...(result.diagnostic ? [result.diagnostic] : []),
      "The live site was not changed. To see the whole error on this computer, run vercel build --prod. Correct it, commit it, then run pnpm site:prod again."].join("\n"), result)
  }
  if (result.faults) options.onFaults?.(result.faults)
  if (result.code !== 0) {
    throw new CommandError(`${label} ${result.code === null ? "was interrupted" : `failed (exit ${result.code})`}.${result.diagnostic ? ` ${result.diagnostic}` : ""}`, result)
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
