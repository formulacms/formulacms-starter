import { createElement, type HTMLAttributes } from "react"

/** The mark of every title, for the one title style in globals.css (ADR-0055, 2026-12-25). */
export const TITLE_STYLE = { "data-title-lines": "" }

/** A single native heading host, safe to import from client islands. */
export function HeadingSlot({
  level,
  ...props
}: HTMLAttributes<HTMLHeadingElement> & { level: number }) {
  const bounded = Number.isFinite(level)
    ? Math.max(1, Math.min(6, Math.trunc(level)))
    : 2
  return createElement(`h${bounded}`, { ...props, ...TITLE_STYLE })
}
