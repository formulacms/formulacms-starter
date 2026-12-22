import { recoverBlockChange } from "../lib/blocks/authoring/write-lock"
import { blockRecoveryMessage } from "../lib/blocks/authoring/write-messages"
import { englishBlockWrite } from "../lib/place"

async function main() {
  const result = await recoverBlockChange()
  if (!result) return
  console.log(blockRecoveryMessage(result, englishBlockWrite))
  console.log(`Put back: ${result.restored.length}`)
  console.log(`Removed: ${result.removed.length}`)
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
