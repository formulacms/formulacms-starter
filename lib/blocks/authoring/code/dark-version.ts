import colors from "tailwindcss/colors"
import ts from "typescript"
import { contrastRatio, formatRatio, MINIMUM_CONTRAST, parseColor } from "../../../design-system/color"
import { scanCss, walkCss } from "../../../design-system/css-scan"
import { aiRendererResult, type FromCodeFields } from "../renderer-expression-rule"
import { lintRendererSourceText } from "../renderer-source-lint"
import { colourProperties } from "./dark-colours"
import { classParts, ownName } from "./paint-containment"
import { codeFaults, repairFault, type RepairFault } from "./repair"

// The dark version of a finished block: AI gives a table, tag number -> dark classes. This code checks the table, adds
// its classes behind the light ones, and measures each text and icon on its background, in dark and in light.

/** One tag of the block. A link and the button that stands in for it have one number. */
export type Tag = {
  n: number; name: string; field?: string; tokens: string[]; children: Tag[]; parent?: Tag
  /** One button of a choice, or the box round all of them: no words of its own. */
  isPart?: boolean
  nameEnd: number
  /** Where the text of its className starts and ends. */
  classStart?: number; classEnd?: number
  /** Where the code of its className starts and ends, when it is not a plain text. */
  classCode?: [from: number, to: number]
}

export function readTags(body: string): Tag[] {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const tags: Tag[] = []
  let n = 0
  const visit = (node: ts.Node, parent?: Tag) => {
    if (ts.isConditionalExpression(node)) {
      const first = n
      visit(node.whenTrue, parent)
      n = first
      return visit(node.whenFalse, parent)
    }
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
    let around = parent
    if (tag) {
      const [, plain, inList] = /\bfieldPath=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(tag.getText(file)) ?? []
      // What a visitor types is no field. The label says which input it is.
      const input = tag.tagName.getText(file) === "KitInput" ? /\bname="([^"]*)"/.exec(tag.getText(file))?.[1] : undefined, isPart = !!input && (ts.isJsxElement(node) || /\boption=/.test(tag.getText(file)))
      around = { n: ++n, name: tag.tagName.getText(file), field: input ? `primary.${input}Label` : plain ?? inList, tokens: [], children: [], parent, ...(isPart && { isPart }), nameEnd: tag.tagName.end }
      for (const { name, initializer } of tag.attributes.properties.filter(ts.isJsxAttribute)) {
        if (name.getText(file) !== "className" || !initializer) continue
        if (!ts.isStringLiteral(initializer)) { around.classCode = [initializer.getStart(file) + 1, initializer.end - 1]; continue }
        around.tokens = initializer.text.split(/\s+/).filter(Boolean)
        around.classStart = initializer.getStart(file) + 1
        around.classEnd = initializer.end - 1
      }
      parent?.children.push(around)
      tags.push(around)
    }
    ts.forEachChild(node, child => visit(child, around))
  }
  visit(file)
  return tags
}

/** Red, green and blue from 0 to 255, as a browser mixes them. */
export type Rgb = readonly [number, number, number]
export type Paint = { rgb: Rgb; alpha: number }
type Tokens = Map<string, string>
type Place = "root" | "rootDark" | "own" | "ownDark"
/** `inner`: where the class `dark` sets the colours again, so on a part with that class, and on the page around the public part. */
export type SiteColours = { light: Tokens; dark: Tokens; inner: Tokens }

/** The colours that the site gives its pages, from the CSS of the site (`siteCss`).
 * What `[data-public-ui]` sets wins from what it takes over from `:root` or `.dark`. On one element the layer of
 * `site/styles` wins from all of formulacms, so a value for light only holds in dark too, and a rule without a
 * layer (`site/shadcn.css`) wins from both. */
export function siteColoursOf(css: string): SiteColours {
  const theme: Tokens = new Map()
  const [base, site, bare] = Array.from({ length: 3 }, () => ({ root: new Map(), rootDark: new Map(), own: new Map(), ownDark: new Map() }) as Record<Place, Tokens>)
  const ranks = [base!, site!, bare!]
  const places: Record<string, Place> = { ":root": "root", ".dark": "rootDark", "[data-public-ui]": "own",
    ".dark [data-public-ui]": "ownDark", "[data-public-ui].dark": "ownDark", "[data-public-ui] .dark": "ownDark" }
  walkCss(scanCss(css).nodes, (node, around) => {
    const at = around.at(-1)
    if (node.kind !== "declaration" || !node.property.startsWith("--")) return
    if (at?.kind === "at-block" && at.name === "theme") theme.set(node.property, node.value)
    if (at?.kind !== "rule") return
    const layers = around.flatMap((one) => one.kind === "at-block" && one.name === "layer" ? [one.params] : [])
    const rank = layers.length === 0 ? bare! : layers.includes("site-public") ? site! : base!
    for (const name of at.selector.split(",")) {
      const place = places[name.trim().replace(/\s+/g, " ")]
      if (place) rank[place].set(node.property, node.value)
    }
  })
  const from = (...names: Place[]) => ranks.flatMap((rank) => names.flatMap((name) => [...rank[name]]))
  const light = new Map([...theme, ...from("root"), ...from("own")])
  return { light, dark: new Map([...theme, ...from("root", "rootDark"), ...from("own", "ownDark")]), inner: new Map([...light, ...from("rootDark", "ownDark")]) }
}
/** The value behind a name of the site. */
function valueOf(name: string, tokens?: Tokens) {
  let css = tokens?.get(name)
  for (let i = 0; i < 9 && css?.startsWith("var("); i++) css = tokens?.get(css.slice(4, -1).trim())
  return css
}

export const palette = new Map(Object.entries(colors as unknown as Record<string, string | Record<string, string>>).flatMap(([name, value]) =>
  typeof value !== "string" ? Object.entries(value).map(([step, css]) => [`${name}-${step}`, css] as const)
    : /^(?:black|white|transparent)$/.test(name) ? [[name, value] as const] : []))

/** `none` of a CSS colour counts as 0: https://www.w3.org/TR/css-color-4/#missing. So each `neutral` of the palette can be read. */
const withoutNone = (css: string) => css.replace(/\bnone\b/g, "0")
/** Undefined: a colour that this code cannot read, so the contrast on it or in it is not known. */
export function paintOf(css: string, opacity = 1): Paint | undefined {
  if (css === "transparent") return { rgb: [0, 0, 0], alpha: 0 }
  const [, hue, ...shares] = /^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%?[,\s]+([\d.]+)%?\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i.exec(css) ?? []
  const [full = 0, bright = 0] = shares.map(share => Number(share) / 100)
  const channel = (at: number) => {
    const k = (at + Number(hue) / 30) % 12
    return 255 * (bright - full * Math.min(bright, 1 - bright) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  // Red, green and blue in percent: `parseColor` would take them for numbers up to 255.
  const linear = /^rgba?\(\s*[\d.]+%/i.test(css) ? null : parseColor(hue ? `rgb(${[0, 8, 4].map(at => channel(at).toFixed(3)).join(" ")})` : css)
  if (!linear) return
  // The opacity: the last digits of #rgba and #rrggbbaa, or the value behind a slash or a third comma.
  const [, digit, digits = digit && digit + digit] = /^#(?:.{3}(.)|.{6}(..))$/.exec(css) ?? []
  const [, part, percent] = /(?:\/|^\w+\((?:[^,]+,){3})\s*([\d.]+)(%?)\s*\)$/.exec(css) ?? []
  const own = digits ? parseInt(digits, 16) / 255 : part ? Number(part) / (percent ? 100 : 1) : 1
  const rgb = [linear.r, linear.g, linear.b].map(value => 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055))
  return { rgb: rgb as unknown as Rgb, alpha: opacity * own }
}

const colourClass = new RegExp(`^(${colourProperties})-(\\[[^\\]]*\\]|.+?)(?:/(.+))?$`)
/** Colours of a class that `colourOf` cannot read. */
const unread = /^(?:\((?:color:)?--|\[(?:var|oklab|lab|lch|hwb)\()/
/** The property and the colour of a class. Undefined for a class that gives no colour. `strict`: a colour without `paint` for one that cannot be read. */
export function colourOf(name: string, tokens?: Tokens, strict = false): { property: string; value: string; opacity?: string; inherits?: true; paint?: Paint } | undefined {
  const [, property, value, opacity] = colourClass.exec(name) ?? []
  if (!property || !value) return
  if (/^(?:current|inherit)$/.test(value)) return { property, value, ...(property === "text" && { inherits: true }) }
  const css = palette.get(value) ?? /^\[((?:#|rgb|hsl|oklch|color).*)\]$/.exec(value)?.[1]?.replaceAll("_", " ") ?? valueOf(`--color-${value}`, tokens)
  if (!css || !/^(?:#|rgb|hsl|oklch|color|black|white|transparent)/.test(css)) return strict && (css || unread.test(value) || tokens?.has(`--color-${value}`)) ? { property, value } : undefined
  const share = /^\[?([\d.]+)(%?)\]?$/.exec(opacity ?? "")
  return { property, value, opacity, paint: opacity && !share ? undefined : paintOf(strict ? withoutNone(css) : css, share ? Number(share[1]) / (opacity!.startsWith("[") && !share[2] ? 1 : 100) : 1) }
}

const widths = ["sm", "md", "lg", "xl", "2xl"]
/** Below the first width, and from each one on. */
export const steps = [0, ...widths.map((_, i) => i + 1)]
export const widthOf = (condition: string) => {
  const [, below, name] = /^(max-)?(sm|md|lg|xl|2xl)$/.exec(condition) ?? []
  return name ? { below: !!below, at: widths.indexOf(name) + 1 } : undefined
}
/** One moment of the page: a width, the tag under the pointer, and the other conditions that hold.
 * `strict`: counts too what "Create a dark version" leaves out, because its answers must stay. */
export type State = { dark: boolean; width: number; pointer?: Tag; on: Set<string>; strict?: boolean }

export function above(tag: Tag, is: (tag: Tag) => boolean): Tag | undefined {
  for (let at: Tag | undefined = tag; at; at = at.parent) if (is(at)) return at
}
/** The tag that has to be under the pointer. */
function pointerTarget(condition: string, tag: Tag) {
  if (condition === "hover") return tag
  const [group, name = ""] = /^group-hover(\/.+)?$/.exec(condition) ?? []
  return group && tag.parent ? above(tag.parent, ({ tokens }) => tokens.includes(`group${name}`)) : undefined
}
/** Whether a tag, or one around it, has the class `dark`. */
const inDark = (tag: Tag | undefined, { strict }: State) => !!strict && !!tag && !!above(tag, ({ tokens }) => tokens.includes("dark"))
function holds(condition: string, tag: Tag, state: State) {
  const { dark, width, pointer, on } = state
  if (condition === "dark") return dark || inDark(tag.parent, state)
  const at = widthOf(condition)
  if (at) return width >= at.at !== at.below
  const target = pointerTarget(condition, tag)
  return target ? !!pointer && !!above(pointer, one => one === target) : on.has(`${tag.n} ${condition}`)
}

/** Under the pointer, or in another state: the conditions of a class that are no width and not `dark`. */
export function momentOf(rest: string[], tag: Tag) {
  const pointer = rest.map(condition => pointerTarget(condition, tag)).filter(one => one !== undefined).sort((a, b) => a.n - b.n).at(-1)
  return { pointer, on: new Set(rest.filter(condition => !pointerTarget(condition, tag)).map(condition => `${tag.n} ${condition}`)) }
}

/** What the winning class of a tag says. `dark:` stands behind `hover:` in the CSS file and counts the same, so it wins from it. */
export function winner<T>(tag: Tag, state: State, read: (name: string) => T | undefined): T | undefined {
  let best: { value: T; rank: number } | undefined
  for (const token of tag.tokens) {
    const { conditions, before, after } = classParts(token)
    const name = ownName(token)
    const value = name === undefined ? undefined : read(name)
    if (value === undefined || !conditions.every(condition => holds(condition, tag, state))) continue
    const at = conditions.map(widthOf).filter(one => one !== undefined)
    // Important, then the number of conditions that count, then the place in the CSS file.
    const rank = (after || before.endsWith("!") ? 1000 : 0) + 100 * (conditions.length - at.length) + (conditions.includes("dark") ? 10 : 0) +
      Math.max(0, ...at.map(({ below, at }) => below ? 0.5 : at))
    if (!best || rank >= best.rank) best = { value, rank }
  }
  return best?.value
}

/** The darkest and the lightest colour that a place can have. Equal: its colour is known. */
export type Span = readonly [Rgb, Rgb]
/** A picture, a gradient, or a colour that cannot be read. */
const any: Span = [[0, 0, 0], [255, 255, 255]]
const mix = (top: Span, alpha: number, under: Span) =>
  [0, 1].map(end => [0, 1, 2].map(i => top[end]![i]! * alpha + under[end]![i]! * (1 - alpha))) as unknown as Span
const over = (top: Paint | undefined, under: Span) => top ? mix([top.rgb, top.rgb], top.alpha, under) : any
export const picture = /^bg-(?:gradient-|linear-|radial|conic|\[(?:url|image|linear|radial|conic|repeating))/
const has = (tag: Tag, state: State, is: (name: string) => boolean) => winner(tag, state, name => is(name) || undefined) ?? false
/** Not a number: an opacity that cannot be read. */
function opacityOf(name: string, strict?: boolean) {
  const [, value] = /^opacity-(\d+)$/.exec(name) ?? []
  const [, own, percent] = /^opacity-\[?([\d.]+)(%?)\]?$/.exec(name) ?? []
  if (value || !strict || !name.startsWith("opacity-")) return value ? Number(value) / 100 : undefined
  return Number(own) / (percent || !name.includes("[") ? 100 : 1)
}
const pixels: Record<string, number> = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128 }
function sizeOf(name: string) {
  const [, step, value, unit] = /^text-(?:(\w+)|\[([\d.]+)(px|rem)\])(?:\/.+)?$/.exec(name) ?? []
  return step ? pixels[step] : value ? Number(value) * (unit === "rem" ? 16 : 1) : undefined
}
const boldOf = (name: string) => /^font-(?:thin|(?:extra)?light|normal|medium|semibold)$/.test(name) ? false : /^font-(?:(?:extra)?bold|black)$/.test(name) || undefined

type Seen = { text: Span; back: Span; textFrom?: Tag; backFrom?: Tag; large: boolean }

/** A text or an icon and what lies behind it, both mixed as a browser does it. */
export function look(leaf: Tag, state: State, site: SiteColours): Seen {
  const { strict } = state
  const colour = (tag: Tag, property: string) => winner(tag, state, name => {
    const found = colourOf(name, inDark(tag, state) ? site.inner : state.dark ? site.dark : site.light, strict)
    return found?.property === property ? found : undefined
  })
  const page = (name: string, or: string) => {
    const tokens = state.dark ? site.inner : site.light
    // Strict: a value that stands there and cannot be read is no colour.
    return paintOf(strict ? withoutNone(tokens.has(name) ? valueOf(name, tokens) ?? "?" : or) : tokens.get(name) ?? or)
  }
  const textFrom = above(leaf, tag => { const found = colour(tag, "text"); return !!found && !found.inherits })
  const text = textFrom ? colour(textFrom, "text")!.paint : page("--foreground", state.dark ? "white" : "black")
  let backFrom: Tag | undefined
  const layer = (tag: Tag, under: Span) => {
    if (tag.name === "KitImage" || has(tag, state, name => picture.test(name))) return any
    const found = colour(tag, "bg")
    if (!found || found.paint?.alpha === 0) return under
    backFrom = tag
    return over(found.paint, under)
  }
  const covers = (tag: Tag) => has(tag, state, name => name === "inset-0" || name === "size-full") ||
    has(tag, state, name => name === "w-full") && has(tag, state, name => name === "h-full")
  /** Lies on another part of the page. */
  const floats = (tag: Tag) => strict ? /^(?:absolute|fixed|sticky)$/.test(winner(tag, state, name => /^(?:static|relative|absolute|fixed|sticky)$/.exec(name)?.[0]) ?? "")
    : has(tag, state, name => name === "absolute")
  const faded = (tag: Tag, span: Span, under: Span) => {
    const alpha = winner(tag, state, name => opacityOf(name, strict)) ?? 1
    return Number.isNaN(alpha) ? any : mix(span, alpha, under)
  }
  /** A layer that lies over the whole parent, such as a picture with a dark sheet on it. Strict: a smaller picture can lie behind the text too. */
  const sheet = (tag: Tag, under: Span): Span => {
    const own = layer(tag, under)
    const all = tag.children.filter(child => strict || covers(child)).reduce((back, child) => sheet(child, back), covers(tag) || own === any ? own : under)
    return strict ? faded(tag, all, under) : all
  }
  const chain: Tag[] = []
  above(leaf, tag => { chain.unshift(tag); return false })
  const paint = (i: number, below: Span): Pick<Seen, "text" | "back"> => {
    const tag = chain[i]!
    const under = strict && floats(tag) ? any : below
    let back = layer(tag, under)
    for (const child of i + 1 < chain.length ? tag.children : []) {
      if (child !== chain[i + 1] && (strict || covers(child)) && floats(child)) back = sheet(child, back)
    }
    const inside = i + 1 < chain.length ? paint(i + 1, back) : { text: over(text, back), back }
    return { text: faded(tag, inside.text, under), back: faded(tag, inside.back, under) }
  }
  let [size, bold]: [number | undefined, boolean | undefined] = [undefined, undefined]
  above(leaf, tag => {
    size ??= winner(tag, state, sizeOf)
    bold ??= winner(tag, state, boldOf) ?? (/^(?:strong|b)$/.test(tag.name) || undefined)
    return false
  })
  const ground = page("--background", state.dark ? "black" : "white")
  const seen = paint(0, ground ? [ground.rgb, ground.rgb] : any)
  return { ...seen, textFrom, backFrom, large: (size ?? 16) >= 24 || !!bold && (size ?? 16) >= 18.66 }
}

/** Each moment in which a tag around the leaf, or the leaf, looks different. */
function momentsOf(leaf: Tag) {
  const moments = new Map<string, Omit<State, "dark" | "width">>([["", { on: new Set() }]])
  const at = new Set([0])
  above(leaf, tag => {
    for (const token of tag.tokens) {
      const name = ownName(token)
      if (name === undefined || !/^(?:text|bg|font|opacity)-/.test(name)) continue
      const rest = classParts(token).conditions.filter(condition => {
        const width = widthOf(condition)
        if (width) at.add(width.below ? width.at - 1 : width.at)
        return !width && condition !== "dark"
      })
      if (rest.length) moments.set(`${rest.join(" ")} of tag ${tag.n}`, momentOf(rest, tag))
    }
    return false
  })
  return { moments, reached: [...at].sort() }
}

const toBlack = (rgb: Rgb) => contrastRatio(parseColor(`rgb(${rgb.map(value => Math.max(0, value).toFixed(3)).join(" ")})`)!, { r: 0, g: 0, b: 0 })
/** The lowest and the highest contrast that a text can have with what lies behind it. */
export function contrastOf({ text, back }: Seen) {
  const [[dim, bright], [dark, light]] = [text, back].map(span => span.map(toBlack)) as [[number, number], [number, number]]
  return { low: Math.max(1, dim / light, dark / bright), high: Math.max(bright / dark, light / dim) }
}
const isKnown = (...spans: Span[]) => spans.every(([dark, light]) => dark.every((value, i) => value === light[i]))
/** The contrast when it is known. "Create a dark version" says nothing about the others. */
const ratio = (seen: Seen) => isKnown(seen.text, seen.back) ? contrastOf(seen).low : undefined
export const enough = (leaf: Tag, { large }: Seen) => leaf.name === "KitIcon" || large ? 3 : MINIMUM_CONTRAST
export const isLeaf = ({ name, isPart }: Tag) => !isPart && /^(?:Text|RichText|KitIcon|KitInput)$/.test(name)
export const written = (rgb: Rgb) => `#${rgb.map(value => Math.round(value).toString(16).padStart(2, "0")).join("")}`
const from = (tag?: Tag) => tag ? `from tag ${tag.n}` : "of the site"

/** Each text and icon that cannot be read in dark. Never asks more than the light version gives. */
function unreadable(tags: Tag[], site: SiteColours): RepairFault[] {
  return tags.filter(isLeaf).flatMap(leaf => {
    const { moments, reached } = momentsOf(leaf)
    return [...moments].flatMap(([when, moment]) => {
      for (const width of reached) {
        const [light, dark] = [false, true].map(dark => look(leaf, { ...moment, width, dark }, site)) as [Seen, Seen]
        const [had, got] = [ratio(light), ratio(dark)]
        const needed = Math.min(enough(leaf, dark), had ?? Infinity)
        if (got === undefined || got >= needed) continue
        return [repairFault(["contrast", `tag ${leaf.n}, ${leaf.name} ${leaf.field ?? ""}${when && `, on ${when}`}${width ? `, from ${widths[width - 1]}` : ""}`,
          `at least ${formatRatio(needed)} in dark`,
          `${formatRatio(got)}: ${written(dark.text[0])} (${from(dark.textFrom)}) on ${written(dark.back[0])} (${from(dark.backFrom)})`], `${leaf.n} ${when}`)]
      }
      return []
    })
  })
}

/** What a site owner can be told of a text or an icon. `asPasted`: less than WCAG asks, and no less than the paste has. */
export type Contrast = { tag: number; field?: string; mode: "light" | "dark"; says: "good" | "bad" | "not known"; asPasted?: true }

/** The contrast of each text and icon of a body, in light and in dark, at its worst width and moment.
 * `pasted`: the same tags with the classes of the paste. Nothing has to be better than there in the same mode. */
export function contrastsOf(body: string, pasted: string, site: SiteColours): Contrast[] {
  const [tags, before] = [readTags(body), readTags(pasted)]
  if (tags.length !== before.length) throw new Error("The two bodies do not have the same tags")
  return tags.flatMap((leaf, i) => {
    if (!isLeaf(leaf)) return []
    const old = before[i]!
    // WCAG 1.4.3 leaves out what is disabled.
    const states = [...momentsOf(leaf).moments].flatMap(([when, moment]) => /(?<!not-)disabled/.test(when) ? [] : steps.map(width => ({ ...moment, width })))
    return [false, true].map((dark): Contrast => {
      const said = states.map(state => {
        const seen = look(leaf, { ...state, dark, strict: true }, site)
        const was = look(old, { ...state, dark, strict: true, pointer: state.pointer && before[tags.indexOf(state.pointer)] }, site)
        const [now, had] = [contrastOf(seen), contrastOf(was)]
        const needed = enough(leaf, seen)
        return now.low >= needed ? 0 : now.low >= had.high ? 1 : now.high < Math.min(needed, had.low) ? 3 : 2
      })
      const worst = Math.max(...said)
      return { tag: leaf.n, field: leaf.field, mode: dark ? "dark" : "light", says: (["good", "good", "not known", "bad"] as const)[worst]!, ...(worst === 1 && { asPasted: true }) }
    })
  })
}

export const isTable = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Reads what AI sent: one json object, in a json block or alone. */
export function readDarkTable(text: string): Record<string, unknown> | undefined {
  try {
    const table: unknown = JSON.parse(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(text.trim())?.[1] ?? text)
    if (isTable(table)) return table
  } catch {
    // Not a table.
  }
}

/** The colour of a frame around a tag. */
const frame = /^(?:border(?:-[xytrbles])?|ring|outline)$/

/** The classes of the table that may be added, and what is wrong with the others. */
function checkTable(tags: Tag[], table: Record<string, unknown>, site: SiteColours) {
  const faults: RepairFault[] = []
  const added = new Map<number, string[]>()
  for (const [key, value] of Object.entries(table)) {
    const wrong = (expected: string, found: string) => { faults.push(repairFault(["table", `tag ${key}`, expected, found], `${key} ${found}`)) }
    const tag = tags.find(({ n }) => String(n) === key)
    if (!tag) { wrong(`a number from 1 to ${Math.max(...tags.map(({ n }) => n))}`, "a number that no tag has"); continue }
    if (typeof value !== "string") { wrong("a text with classes", JSON.stringify(value)); continue }
    const read = (token: string) => {
      const { conditions, before, after } = classParts(token)
      const name = ownName(token)
      const colour = name === undefined ? undefined : colourOf(name, site.light)
      return { conditions, colour, important: !!after || before.endsWith("!"), when: conditions.filter(one => one !== "dark").sort().join(":") }
    }
    const light = tags.filter(({ n }) => n === tag.n).flatMap(({ tokens }) => tokens).map(read).filter(({ colour }) => colour)
    const seen = new Set<string>()
    for (const token of value.split(/\s+/).filter(Boolean)) {
      const { conditions, colour, important, when } = read(token)
      const same = light.filter(one => one.colour!.property === colour?.property)
      const beside = light.some(one => one.when === when)
      if (conditions[0] !== "dark" || conditions.indexOf("dark", 1) > 0) wrong("a class that begins with dark:", token)
      else if (!colour || !palette.has(colour.value) || colour.opacity && !/^(?:\d{1,2}|100)$/.test(colour.opacity)) wrong("a colour class with a colour of the Tailwind palette", token)
      // A text can take its colour from a tag above, and a hover that changes only the background needs a text too.
      // A tag with a light frame may change the frame there as well.
      else if (!same.some(one => one.when === when) && !(colour.property === "text" && (!when || beside)) && !(frame.test(colour.property) && beside && same.length))
        wrong("dark: with the property and the variants of a light colour class of this tag", token)
      else if (important && !same.some(one => one.important)) wrong("no ! that the light class does not have", token)
      else if (seen.has(`${colour.property} ${when}`)) wrong("one colour for each property and variant", token)
      else {
        seen.add(`${colour.property} ${when}`)
        added.set(tag.n, [...added.get(tag.n) ?? [], token])
      }
    }
  }
  return { faults, added }
}

/** Puts a text at places of the body, from the end so that the places stay right. */
export const insert = (body: string, texts: { at: number; text: string }[]) =>
  texts.sort((a, b) => b.at - a.at).reduce((next, { at, text }) => next.slice(0, at) + text + next.slice(at), body)

/** The body with the classes of the table behind the light ones. Nothing else of it changes. `faults`: all of them, for one repair. */
export function darkVersion(body: string, fields: FromCodeFields, table: Record<string, unknown>, site: SiteColours): { body: string; faults: RepairFault[] } {
  const tags = readTags(body)
  const { faults, added } = checkTable(tags, table, site)
  const dark = insert(body, tags.flatMap(({ n, tokens, nameEnd, classEnd }) => {
    const classes = added.get(n)?.join(" ")
    if (!classes) return []
    return classEnd === undefined ? [{ at: nameEnd, text: ` className="${classes}"` }] : [{ at: classEnd, text: (tokens.length ? " " : "") + classes }]
  }))
  return { body: dark, faults: [...faults, ...unreadable(readTags(dark), site),
    ...codeFaults({ body: dark, faults: lintRendererSourceText(dark).failures, refused: aiRendererResult(dark, fields).refused })] }
}

/** What AI must know of a body: its tags with their numbers, what cannot be read in dark as it is, and each tag with a colour. */
export function darkQuestion(body: string, site: SiteColours) {
  const tags = readTags(body)
  return {
    code: insert(body, tags.map(({ n, nameEnd }) => ({ at: nameEnd, text: ` n="${n}"` }))),
    background: written(paintOf(site.inner.get("--background") ?? "black")?.rgb ?? [0, 0, 0]),
    unreadable: unreadable(tags, site).map(({ line }) => line),
    coloured: [...new Set(tags.filter(({ tokens }) => tokens.some(token => colourOf(ownName(token) ?? "", site.light))).map(({ n }) => n))],
  }
}
