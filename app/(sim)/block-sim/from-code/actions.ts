"use server"

import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { aiBlockFrom } from "@/lib/blocks/authoring/code/answer-block"
import { pastedHtml } from "@/lib/blocks/authoring/code/react-paste"
import { frozenAnswer } from "@/lib/blocks/frozen-answers"
import { dropAnswer, holdAnswer } from "./held"
import { requirePreviewOwner } from "./owner"
import { validate, type Paste } from "./paste-input"

/** Preview with an AI answer: the finished block is held on the server, and nothing is saved. The answer is a
 * frozen one of a walk; null for a paste without one. */
export async function previewAnswerAction(scenario: string, ...input: Paste) {
  assertLocalDevelopment("Block preview")
  await requirePreviewOwner()
  validate(input)
  const [code, name, look] = input
  const answer = frozenAnswer(scenario, code)
  if (!answer) return null
  const given = pastedHtml(code)
  const html = given.ok ? given.html : code
  const block = given.ok ? await aiBlockFrom(html, name, answer, undefined, given.react) : given
  if (!block.ok) {
    const { reason, reasonInfo, details } = block
    return { creatable: false as const, reason, reasonInfo, details, nonce: null }
  }
  return { creatable: true as const, ...holdAnswer([html, name.trim(), look], answer, block) }
}

export async function clearCodePreviewAction(nonce: string) {
  assertLocalDevelopment("Block preview")
  await requirePreviewOwner()
  if (typeof nonce !== "string" || !nonce) throw new Error("Invalid preview nonce.")
  dropAnswer(nonce)
}
