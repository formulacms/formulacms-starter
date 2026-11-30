import { placeRichTextCaret } from "../../rich-text-caret"
import type { PreviewFieldSelection } from "../../visual-editing-types"

/** Called by the parent editor after the frame reports the page-owned target. */
export function focusPageHeading(target: PreviewFieldSelection) {
  const host = document.getElementById("page-title")
  if (!host || host.getAttribute("contenteditable") !== "true") return
  if (!placeRichTextCaret(host, target.textOffset ?? 1, target.clickCount))
    host.focus({ preventScroll: true })
}
