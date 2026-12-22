import { spawnSync } from "node:child_process"
import { manifestToRegistrations, readManifest, syncRegistration } from "../blocks/authoring/registration"
import { readContentTypeManifest, syncContentTypeRegistration } from "../content-types/authoring/registration"
import type { Runners } from "./first-copies"

/**
 * The runners the shipped commands use: the project's TypeScript compiler for the
 * staged copy, and the two registration syncs in child mode. Both syncs run in
 * the caller's process, inside its write lock, so a killed run is recovered
 * as one operation. A test replaces them; the commands never do.
 */
export function realRunners(): Runners {
  return {
    typecheck({ root, configPath }) {
      // The same compiler that `pnpm typecheck` uses (the `typescript` package
      // here holds the TypeScript 6 compiler under another bin name).
      const result = spawnSync("pnpm", ["exec", "tsc", "--noEmit", "-p", configPath], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      // The program did not run at all (ENOENT, a full pipe): there is no output, and this is not a type error.
      if (result.error) {
        const missing = (result.error as NodeJS.ErrnoException).code === "ENOENT"
        throw new Error(
          `formulacms could not check the copied files, because pnpm could not be started${missing ? " (it is not installed, or it is not on your PATH)" : ` (${result.error.message})`}. `
          + "Install pnpm from https://pnpm.io/installation, then run this again. Nothing was written to site/."
        )
      }
      if (result.status === 0) return
      const lines = `${result.stdout}${result.stderr}`.split("\n").filter((line) => line.trim() !== "")
      throw new Error(`The copied files do not typecheck, so nothing was written to site/:\n${lines.slice(0, 20).join("\n")}${lines.length > 20 ? `\n... and ${lines.length - 20} more lines` : ""}`)
    },
    async syncBlocks(root) {
      await syncRegistration(manifestToRegistrations(await readManifest(root)), { root })
    },
    async syncContentTypes(root) {
      await syncContentTypeRegistration(await readContentTypeManifest(root), { root })
    },
  }
}
