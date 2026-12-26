import { COLOUR_AXES, COLOUR_PREFIX, type ColourAxis } from "@/lib/blocks/visual-tweak/map-target"
import { colourName, colourSuffix, emitScopedSpacingUtility, isColour } from "@/lib/blocks/visual-tweak/spacing-operation"
import type { SiteColour } from "@/lib/blocks/authoring/style-values"
import type { EditRow, PendingEdits, PendingTweakTarget } from "./visual-tweak-reducer"

export type ColourUse = Exclude<ColourAxis, `dark:${string}`>
const USES = COLOUR_AXES.filter((axis): axis is ColourUse => !axis.startsWith("dark:"))
/** One colour of the block, and the tags whose class a pick changes. */
export type ColourRow = {
  use: ColourUse
  name: string
  targets: PendingTweakTarget[]
  /** The mode of the canvas that shows this colour. */
  dark: boolean
}

/** `indigo-600`, `[#0e7490]`, `primary` or `blue-500/20`: no variable, no colour that is not one. */
const NAME = /^(?!(?:transparent|current|inherit)$)(?:[a-z][\w-]*|\[[^\]]+\])(\/(?:\d+(?:\.\d+)?|\[[\d.]+%?\]))?$/
/** The opacity of a colour with its slash; undefined for a class that is no colour. */
const opacity = (name?: string | null) => { const match = name && NAME.exec(name); return match ? match[1] ?? "" : undefined }

/** The colour that a tag holds in the draft, null without one. Undefined: nobody
 *  can say which one shows, or the class cannot be changed safely. */
function colourOf(target: PendingTweakTarget, axis: ColourAxis, edits: PendingEdits): string | null | undefined {
  const edit = edits[target.loc]?.[axis]
  if (edit) return edit.remove ? null : colourName(edit.suffix)
  const important = target.sourceClassTokens.filter((token) => /(?:^|:)!|!$/.test(token)).map((token) => token.replace(/(^|:)!|!$/g, "$1"))
  const unsafe = [...important, ...(target.conditionalClassTokens ?? [])]
  const own = target.sourceClassTokens.flatMap((token) => colourSuffix(token, axis) ?? [])
  if (!target.editable || own.length > 1 || unsafe.some((token) => colourSuffix(token, axis) !== null)) return undefined
  return own.length ? colourName(own[0]) : null
}

/** In dark mode a `dark:` background of the tag draws over its `hover:` background: only `dark:hover:` shows on it. */
const hidesHover = (target: PendingTweakTarget, use: ColourUse, edits: PendingEdits) =>
  use === "hover:background-color" && colourOf(target, "dark:background-color", edits) !== null

/** The colour that a tag itself shows for one use: in dark mode its `dark:` class goes first. */
function shownColour(target: PendingTweakTarget, use: ColourUse, edits: PendingEdits, dark: boolean) {
  const [plain, night] = [colourOf(target, use, edits), colourOf(target, `dark:${use}`, edits)]
  return plain === undefined || night === undefined ? undefined
    : dark ? night ?? (hidesHover(target, use, edits) ? null : plain) : plain
}

/** Nothing selected: one row for each use and colour, in the order of the block. */
export function blockRows(targets: readonly PendingTweakTarget[], edits: PendingEdits, dark: boolean): ColourRow[] {
  const rows = new Map<string, ColourRow>()
  for (const use of USES)
    for (const target of targets) {
      const name = shownColour(target, use, edits, dark)
      if (!name || !NAME.test(name)) continue
      const row = rows.get(`${use} ${name}`) ?? { use, name, targets: [], dark }
      row.targets.push(target)
      rows.set(`${use} ${name}`, row)
    }
  return [...rows.values()]
}

/** A part selected: its own colours, and the text colour that it gets from a parent. */
export function partRows(element: Element, targets: readonly PendingTweakTarget[], edits: PendingEdits, dark: boolean): ColourRow[] {
  const chain: { element: Element; target: PendingTweakTarget }[] = []
  for (let node: Element | null = element; node; node = node.parentElement) {
    const loc = node.getAttribute("data-tweak-loc")
    const target = loc && targets.find((target) => target.loc === loc)
    if (target) chain.push({ element: node, target })
  }
  if (!chain.length) return []
  const read = (index: number, use: ColourUse) => shownColour(chain[index].target, use, edits, dark)
  const rows: ColourRow[] = []
  const holder = chain.findIndex((_, index) => !["current", "inherit", null].includes(read(index, "color") as string | null))
  const name = holder < 0 ? null : read(holder, "color")
  if (name && NAME.test(name)) {
    // The words of a link or a button are the link: its class changes, not the label's.
    const link = chain[0].target.tag === "Text" ? chain.findIndex(({ element }) => element.matches("a,button")) : -1
    const part = holder <= link ? holder : Math.max(link, 0)
    const shown = (index: number) => getComputedStyle(chain[index].element).color
    // Formatted text and titles of the kit can draw a colour that no class of the block sets.
    if (holder === 0 || chain[0].target.tag === "Text" || !/^[A-Z]/.test(chain[0].target.tag) || shown(0) === shown(holder))
      rows.push({ use: "color", name, targets: [chain[part].target], dark })
  }
  return [...rows, ...blockRows([chain[0].target], edits, dark).filter(({ use }) => use !== "color")]
}

/** A name of the site can also be a text size (`text-heading`): the writer takes it as a colour for the background only. */
export function takesColour(use: ColourUse, name: string): boolean {
  return colourSuffix(`${COLOUR_PREFIX[use]}-${name}`, use) === name
}

/** The changes of one pick: one step for Undo. The site's colour follows light and dark
 *  itself, so the `dark:` class leaves. It stays with the new name for an opacity of its own, or to show at all. */
export function pickColour({ use, name: shown, targets, dark }: ColourRow, name: string, edits: PendingEdits): EditRow[] {
  return targets.flatMap((target) => {
    const change = (axis: ColourAxis, suffix: string | null): EditRow =>
      ({ path: target.loc, axis, edit: { suffix: suffix ?? "", valueRem: 0, target, ...(suffix === null ? { remove: true } : {}) } })
    const night = `dark:${use}` as const
    const [plain, other] = [use, night].map((axis) => colourOf(target, axis, edits))
    // A colour in dark mode only: light stays as it is.
    if (dark && opacity(plain) === undefined && opacity(other) !== undefined) return [change(night, name + opacity(other))]
    const kept = opacity(plain) ?? opacity(shown)!
    const own = opacity(other) ?? kept
    return [change(use, name + kept), ...(other ? [change(night, own === kept && !hidesHover(target, use, edits) ? null : name + own)] : [])]
  })
}

/** What a colour name stands for in CSS. */
export function colourValue(name: string, site: readonly SiteColour[]): string {
  const [, share] = NAME.exec(name)?.[1]?.match(/([\d.]+%?)/) ?? []
  if (share) {
    const percent = share.endsWith("%") ? share : `${name.endsWith("]") ? Number(share) * 100 : share}%`
    return `color-mix(in oklab, ${colourValue(name.slice(0, name.lastIndexOf("/")), site)} ${percent}, transparent)`
  }
  if (name.startsWith("[")) return name.slice(1, -1).replace(/^color:/, "").replaceAll("_", " ")
  return site.find((colour) => colour.name === name)?.value ?? `var(--color-${name})`
}

/** Draws the colours of the draft in the canvas as they will be after Save: the class itself
 *  changes, so `hover:`, `dark:` and screen sizes of the paste still win. A site colour that the
 *  block did not use before has no CSS yet, so it gets a rule here. It stands after all of Tailwind's:
 *  its weight gives it the rank of the class. The answer takes all of it away. */
export function paintColours(doc: Document, rows: readonly EditRow[], site: readonly SiteColour[]): () => void {
  const undo: (() => void)[] = []
  const rules = new Set<string>()
  const order = (row: EditRow) => (COLOUR_AXES as readonly string[]).indexOf(row.axis)
  for (const { axis, edit } of rows.toSorted((a, b) => order(a) - order(b))) {
    if (!isColour(axis)) continue
    const colour = colourName(edit.suffix)
    const next = edit.remove ? [] : [emitScopedSpacingUtility(axis, edit.suffix, "desktop")]
    if (next.length && site.some(({ name }) => name === colour.replace(/\/.*/, ""))) {
      const name = `.${next[0].replace(/[^\w-]/g, "\\$&")}`
      const [dark, hover] = [axis.startsWith("dark:"), axis.includes("hover:")]
      // Over a normal background, under the `dark:` and `focus:` that Tailwind ranks after `hover:`.
      const selector = dark ? `${name}:is(.dark *)${hover ? ":where(:hover)" : ""}` : hover ? `${name}:where(:hover)`
        // In `.prose` the rule needs the weight of a class: `.prose` sets a colour itself.
        : `:where(${name}), .prose:where(${name})`
      const rule = `${selector} { ${axis.replace(/^.*:/, "")}: ${colourValue(colour, site)}; }`
      rules.add(hover ? `@media (hover: hover) { ${rule} }` : rule)
    }
    for (const element of doc.querySelectorAll("[data-tweak-loc]")) {
      if (element.getAttribute("data-tweak-loc") !== edit.target.loc) continue
      const replaced = [...element.classList].filter((token) => colourSuffix(token, axis) !== null)
      // React writes the whole list: once it has drawn the saved source the mark is gone, and the new class stays.
      const mark = `draft:${axis}`
      element.classList.remove(...replaced)
      element.classList.add(...next, mark)
      undo.push(() => {
        if (!element.classList.contains(mark)) return
        element.classList.remove(...next, mark)
        element.classList.add(...replaced)
      })
    }
  }
  if (rules.size) {
    const style = doc.createElement("style")
    style.textContent = `@layer utilities { ${[...rules].join(" ")} }`
    doc.body.append(style)
    undo.push(() => style.remove())
  }
  return () => undo.forEach((step) => step())
}
