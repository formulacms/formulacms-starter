import { createInterface } from "node:readline"
import { dropSiteUpdate, updateSite } from "../lib/site/update-command"

export async function main(args = process.argv.slice(2)): Promise<void> {
  if (args.length > 1 || (args[0] ?? "drop") !== "drop") throw new Error("Usage: pnpm site:update [drop]")
  if (!process.stdin.isTTY) throw new Error("The command asks questions. Run it in a terminal.")
  await (args[0] ? dropSiteUpdate : updateSite)({
    site: process.cwd(), print: console.log,
    // Ctrl-C closes the question without an answer: that is a no.
    ask: (question) => new Promise((resolve) => {
      const terminal = createInterface({ input: process.stdin, output: process.stdout })
      terminal.once("close", () => resolve(""))
      terminal.question(question, (answer) => { resolve(answer); terminal.close() })
    }),
  })
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/site-update.ts")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The command did not finish.")
    process.exitCode = 1
  })
}
