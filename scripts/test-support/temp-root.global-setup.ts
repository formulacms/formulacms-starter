import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export default function setup() {
  const previous = {
    TMPDIR: process.env.TMPDIR,
    TMP: process.env.TMP,
    TEMP: process.env.TEMP,
  }
  const root = mkdtempSync(join(tmpdir(), "formulacms-vitest-"))
  for (const key of ["TMPDIR", "TMP", "TEMP"] as const) process.env[key] = root
  // Vitest skips the teardown below when a signal stops the run. It ends
  // SIGINT and SIGTERM with process.exit(); a closed terminal (SIGHUP) does not.
  const remove = () => rmSync(root, { recursive: true, force: true })
  const hangUp = () => process.exit(129)
  process.once("exit", remove)
  process.once("SIGHUP", hangUp)
  console.log(`[temp-root] created ${root}`)

  return () => {
    process.off("exit", remove)
    process.off("SIGHUP", hangUp)
    try {
      try {
        // Node's module.enableCompileCache(): https://nodejs.org/api/module.html#moduleenablecompilecachecachedir
        // tsx's temporary-directory module uses `tsx-${geteuid()}`:
        // https://github.com/privatenumber/tsx/blob/v4.23.15/src/utils/temporary-directory.ts
        const leaks = readdirSync(root)
          .filter(
            (name) => name !== "node-compile-cache" && !/^tsx-\d+$/.test(name)
          )
          .sort()
        console.log(`[temp-root] leftovers: ${JSON.stringify(leaks)}`)
        if (leaks.length)
          throw new Error(
            `Leaked test temporary paths (${leaks.length}):\n${leaks.join("\n")}`
          )
      } finally {
        try {
          remove()
        } finally {
          for (const key of ["TMPDIR", "TMP", "TEMP"] as const) {
            if (previous[key] === undefined) delete process.env[key]
            else process.env[key] = previous[key]
          }
        }
      }
    } catch (error) {
      // Vitest 4.1.12 logs close()/global teardown errors without failing CLI.
      // Node's supported exitCode API lets all remaining cleanup finish.
      if (!process.exitCode) process.exitCode = 1
      throw error
    }
  }
}
