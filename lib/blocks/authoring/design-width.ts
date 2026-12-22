/**
 * The one definition of "how wide was this design made for?" (block-fidelity
 * plan §5 B2). Deliberately free of any `"use client"` directive and of Node
 * built-ins, so the browser prompt, the two server actions, and the CLI all
 * share the rule instead of re-typing it — four copies is how they drift.
 */

/** Plain-language refusal for server and CLI checks. */
export const DESIGN_WIDTH_REQUIRED =
  "Say how wide this design was made for, in pixels — it must be more than zero."

/** A design width is a number of pixels greater than zero. */
export function isDesignWidth(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

/** Only an explicit frame width supplies context for the model. */
export function designWidthInstruction(width: unknown): string {
  if (width === undefined) return ""
  if (!isDesignWidth(width)) throw new Error(DESIGN_WIDTH_REQUIRED)
  return `The reference frame is ${width} CSS pixels wide. Keep the design’s responsive column limits.`
}

/**
 * Read a typed or form-supplied answer. Kept pure so "a positive finite width
 * is required before save" is testable without a browser.
 */
export function parseDesignWidth(
  value: string
):
  | { ok: true; cssWidth: number }
  | { ok: false; error: "widthRequired" | "widthInvalid" } {
  const trimmed = value.trim()
  if (trimmed === "") {
    return { ok: false, error: "widthRequired" }
  }
  const cssWidth = Number(trimmed)
  if (!isDesignWidth(cssWidth)) {
    return { ok: false, error: "widthInvalid" }
  }
  return { ok: true, cssWidth }
}
