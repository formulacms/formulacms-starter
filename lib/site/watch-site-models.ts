import { readdirSync, readFileSync, utimesSync, watch, type FSWatcher } from "node:fs"
import { join } from "node:path"
import { rootFile } from "../blocks/authoring/paths"
import { isSiteBlockSource } from "./paths"

const BLOCK_FILE = /^blocks[\\/]([^\\/]+)[\\/](?:descriptor\.ts|renderer\.tsx)$/
const MODEL_FILE = /^(?:blocks|content-types|tables)[\\/].+(?<!\.test)\.ts$/
/** A file that is always in the bundle of Convex. */
const IN_CONVEX = "convex/lib/blocks/index.ts"

/**
 * `convex dev` sees a change of a file outside `convex/` only when that file was there at its start
 * (`Watcher.isWatched` in convex 1.51 and 1.52; convex-backend issue 73). A change by hand in the descriptor of a
 * newer block, content type or table would not reach Convex. So a change of one gives a file in `convex/` a new time, not
 * a new content. A new file needs nothing: the generated files of `convex/` change with it.
 */
export function watchSiteModels(root: string, onBlock?: (type: string) => void): FSWatcher | undefined {
  // A help only: without it `pnpm dev` works, so no fault here may stop the start.
  const warn = (error: unknown) => console.warn(`[formulacms] Changes in site/ may need a restart to reach Convex: ${error instanceof Error ? error.message : error}`)
  try {
    if (!isSiteBlockSource(root)) return
    const site = join(root, "site")
    const read = (name: string) => { try { return readFileSync(join(site, name), "utf8") } catch { return undefined } }
    const known = new Map(readdirSync(site, { recursive: true, encoding: "utf8" })
      .filter((name) => MODEL_FILE.test(name)).map((name) => [name, read(name)]))
    return watch(site, { recursive: true, persistent: false }, (_event, name) => {
      const block = name && BLOCK_FILE.exec(name)?.[1]
      if (block) onBlock?.(block)
      const text = name && MODEL_FILE.test(name) ? read(name) : undefined
      if (!name || text === undefined || known.get(name) === text) return
      const seen = known.has(name)
      known.set(name, text)
      const now = new Date()
      if (seen) try { utimesSync(rootFile(root, IN_CONVEX), now, now) } catch { /* The next change comes again. */ }
    }).on("error", warn)
  } catch (error) { warn(error) }
}
