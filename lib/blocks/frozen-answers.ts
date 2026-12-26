import "server-only"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { isAbsolute, join, relative } from "node:path"
import type { AiAnswer } from "@/lib/blocks/authoring/code/answer-block"
import { readPlace } from "@/lib/place"
import { resolveBlockVerificationScenario } from "./verification"

/**
 * An AI answer from an earlier run, in place of a paid call, for a walk of the From code screen in this
 * source repository. A site never reaches it: its place is "child". The answers stay outside the repository:
 * FORMULACMS_BLOCK_FROZEN_ANSWERS names a folder with one folder for each paste, named by the SHA-256 of the
 * pasted text, which holds fields.json, sample.json and body.jsx.
 */
export function frozenAnswer(scenario: unknown, paste: string): AiAnswer | undefined {
  if (process.env.NODE_ENV === "production" || process.env.FORMULACMS_BLOCK_VERIFICATION !== "1" ||
      typeof scenario !== "string" || resolveBlockVerificationScenario(scenario) !== "frozen-answer" ||
      readPlace() !== "mother") return
  const answers = process.env.FORMULACMS_BLOCK_FROZEN_ANSWERS
  if (!answers) return
  const outside = isAbsolute(answers) && relative(realpathSync(process.cwd()), realpathSync(answers))
  if (!outside || !outside.startsWith(".."))
    throw new Error("FORMULACMS_BLOCK_FROZEN_ANSWERS must be a full path outside the repository.")
  const folder = join(answers, createHash("sha256").update(paste).digest("hex"))
  if (!existsSync(folder)) return
  const read = (file: string) => readFileSync(join(folder, file), "utf8")
  return { fields: JSON.parse(read("fields.json")), sample: JSON.parse(read("sample.json")), body: read("body.jsx") }
}
