import nextEnv from "@next/env"
import { createInterface } from "node:readline"
import { failureLine } from "./lib/site-push/block-uses"
import { withShellProvenance } from "./lib/site-push/process"
import { parseRollbackArgs, rollbackSite } from "./lib/site-push/rollback"

export async function main(args = process.argv.slice(2)): Promise<void> {
  const number = parseRollbackArgs(args)
  if (!process.stdin.isTTY) throw new Error("The command asks a question first. Run it in a terminal.")
  nextEnv.loadEnvConfig(process.cwd(), false)
  await rollbackSite({ root: process.cwd(), env: await withShellProvenance(process.cwd(), process.env, nextEnv.initialEnv!), number,
    // Ctrl-C closes the question without an answer: that is a no, and the temporary folder goes.
    confirm: (question) => new Promise((resolve) => {
      const terminal = createInterface({ input: process.stdin, output: process.stdout })
      terminal.once("close", () => resolve(""))
      terminal.question(question, (answer) => { resolve(answer); terminal.close() })
    }) })
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/site-rollback.ts")) {
  main().catch((error: unknown) => {
    console.error(failureLine("Rollback", error))
    process.exitCode = 1
  })
}
