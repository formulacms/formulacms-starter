"use server"

import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { isReactPaste, REACT_PASTE_REFUSAL } from "@/lib/blocks/authoring/code/is-react-paste"
import { previewFromCode } from "@/lib/blocks/authoring/code/server"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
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

export async function clearCodePreviewAction(nonce: string) {
  assertLocalDevelopment("Block preview")
  await requirePreviewOwner()
  if (typeof nonce !== "string" || !nonce) {
    current()
    throw new Error("Invalid preview nonce.")
  }
  clearPreview(nonce)
}
