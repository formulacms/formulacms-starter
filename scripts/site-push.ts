import nextEnv from "@next/env"
import { withShellProvenance } from "./lib/site-push/process"
import { pushSite } from "./lib/site-push/push"

export async function main(args = process.argv.slice(2)): Promise<void> {
  if (args.length) throw new Error("Usage: pnpm site:push")
  nextEnv.loadEnvConfig(process.cwd(), false)
  await pushSite({ root: process.cwd(), env: await withShellProvenance(process.cwd(), process.env, nextEnv.initialEnv!) })
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/site-push.ts")) {
  main().catch((error: unknown) => {
    console.error(`Push failed: ${error instanceof Error ? error.message : "The command did not finish."}`)
    process.exitCode = 1
  })
}
