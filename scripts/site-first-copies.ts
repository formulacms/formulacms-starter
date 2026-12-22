/**
 * Make the `site/` folder of this site: the first copies of formulacms's
 * blocks, content types and settings, with a record and an original of each.
 *
 *   pnpm site:first-copies
 *
 * The step never writes over your work, and it never commits. Run it by hand,
 * through `pnpm dev`, or through the installer. A build never runs it.
 */
import { realRunners } from "../lib/site/real-runners"
import { runFirstCopies } from "../lib/site/first-copies"

try {
  await runFirstCopies({ root: process.cwd(), runners: realRunners(), log: (line) => console.log(line) })
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
