import type { SpacingScreen } from "@/lib/blocks/visual-tweak/responsive-spacing"

export type BlockPreviewView = SpacingScreen

export type BlockPreviewFrame = {
  width: number
  height: number
}

export const BLOCK_PREVIEW_WIDTHS: Record<BlockPreviewView, number> = {
  desktop: 1280,
  tablet: 768,
  mobile: 390,
}

export const INITIAL_BLOCK_PREVIEW_HEIGHT = 600

/** What opens a closed part: an accordion, a menu, a `details`, a tab. */
export const CLOSED_PART =
  '[aria-expanded="false"],details:not([open])>summary,[role="tab"][aria-selected="false"]'

/** Runs in the frame before React does: in Edit no click follows a link, sends a form or uses a button. */
export const PICK_ONLY_SCRIPT =
  "document.addEventListener('click',function(e){var t=e.target;" +
  "if(document.documentElement.dataset.simMode!=='preview'&&t&&t.closest&&t.closest('a,button,summary'))e.preventDefault()},true)"
