"use client"

import { useLayoutEffect, useRef } from "react"
import { ArrowDown, ArrowUp } from "lucide-react"

type MoveDirection = "up" | "down"

const arrowClass =
  "rounded p-1 text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30 aria-disabled:cursor-not-allowed aria-disabled:opacity-30"

/**
 * After an arrow moves a row, puts the focus on the same arrow at the row's new
 * place, also when React rebuilt the row. `listRef` goes on the element whose
 * children are the rows. Arrows call `moveByArrow`; a mouse drag calls `move`
 * itself, so it never moves the focus. Give each row `scroll-mb-8`: the first
 * move shows the "Unsaved changes" bar, which pushes the page down.
 */
export function useMoveArrowFocus(
  items: unknown[],
  move: (from: number, to: number) => void
) {
  const listRef = useRef<HTMLDivElement>(null)
  const moved = useRef<{ index: number; direction: MoveDirection } | null>(null)

  useLayoutEffect(() => {
    const target = moved.current
    moved.current = null
    if (!target) return
    // The user is already somewhere else: leave the focus there.
    const active = document.activeElement
    if (active && active !== document.body && !active.closest("[data-move-arrow]"))
      return
    // A row's own arrows come before its fields, so the first match is never an
    // arrow of a list inside the row.
    const row = listRef.current?.children[target.index]
    const arrow = row?.querySelector<HTMLElement>(
      `[data-move-arrow="${target.direction}"]`
    )
    arrow?.focus({ preventScroll: true })
    // The whole row first, then the arrow: it stays in view in a taller row.
    // Instant: in a smooth scrolling pane the second call cancels the first.
    row?.scrollIntoView({ block: "nearest", behavior: "instant" })
    arrow?.scrollIntoView({ block: "nearest", behavior: "instant" })
  }, [items])

  function moveByArrow(from: number, to: number) {
    moved.current = { index: to, direction: to < from ? "up" : "down" }
    move(from, to)
  }

  return { listRef, moveByArrow }
}

/**
 * Move up and Move down for one row, drawn like the arrows of a page section.
 * At the first or last row the arrow only looks disabled, so it keeps the focus.
 */
export function MoveArrows({
  index,
  count,
  upLabel,
  downLabel,
  onMove,
}: {
  index: number
  count: number
  upLabel: string
  downLabel: string
  onMove: (from: number, to: number) => void
}) {
  const arrows = [
    { direction: "up", to: index - 1, label: upLabel, Icon: ArrowUp },
    { direction: "down", to: index + 1, label: downLabel, Icon: ArrowDown },
  ] as const
  return arrows.map(({ direction, to, label, Icon }) => {
    const atEnd = to < 0 || to >= count
    return (
      <button
        key={direction}
        type="button"
        data-move-arrow={direction}
        disabled={count === 1}
        aria-disabled={atEnd || undefined}
        onClick={() => {
          if (!atEnd) onMove(index, to)
        }}
        aria-label={label}
        title={label}
        className={arrowClass}
      >
        <Icon className="size-4" />
      </button>
    )
  })
}
