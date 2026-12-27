"use server"

import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { isReactPaste, REACT_PASTE_REFUSAL } from "@/lib/blocks/authoring/code/is-react-paste"
import { previewFromCode } from "@/lib/blocks/authoring/code/server"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
import { aiBlockFrom } from "@/lib/blocks/authoring/code/answer-block"
import { pastedHtml } from "@/lib/blocks/authoring/code/react-paste"
import { frozenAnswer } from "@/lib/blocks/frozen-answers"
import { dropAnswer, holdAnswer } from "./held"
import { requirePreviewOwner } from "./owner"
import { clearPreview, current, replacePreview, validate, type Paste } from "./scratch"

export async function previewCodeAction(...input: Paste) {
  assertLocalDevelopment("Block preview")
  await requirePreviewOwner()
  current()
  validate(input)
  input[1] = input[1].trim()
  const [code, name, look] = input
  // From code converts HTML only; an oversized paste keeps the size refusal.
  if (!exceedsServerActionBody([code]) && isReactPaste(code)) return REACT_PASTE_REFUSAL
  const result = await previewFromCode(code, "html", name, look)
  const nonce = result.creatable ? replacePreview(input, result.rendererBody) : null
  return { ...result, nonce }
}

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
  if (typeof nonce !== "string" || !nonce) {
    current()
    throw new Error("Invalid preview nonce.")
  }
  dropAnswer(nonce)
  clearPreview(nonce)
}
