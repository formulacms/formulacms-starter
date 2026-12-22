/**
 * Remove one optional part from the `site/` folder of this site.
 *
 *   pnpm site:remove <name>
 *
 * Blocks and content types are removed in the admin, never here. A removed
 * part stays removed: the first-copy step does not bring it back.
 */
import { realRunners } from "../lib/site/real-runners"
import { removePart } from "../lib/site/remove-part"

const name = process.argv[2]
if (!name || process.argv.length > 3) {
  console.error("Usage: pnpm site:remove <name>")
  process.exit(1)
}
try {
  await removePart({ root: process.cwd(), name, runners: realRunners(), log: (line) => console.log(line) })
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
