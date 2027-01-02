import { THEME_AXIS } from "@/lib/blocks/visual-tweak/map-target"
import { colourSuffix, emitScopedSpacingUtility, findExpectedSpacingUtility, heldByCondition, isLook, placeBehindTheme, scopedSpacingSuffix } from "@/lib/blocks/visual-tweak/spacing-operation"
import type { ContainerTheme } from "@/lib/site/container-theme"
import { colourOf, lookRow } from "./colour-rows"
import type { EditRow, PendingEdits, PendingTweakTarget } from "./visual-tweak-reducer"

/** The tags that hold other parts. */
const CONTAINER = /^(?:section|div|article|aside|header|footer|main|nav|figure|form|fieldset|ul|ol|li|dl|address)$/
/** What a theme writes beside its own class: the background and the words of the site in that mode. */
const COLOURS = { "background-color": "background", color: "foreground" } as const

/** The theme of a container in the draft, null when it is as the page. Undefined for a part that cannot take one. */
export function themeOf(target: PendingTweakTarget, edits: PendingEdits): ContainerTheme | null | undefined {
  const own = target.sourceClassTokens.filter((token) => scopedSpacingSuffix(token, THEME_AXIS, "desktop") !== null)
  if (!target.editable || !CONTAINER.test(target.tag) || own.length > 1 || heldByCondition(target.conditionalClassTokens, THEME_AXIS, "desktop")) return undefined
  const edit = edits[target.loc]?.[THEME_AXIS]
  return ((edit ? !edit.remove && edit.suffix : own[0]) || null) as ContainerTheme | null
}

/** The classes of a tag as Save would write them now, for each string of the source: one, or those of a `cn()`. */
function draftOf(target: PendingTweakTarget, edits: PendingEdits) {
  let from = 0
  // What is new in a `cn()` comes in a string of its own, the last one.
  const strings = target.stringClassCounts
    ? [...target.stringClassCounts.map((count) => target.sourceClassTokens.slice(from, from += count)), []]
    : [[...target.sourceClassTokens]]
  let themed = false
  for (const [axis, edit] of Object.entries(edits[target.loc] ?? {})) {
    if (!edit || !isLook(axis) || axis === "picture") continue
    const was = findExpectedSpacingUtility(strings.flat(), axis, "desktop")
    const tokens = strings.find((own) => was ? own.includes(was) : themed && placeBehindTheme(own, axis)) ?? strings.at(-1)!
    const next = edit.remove ? [] : [emitScopedSpacingUtility(axis, edit.suffix, "desktop")]
    if (was) tokens.splice(tokens.indexOf(was), 1, ...next)
    else tokens.splice((themed && placeBehindTheme(tokens, axis)) || tokens.length, 0, ...next)
    themed ||= axis === THEME_AXIS && !edit.remove
  }
  return strings
}

/** The changes of one pick: one step for Undo. A colour that the owner chose for the background or the words stays.
 *  Without a theme only the classes leave that a pick here writes, at its place, in the same string as the theme: `bg-background`
 *  directly behind the theme, and `text-foreground` directly behind the theme or that `bg-background`. All others are of the owner. */
export function pickTheme(target: PendingTweakTarget, theme: ContainerTheme | null, edits: PendingEdits): EditRow[] {
  const axes = Object.keys(COLOURS) as (keyof typeof COLOURS)[]
  if (theme) return [lookRow(target, THEME_AXIS, theme),
    ...axes.flatMap((axis) => colourOf(target, axis, edits) === null ? lookRow(target, axis, COLOURS[axis]) : [])]
  const isTheme = (token: string) => scopedSpacingSuffix(token, THEME_AXIS, "desktop") !== null
  const tokens = draftOf(target, edits).find((own) => own.some(isTheme)) ?? []
  let place = tokens.findIndex(isTheme) + 1
  const written = axes.filter((axis) => place > 0 && colourSuffix(tokens[place] ?? "", axis) === COLOURS[axis] && place++)
  // Save refuses a change of a colour that a condition sets too. That one stays, and the other one with it: words without their background can be unreadable.
  const isHeld = written.some((axis) => heldByCondition(target.conditionalClassTokens, axis, "desktop"))
  return [THEME_AXIS, ...(isHeld ? [] : written)].map((axis) => lookRow(target, axis, null))
}
