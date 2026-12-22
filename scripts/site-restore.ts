import nextEnv from "@next/env"
import { withShellProvenance } from "./lib/site-push/process"
import { createInterface } from "node:readline/promises"
import { parseRestoreArgs, reportRestoreFailure, restoreSite } from "./lib/site-push/restore"

export async function main(args = process.argv.slice(2)): Promise<void> {
  const number = parseRestoreArgs(args)
  nextEnv.loadEnvConfig(process.cwd(), false)
  const result = await restoreSite({ root: process.cwd(), env: await withShellProvenance(process.cwd(), process.env, nextEnv.initialEnv!), number, choose: async (question) => {
    if (!process.stdin.isTTY) throw new Error("Restore needs an interactive terminal for the data warning.")
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    try { return await terminal.question(question) }
    finally { terminal.close() }
  } })
  if (result.outcome === "undone") process.exitCode = 1
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/site-restore.ts")) {
  main().catch((error: unknown) => {
    reportRestoreFailure(error)
    process.exitCode = 1
  })
}
