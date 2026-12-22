import { readFileSync } from "node:fs"
import { createTranslator } from "next-intl"
import en from "../messages/admin/en.json"
import { rootFile } from "./blocks/authoring/paths"
import {
  blockWriteMessage,
  blockWriteProblem,
  type BlockWriteProblem,
} from "./blocks/authoring/write-messages"

export type Place = "mother" | "child"
export const PLACE_PATH = ".formulacms/place.json"
export const englishBlockWrite = createTranslator({
  locale: "en",
  messages: en,
  namespace: "blocks",
})

export class BlockWriteRefusal extends Error {
  readonly code = "BLOCK_WRITE_REFUSED"
  constructor(readonly problem: BlockWriteProblem) {
    super(blockWriteMessage(problem, englishBlockWrite))
    this.name = "BlockWriteRefusal"
  }
  data() {
    return { code: this.code, ...this.problem, message: this.message }
  }
}

/** One positive, committed identity. Missing/damaged/unknown never means child. */
export function readPlace(root = process.cwd()): Place {
  try {
    const value: unknown = JSON.parse(
      readFileSync(rootFile(root, PLACE_PATH), "utf8")
    )
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const marker = value as { format?: unknown; place?: unknown }
      if (
        marker.format === 1 &&
        (marker.place === "mother" || marker.place === "child")
      )
        return marker.place
    }
  } catch {
    /* All unreadable identities refuse with the same approved repair. */
  }
  throw new BlockWriteRefusal({ kind: "place" })
}

/** Namespace-safe adapter: regenerate approved copy from the finite contract. */
export function asBlockWriteRefusal(error: unknown): BlockWriteRefusal | null {
  const problem = blockWriteProblem(error)
  return problem ? new BlockWriteRefusal(problem) : null
}
