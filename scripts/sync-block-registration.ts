/**
 * Regenerate the block-registration projection files from
 * the selected library or site manifest (ADR-0021).
 *
 *   pnpm blocks:sync           # rewrite stale generated regions
 *   pnpm blocks:sync --check   # exit 1 if any file would change (CI gate)
 */
import {
  SITE_FILE_PATHS,
  manifestToRegistrations,
  readManifest,
  syncRegistration,
} from "../lib/blocks/authoring/registration"
import {
  assertBlockWritesReady,
  withBlockWrite,
} from "../lib/blocks/authoring/write-lock"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { siteFilesFailureMessage } from "../lib/factories/gate"

export async function syncBlockRegistration(
  root = process.cwd(),
  check = process.argv.includes("--check")
) {
  if (check) {
    assertBlockWritesReady(root)
    return sync(root, true)
  }
  return withBlockWrite(
    root,
    { block: "registration", source: "blocks:sync" },
    () => sync(root, false)
  )
}

async function sync(root: string, check: boolean) {
  const regs = manifestToRegistrations(await readManifest(root))
  // Without them the site does not use its own files in site/, and nothing else says so.
  for (const file of SITE_FILE_PATHS)
    if (!existsSync(join(root, file)))
      throw new Error(`The generated file ${file} is missing. To restore it, run git checkout -- ${file}.`)
  const { files } = await syncRegistration(regs, { root, dryRun: check })

  if (files.length === 0) {
    console.log("Block registration is up to date.")
    return
  }

  if (check) {
    console.error(siteFilesFailureMessage("blocks", files, root))
    process.exit(1)
  }
  console.log(`Regenerated:\n${files.map((f) => `  ${f}`).join("\n")}`)
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  syncBlockRegistration().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
