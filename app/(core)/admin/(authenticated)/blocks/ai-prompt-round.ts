import "server-only"

// One round of AI for a block from a description. As for a paste (`ai-paste-round.ts`), each round has a request of its own,
// and between two rounds the browser has only an id.

import { randomUUID } from "node:crypto"
import { dropAnswer, holdWithoutPaste } from "@/app/(sim)/block-sim/from-code/held"
import { api } from "@/convex/_generated/api"
import { readSiteFacts } from "@/lib/site-facts"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { fetchAuthQuery } from "@/lib/auth/server"
import { beforeDescription } from "@/lib/blocks/authoring/code/answer-block"
import { diagnostic } from "@/lib/blocks/authoring/code/paste-feedback"
import { readPromptAnswer } from "@/lib/blocks/authoring/code/read-answer"
import { BLOCK_INPUT_CAPS } from "@/lib/blocks/authoring/contracts"
import { BlockNameUnverifiedError } from "@/lib/blocks/authoring/name-reservation"
import { describedPrompt, type PromptRefusal } from "@/lib/blocks/authoring/paste-prompts"
import { requireInstallationOwner } from "@/lib/owner-server"
import { BlockCreatorSetupError, prepareBlockCreatorRun } from "./ai-creator-run"
import { firstTime, freeName, HOUR, nameRefused, notAnswered, refused, take, waiting, type PasteRound } from "./ai-paste-round"

/** `press`: the id of one press of Preview, made by the browser. `name`: what the site owner typed for the block. Without
 * it the block has the name that AI writes. */
export type PromptRoundInput = { press: string; described: string; name?: string } | { id: string }

const MAX_ANSWERS = 3
/** A code of AI (`promptRefusals`), or `notCreated`. Each has a sentence in the words of the screen. */
const notPossible = (code: PromptRefusal | "notCreated") => refused(code, { key: `prompt.refused.${code}` })

/** Throws the reason of `signal` when it is cancelled: then nothing is held and no other round can start. */
export async function runPromptRound(input: PromptRoundInput, signal: AbortSignal): Promise<PasteRound> {
  assertLocalDevelopment("Block authoring in the admin")
  await requireInstallationOwner("Only the installation owner can author blocks.")
  const last = "id" in input ? take(input.id, "description") : undefined
  if ("id" in input && !last) return notAnswered()
  const { described, name } = "id" in input ? last! : { described: input.described.trim(), name: input.name?.trim() ?? "" }
  if (!described) return notPossible("notBlock")
  if (described.length > BLOCK_INPUT_CAPS.described) return notPossible("notCreated")
  const stopped = last ? undefined : beforeDescription(name)
  if (stopped) return refused(stopped.reason, stopped.reasonInfo, stopped.details)
  if ("press" in input && !firstTime(input.press)) return notAnswered()

  // An answer that only waits for its name is not paid again.
  const paid = last && !last.faults
  let text = last?.answer ?? ""
  if (!paid) try {
    const run = await prepareBlockCreatorRun("renderer-jsx")
    // Read here, never sent by the browser.
    const site = readSiteFacts(await fetchAuthQuery(api.cms.settings.getSettings, {}), true)
    signal.throwIfAborted()
    const answered = await run({
      // Codex and the Anthropic API refuse an empty system text.
      systemPrompt: "Answer the request.", images: [], signal,
      prompt: describedPrompt(described, last?.faults && { answer: last.answer, faults: last.faults }, site),
    })
    text = answered.text
  } catch (error) {
    signal.throwIfAborted()
    // AI is off or its connection is gone.
    if (error instanceof BlockCreatorSetupError) return refused(error.message, diagnostic(error.message))
    // Only its name: the message of an error can hold the text that was sent to AI, so also the words of the owner.
    console.error("[block-creator] no answer for a description: " + (error instanceof Error ? error.name : "unknown error"))
    return notAnswered()
  }
  signal.throwIfAborted()
  const read = readPromptAnswer(text)
  if ("refused" in read) return notPossible(read.refused)
  // A repair that leaves it out keeps what the answer before it said.
  const designOnly = read.designOnly ?? last?.designOnly
  const rounds = (last?.rounds ?? 0) + (paid ? 0 : 1)
  const next = (faults?: string[]): PasteRound => {
    const id = randomUUID()
    waiting().set(id, { kind: "description", described, name, answer: text, faults, designOnly, rounds, until: Date.now() + HOUR })
    return { status: "next", id }
  }

  let faults: string[]
  if (read.ok) {
    const { answer } = read
    try {
      answer.label = await freeName(name || (answer.label ?? ""))
    } catch (error) {
      if (!(error instanceof BlockNameUnverifiedError)) throw error
      signal.throwIfAborted()
      // The login lives 60 seconds, and AI may take longer. The next request has a new one.
      return paid ? nameRefused(error) : next()
    }
    signal.throwIfAborted()
    const block = await holdWithoutPaste("", answer)
    if (signal.aborted && block.ok) dropAnswer(block.nonce)
    signal.throwIfAborted()
    if (block.ok) return { status: "held", nonce: block.nonce, until: block.until, type: block.type, notCopied: [], ...designOnly && { designOnly } }
    faults = block.details
  } else faults = read.faults.map(({ line }) => line)
  return rounds >= MAX_ANSWERS ? notPossible("notCreated") : next(faults)
}
