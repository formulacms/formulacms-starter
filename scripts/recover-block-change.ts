import { recoverBlockChange } from "../lib/blocks/authoring/write-lock"
import { blockRecoveryMessage } from "../lib/blocks/authoring/write-messages"
import { englishBlockWrite } from "../lib/place"

async function main() {
  const result = await recoverBlockChange(process.cwd(), async () => {
    // Loaded only now: before the files are back, the code it needs can be broken.
    const { syncBlockRegistration } = await import("./sync-block-registration")
    await syncBlockRegistration(process.cwd(), false)
  })
  if (!result) return
  console.log(blockRecoveryMessage(result, englishBlockWrite))
  console.log(`Put back: ${result.restored.length}`)
  console.log(`Removed: ${result.removed.length}`)
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
