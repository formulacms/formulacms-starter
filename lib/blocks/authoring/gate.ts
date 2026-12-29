import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import {
  drawingErrors,
  undrawnFields,
  filesUsingDeletedBlock,
  summarizeGateOutput,
  summarizeBlockGateOutput,
} from "@/lib/blocks/authoring/gate-errors"

const execFileAsync = promisify(execFile)
const TYPECHECK_TIMEOUT_MS = 120_000
const VERIFY_TIMEOUT_MS = 120_000
const TYPECHECK_MAX_BUFFER = 4 * 1024 * 1024

/** Resolve the installed project's checker without invoking a package manager. */
function typecheckBinary(root: string): string {
  const require = createRequire(join(root, "package.json"))
  let packagePath: string
  try {
    // This repository/application's `tsc` command belongs to the native package.
    packagePath = require.resolve("@typescript/native/package.json")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND")
      throw error
    packagePath = require.resolve("typescript/package.json")
  }
  const metadata = JSON.parse(readFileSync(packagePath, "utf8")) as {
    bin?: string | Record<string, string>
  }
  const binary =
    typeof metadata.bin === "string"
      ? metadata.bin
      : (metadata.bin?.tsc ?? metadata.bin?.tsc6)
  if (!binary)
    throw new Error("The installed TypeScript package has no checker.")
  return join(dirname(packagePath), binary)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function commandOutput(error: unknown): string {
  const result = error as { stdout?: unknown; stderr?: unknown }
  const output = [result.stdout, result.stderr]
    .filter(
      (value): value is string => typeof value === "string" && value.length > 0
    )
    .join("\n")
    .trim()
  return output || message(error)
}

/** The whole output of a type check that failed, or null when it passed. */
async function typecheckErrors(root: string): Promise<string | null> {
  try {
    const tsc = typecheckBinary(root)
    const gateConfig = join(root, "tsconfig.gate.json")
    await execFileAsync(
      process.execPath,
      [
        tsc,
        "--noEmit",
        "--incremental",
        "false",
        ...(existsSync(gateConfig) ? ["--project", gateConfig] : []),
      ],
      {
        cwd: root,
        timeout: TYPECHECK_TIMEOUT_MS,
        maxBuffer: TYPECHECK_MAX_BUFFER,
      }
    )
    return null
  } catch (error) {
    return commandOutput(error)
  }
}

export async function runTypecheckGate(
  type?: string,
  root = process.cwd()
): Promise<void> {
  const output = await typecheckErrors(root)
  if (output !== null)
    throw Object.assign(new Error(
      `Generated block failed typecheck and was rolled back:\n${
        type
          ? summarizeBlockGateOutput(output, type)
          : summarizeGateOutput(output)
      }`
    ), { drawing: type ? drawingErrors(output, type, root) : [] })
}

/** The site does not type-check without the block. `files` still use it; an
 * empty list means that the error is about something else. */
export class BlockDeletionGateError extends Error {
  constructor(readonly files: string[], output: string) {
    super(`The site failed typecheck without the block:\n${summarizeGateOutput(output)}`)
    this.name = "BlockDeletionGateError"
  }
}

export async function runDeletionGate(type: string, root = process.cwd()): Promise<void> {
  const output = await typecheckErrors(root)
  if (output !== null)
    throw new BlockDeletionGateError(filesUsingDeletedBlock(output, type, root), output)
}

export async function runBlockGate(
  type: string,
  root = process.cwd(),
  emptySamples: string[] = []
): Promise<void> {
  await runTypecheckGate(type, root)
  try {
    const require = createRequire(join(root, "package.json"))
    await execFileAsync(
      process.execPath,
      [
        "--import",
        pathToFileURL(require.resolve("tsx")).href,
        join(root, "scripts/verify-block.ts"),
        type,
        ...emptySamples.map((path) => `--empty-sample=${path}`),
      ],
      {
        cwd: root,
        timeout: VERIFY_TIMEOUT_MS,
        maxBuffer: TYPECHECK_MAX_BUFFER,
      }
    )
  } catch (error) {
    const output = commandOutput(error)
    throw Object.assign(new Error(
      `Generated block failed verification and was rolled back:\n${summarizeGateOutput(output, 40)}`
    ), { undrawn: undrawnFields(output) })
  }
}
