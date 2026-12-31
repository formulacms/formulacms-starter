import { recoverBlockChange } from "../lib/blocks/authoring/write-lock"
import { blockRecoveryMessage } from "../lib/blocks/authoring/write-messages"
import { englishBlockWrite } from "../lib/place"

async function main() {
  let warning: string | undefined
  const result = await recoverBlockChange(process.cwd(), async (block) => {
    // Both loaded only now: before the files are back, the code they need can be broken.
    const { blockFilesWarning } = await import("../lib/blocks/visual-tweak/block-files")
    warning = await blockFilesWarning(process.cwd(), block)
    const { syncBlockRegistration } = await import("./sync-block-registration")
    await syncBlockRegistration(process.cwd(), false)
  })
  if (!result) return
  console.log(blockRecoveryMessage(result, englishBlockWrite))
  console.log(`Put back: ${result.restored.length}`)
  console.log(`Removed: ${result.removed.length}`)
  if (warning) console.log(warning)
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
