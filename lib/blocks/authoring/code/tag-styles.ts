import { parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import { scanCss, type CssDeclaration } from "@/lib/design-system/css-scan"
import { cn } from "@/lib/utils"
import { isPlainArbitraryClass } from "../plain-class"
import { endClass } from "./class-order"
import { siteNames } from "./dark-colours"
import { inputKind, isSendInput, pastedForm, sendLink, sendWords } from "./form-inputs"
import { classParts, ownName } from "./paint-containment"

// A colour or a text size in the `style` of a tag becomes a class there, so that a block can hold it and the Block editor can
// change it. The measure is what the browser shows: a `style` wins over every class for its property, also over `md:` and
// `dark:`, so these classes go. What cannot be kept stays in the `style` and is named as not copied.
// The screen reads this file too, so nothing here needs the compiler.

const number = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`, part = `(?:${number}%?|none)`, angle = `(?:${number}(?:deg)?|none)`
/** The colour functions as CSS allows them, with `_` for a space. Another one gives no class. */
const colourFunction = new RegExp(`^(?:rgba?\\((?:${number}(?:,${number}){2}|${number}%(?:,${number}%){2})(?:,${number}%?)?\\)|` +
  `hsla?\\(${number}(?:deg)?(?:,${number}%){2}(?:,${number}%?)?\\)|(?:(?:rgba?|oklab)\\(${part}_${part}_${part}|hsla?\\(${angle}_${part}_${part}|oklch\\(${part}_${part}_${angle})(?:/${part})?\\))$`)
function colour(value: string) {
  if (/^(?:white|black)$/i.test(value)) return value.toLowerCase()
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return `[${value}]`
  const text = value.toLowerCase().replace(/\s*([(),/])\s*/g, "$1").replace(/\s+/g, "_")
  return colourFunction.test(text) ? `[${text}]` : undefined
}
const measure = (unit: string) => (value: string) => new RegExp(`^${number}${unit}$`, "i").test(value) ? `[${value.toLowerCase()}]` : undefined

/** What becomes a class: the declarations that set it, the class, and how its value is written there. `near`: a longer or a shorter form of it.
 * With such a form on the tag nothing of it changes. `wrong`: a value that every browser ignores. */
type Kind = { sets: RegExp; near: RegExp; utility: string; like: string; value: (value: string) => string | undefined; wrong: RegExp }
const noColour = /^(?:$|[-+.\d]|#(?!(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$))/i
const kinds = {
  color: { sets: /^color$/, near: /^all$/, utility: "text", like: "text-[#000]", value: colour, wrong: noColour },
  background: { sets: /^background(?:-color)?$/, near: /^all$/, utility: "bg", like: "bg-[#000]", value: colour, wrong: noColour },
  border: { sets: /^border-color$/, near: /^(?:all|border(?:-(?:top|right|bottom|left|(?:inline|block)(?:-(?:start|end))?))?|border-.+-color)$/, utility: "border", like: "border-[#000]", value: colour, wrong: noColour },
  size: { sets: /^font-size$/, near: /^(?:all|font)$/, utility: "text", like: "text-[1px]", value: measure("(?:[a-z]+|%)"), wrong: /^(?:$|[-#]|[\d.]*[1-9][\d.]*$)/ },
  leading: { sets: /^line-height$/, near: /^(?:all|font)$/, utility: "leading", like: "leading-[1]", value: measure("(?:[a-z]+|%)?"), wrong: /^(?:$|[-#])/ },
} satisfies Record<string, Kind>
type KindName = keyof typeof kinds
const kindNames = Object.keys(kinds) as KindName[]

const picture = /^bg-(?:gradient-|linear-|radial|conic|\[(?:url|image|linear|radial|conic|repeating)|\(image:)/
/** The site's `cn` takes this one for a colour: it would keep only one of the two. */
const oldPicture = /^bg-gradient-/
/** Whether a class sets this property. tailwind-merge lets a text size also take a line height away. */
function sets(name: string, kind: KindName) {
  const property = /^\[([a-z-]+):/.exec(name)?.[1]
  if (property) return kinds[kind].sets.test(property)
  return cn(name, kinds[kind].like) === kinds[kind].like && name.startsWith("leading-") === (kind === "leading") && !picture.test(name)
}
/** Whether a class sets a longer or a shorter form of it, such as `border-l-red-500`. */
const isNear = (name: string, kind: KindName) => kinds[kind].near.test(/^\[([a-z-]+):/.exec(name)?.[1] ?? "") || (kind === "border" && /^border-(?:[xytrbles]|b[se])-/.test(name) && sets(name, kind))
/** The same as `sets`, and for a size or a line height both of them: a size class can set the two. */
const either = (name: string, kind: KindName) => sets(name, kind) || (/^(?:size|leading)$/.test(kind) && (sets(name, "size") || sets(name, "leading")))

/** A colour that Tailwind or this site draws. The screen cannot ask Tailwind. */
const knownColour = new RegExp(`-(?:white|black|transparent|current|inherit|[a-z]+-\\d{2,3}|[[(]|(?:${siteNames}|(?:on-)?surface|success|warning|sidebar|chart|mark)(?![a-z]))`)
const isUnknown = (name: string) => !knownColour.test(name) && (["color", "background", "border"] as const).some(kind => sets(name, kind))
/** The names of classes in the style elements among these tags. */
export const namesOfStyles = (tags: readonly D.Element[]) => new Set([...tags.filter(({ tagName }) => tagName === "style").flatMap(({ childNodes }) =>
  childNodes.map(child => "value" in child ? child.value : "")).join("\n").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(([, name]) => name))

/** The line height that Tailwind gives with a size: https://tailwindcss.com/docs/font-size */
const heights: Record<string, string> = { xs: "[1.333333]", sm: "[1.428571]", base: "[1.5]", lg: "[1.555556]", xl: "[1.4]", "2xl": "[1.333333]", "3xl": "[1.2]", "4xl": "[1.111111]",
  "5xl": "none", "6xl": "none", "7xl": "none", "8xl": "none", "9xl": "none" }
/** One size class. `size`: a name of the theme. `height`: the line height behind its slash. */
function readSize(name: string) {
  const { at, state, name: utility } = endClass(name), [is, size, height] = /^text-(?:(\w+)|\[[^\]]*\]|\([^)]*\))(?:\/(.+))?$/.exec(utility) ?? []
  return { at, state, before: name.slice(0, name.length - utility.length), size, height, known: !!is && (!size || !!height || !!heights[size]) }
}
/**
 * The line height that each size class leaves behind when it goes, by its place in the list, as Tailwind 4.3.5 draws it: `leading-6`
 * wins over `text-xl/8` at the same width, and from its width on also over each `md:text-xl`, but not over `md:text-xl/8`.
 * Undefined: not certain.
 */
function heightsLeft(names: readonly string[], sizes: number[], leadings: number[]): Map<number, string> | undefined {
  const ends = sizes.map(place => ({ place, ...readSize(names[place]!) })), lines = leadings.map(place => endClass(names[place]!)).sort((a, b) => a.at - b.at)
  if (ends.some(({ known }) => !known) || (lines.length && new Set([...ends, ...lines].map(({ state }) => state)).size > 1)) return
  return new Map(ends.flatMap(({ place, at, before, size, height }) => {
    const line = lines.findLast(line => line.at <= at)
    // Between its width and this one another size may have set a line height of its own. This size takes `line` back.
    const isBack = line && ends.some(other => other.height && other.at > line.at && other.at < at)
    const left = line?.at === at ? undefined : height ? `leading-${height}` : !size ? undefined : !line ? `leading-${heights[size]}` : isBack ? line.name : undefined
    return left ? [[place, before + left]] : []
  }))
}

const breaks = (text: string) => text.replace(/[^\r\n]/g, "")
const split = (text = "") => text.split(/\s+/).filter(Boolean)

/** The classes and the style of one tag after the step, or undefined when nothing changes. The style is undefined when nothing is left in it.
 * `list` is the text of the classes `names`. `bound`: classes that a script may give the tag. `around`: the classes of the tags around it.
 * `defined`: classes of the paste's own style elements. What such a class sets is not known, so it never goes. */
function asClasses(list: string, names: readonly string[], style: string, bound: readonly string[] = [], around: readonly string[] = [], defined: ReadonlySet<string> = new Set()): { list: string; style?: string } | undefined {
  const nodes = scanCss(style).nodes, put = split(list).map(name => [name])
  if (nodes.some(({ kind }) => /^(?:rule|at-)/.test(kind)) || put.length !== names.length) return
  const lines = nodes.filter(node => node.kind === "declaration"), gone = new Set<CssDeclaration>()
  // The grey that a paste gives the words of `prose` counts as its colour, where no other one wins over it.
  const isBody = names.includes("prose") && !names.some(name => { const is = classParts(name).name; return is === "prose-invert" || sets(is, "color") }) && !lines.some(({ property }) => /^(?:color|all)$/i.test(property))
  const propertyOf = (line: CssDeclaration) => isBody && line.property === "--tw-prose-body" ? "color" : line.property.toLowerCase()
  const own = names.map(name => { const is = ownName(name); return is && defined.has(is) && isUnknown(is) ? undefined : is })
  const isImportant = (name: string) => { const { before, after } = classParts(name); return before.endsWith("!") || !!after }
  // On a tag around this one, a class such as `[&_p]:text-red-500` wins over a plain class here.
  const inner = around.filter(name => ownName(name) === undefined && classParts(name).conditions.some(one => /^[*[]/.test(one))).map(name => classParts(name).name)
  const made: Partial<Record<KindName, { token: string; from: CssDeclaration }>> = {}
  for (const kind of kindNames) {
    const { sets: property, near, utility, value, wrong } = kinds[kind]
    const same = lines.filter(line => property.test(propertyOf(line))), valid = same.filter(line => !wrong.test(line.value))
    const from = valid.findLast(({ important }) => important) ?? valid.at(-1)
    // `background` also sets the picture, and `background-color` does not.
    if (!from || lines.some(line => near.test(propertyOf(line)) || (kind === "background" && propertyOf(line) !== propertyOf(from) && (property.test(propertyOf(line)) || propertyOf(from) === "background" && propertyOf(line).startsWith("background-")))) ||
      [...own, ...bound, ...inner].some(name => name && isNear(name, kind)) || own.some(name => name && defined.has(name) && either(name, kind))) continue
    // The browser takes this one. The others never come back.
    for (const line of same) if (line !== from) gone.add(line)
    const written = from.important ? undefined : value(from.value), token = `${utility}-${written}`
    if (written && isPlainArbitraryClass(token) && ![...bound, ...inner].some(name => either(name, kind)) &&
      !names.some((name, i) => own[i] && isImportant(name) && (kind === "leading" ? either : sets)(own[i], kind)) &&
      !(kind === "background" && [...own, ...bound].some(name => name && (propertyOf(from) === "background" ? picture : oldPicture).test(name)))) made[kind] = { token, from }
  }
  // These names are read, so a sign that would end the attribute, or begin another sign, is written as in HTML again.
  const signs = (name: string) => name.replace(/&(?=[#a-z\d])/gi, "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
  const placesOf = (kind: KindName) => own.flatMap((name, i) => name && sets(name, kind) ? [i] : [])
  const sizes = placesOf("size"), leadings = placesOf("leading")
  const left = made.leading ? new Map<number, string>() : heightsLeft(names, sizes, leadings)
  if (!left) delete made.size
  for (const { from } of Object.values(made)) gone.add(from)
  if (!gone.size) return

  const more: string[] = []
  for (const kind of ["color", "background", "border"] as const) if (made[kind]) {
    const places = placesOf(kind)
    for (const i of places) put[i] = i === places[0] ? [made[kind].token] : []
    if (!places.length) more.push(made[kind].token)
  }
  if (made.size) {
    for (const i of sizes) put[i] = left?.has(i) ? [signs(left.get(i)!)] : []
    // The site's `cn` drops a line height that stands before a size (dcastil/tailwind-merge 786).
    const at = names.findIndex((name, i) => sizes.includes(i) || classParts(name).name.startsWith("leading-"))
    if (at < 0) more.push(made.size.token)
    else put[at]!.unshift(made.size.token)
  }
  if (made.leading) {
    for (const i of leadings) put[i]!.pop()
    if (!made.size) for (const i of sizes) { const { height } = readSize(names[i]!); if (height) put[i] = [signs(names[i]!.slice(0, -height.length - 1))] }
    more.push(made.leading.token)
  }
  let i = 0
  let text = list.replace(/(\s*)(\S+)/g, (_, gap: string) => { const now = put[i++]!; return now.length ? gap + now.join(" ") : breaks(gap) })
  if (!/^\s/.test(list)) text = text.replace(/^[^\S\r\n]+/, "")
  if (more.length) text = text.replace(/\s*$/, end => (text.trim() && " ") + more.join(" ") + end)
  if (lines.every(line => gone.has(line))) return { list: text }
  let rest = style
  for (const { start, end } of [...gone].sort((a, b) => b.start - a.start))
    rest = rest.slice(0, start) + breaks(style.slice(start, end)) + rest.slice(end).replace(/^[^\S\r\n]+/, "")
  return { list: text, style: rest.replace(/[^\S\r\n]+$/, "") }
}

const isTag = (node: D.Node | null | undefined): node is D.Element => !!node && "tagName" in node
const tagsIn = (node: D.Node): D.Element[] => ("content" in node ? node.content.childNodes : "childNodes" in node ? node.childNodes : []).flatMap(child => isTag(child) ? [child, ...tagsIn(child)] : [])
const attribute = ({ attrs }: D.Element, name: string) => attrs.find(attr => attr.name === name)?.value

const isLight = /^bg-(?:white|[a-z]+-(?:50|100|200))$/, isDark = /^bg-(?:black|[a-z]+-(?:800|900|950))$/
/**
 * The classes that an input needs here and the paste leaves out. `around`: the classes of each tag around it, the nearest first.
 * - Its line, its ground and its space: a paste that gives an input only the colour of its line was drawn with the forms plugin of
 *   Tailwind, and without that plugin nobody would see the input. https://github.com/tailwindlabs/tailwindcss-forms/blob/main/src/index.js
 * - The colour of its words, where the paste gives their background only: a dark page would write in white on the white of the paste.
 * - The look of the pressed input in dark mode: the Block editor can then give it a colour for dark mode, which would hide the one without `dark:`.
 */
function inputClasses(names: readonly string[], around: readonly (readonly string[])[]): string[] {
  const more: string[] = [], isWidth = /^border(?:-[xytrblse]|-b[se])?(?:-(?:\d+|\[[\d.]+[a-z]*\]))?$/
  const isLine = (name: string) => name.startsWith("border-") && !isWidth.test(name) && !/^border-(?:solid|dashed|dotted|double|hidden|none|collapse|separate|spacing-.+)$/.test(name)
  // Its look comes from the CSS of the paste (`keepCss`).
  if (names.some(name => name.startsWith("tag-"))) return more
  if (names.some(isLine) && !names.some(name => isWidth.test(name) || name.startsWith("appearance-"))) {
    const has = (form: RegExp) => names.some(name => form.test(name))
    more.push("border", ...(has(/^bg-/) ? [] : ["bg-white"]), ...(has(/^p[xselr]?-/) ? [] : ["px-3"]), ...(has(/^p[ytb]?-/) ? [] : ["py-2"]))
  }
  const chain = [[...names, ...more], ...around], holder = chain.findIndex(one => one.some(name => sets(name, "background") && name !== "bg-transparent")), ground = chain[holder] ?? []
  if (holder >= 0 && !chain.slice(0, holder + 1).some(one => one.some(name => sets(name, "color"))) && !ground.some(name => /(?:^|:)dark:(?:.+:)?bg-/.test(name)))
    more.push(...(ground.some(name => isLight.test(name)) ? ["text-black"] : ground.some(name => isDark.test(name)) ? ["text-white"] : []))
  const night = names.filter(name => name.startsWith("dark:")).map(name => name.slice("dark:".length))
  return [...more, ...names.filter(name => /^focus(?:-visible)?:(?:border|bg|text)-/.test(name) &&
    !night.some(one => one.replace(/^focus(?:-visible)?:/, "").startsWith(/:(\w+-)/.exec(name)![1]!))).map(name => `dark:${name}`)]
}

/** The paste with the colours and text sizes of each `style` as classes. Every line break stays between the same two tags. */
export const stylesAsClasses = (paste: string) => withClasses(paste).code

/** The same, with the classes that an input needs here (`inputClasses`), and with a button for each `<input>` or link that sends the form.
 * `at`: where a tag of the paste starts in `code`. */
export function withClasses(paste: string): { code: string; at: (start: number) => number } {
  if (!/\sstyle\s*=|<(?:input|textarea|select)\b/i.test(paste)) return { code: paste, at: start => start }
  const errors: number[] = [], edits = new Map<number, { end: number; by: string }>()
  const page = parseFragment(paste, { sourceCodeLocationInfo: true, onParseError: ({ startOffset }) => void errors.push(startOffset) })
  const tags = tagsIn(page), defined = namesOfStyles(tags)
  for (const tag of tags) {
    const at = tag.sourceCodeLocation, attrs = at?.attrs, open = at?.startTag ?? at
    // A shape in a drawing has no classes in a block. A heading around the button of a question may have none either (`pairOf` in take-out.ts).
    if (!attrs?.style || (tag.namespaceURI.endsWith("/svg") && tag.tagName !== "svg") || (/^h[1-6]$/.test(tag.tagName) && tag.childNodes.some(({ nodeName }) => nodeName === "button")) ||
      errors.some(error => error >= open!.startOffset && error < open!.endOffset)) continue
    const written = (name: "class" | "style") => {
      const [, start = `${name}=`, quote = "", text = ""] = /^([^=]*=\s*)(["']?)([^]*)\2$/.exec(attrs[name] ? paste.slice(attrs[name].startOffset, attrs[name].endOffset) : "") ?? []
      return { start, quote: quote || '"', text }
    }
    const list = written("class"), style = written("style"), isCoded = style.text.includes("&")
    if (isCoded && attribute(tag, "style")!.split("\n").length !== style.text.split(/\r\n?|\n/).length) continue
    const around: string[] = []
    for (let host = tag.parentNode; isTag(host); host = host.parentNode) around.push(...split(attribute(host, "class")))
    const bound = [...(attribute(tag, ":class") ?? attribute(tag, "x-bind:class") ?? "").matchAll(/(["'`])(.*?)\1/gs)].flatMap(([, , text]) => split(text))
    const now = asClasses(list.text, split(attribute(tag, "class")), isCoded ? attribute(tag, "style")! : style.text, bound, around, defined)
    if (!now) continue
    const { startOffset, endOffset } = attrs.style
    const rest = isCoded ? now.style?.replaceAll("&", "&amp;").replaceAll(style.quote, style.quote === '"' ? "&quot;" : "&#39;") : now.style
    const by = [!attrs.class && now.list && `class="${now.list}"`, rest !== undefined && `${style.start}${style.quote}${rest}${style.quote}`].filter(Boolean).join(" ") +
      (rest === undefined ? breaks(paste.slice(startOffset, endOffset)) : "")
    // The space before it goes too, but not before a slash: that would join the value before it.
    const gap = by || paste[endOffset] === "/" ? 0 : /[^\S\r\n]*$/.exec(paste.slice(open!.startOffset, startOffset))![0].length
    edits.set(startOffset - gap, { end: endOffset, by })
    if (attrs.class && now.list !== list.text) edits.set(attrs.class.startOffset, { end: attrs.class.endOffset, by: `${list.start}${list.quote}${now.list}${list.quote}` })
  }
  for (const tag of tags) {
    const at = tag.sourceCodeLocation?.attrs?.class, around: string[][] = []
    // The browser draws the button of a choice and a tick box itself.
    if (!at || !inputKind(tag) || /^\s*(?:radio|checkbox)\s*$/i.test(attribute(tag, "type") ?? "")) continue
    for (let host = tag.parentNode; isTag(host); host = host.parentNode) around.push(split(attribute(host, "class")))
    const ground = inputClasses(split(attribute(tag, "class")), around).join(" ")
    if (ground && /["']$/.test(paste.slice(at.startOffset, at.endOffset)))
      edits.set(at.startOffset, { end: at.endOffset, by: (edits.get(at.startOffset)?.by ?? paste.slice(at.startOffset, at.endOffset)).replace(/\s*(["'])$/, ` ${ground}$1`) })
  }
  // `<input type="submit" value="Send">` is `<button type="submit">Send</button>`. It is written here, before any place in the text counts.
  const form = pastedForm(page)
  for (const tag of form ? tagsIn(form.tag).filter(isSendInput) : []) {
    const { startOffset, endOffset, attrs = {} } = tag.sourceCodeLocation!, last = Math.max(...Object.values(attrs).map(at => at.endOffset))
    edits.set(startOffset + 1, { end: startOffset + 1 + tag.tagName.length, by: "button" })
    for (const [name, at] of Object.entries(attrs)) if (/^(?:type|value|src|alt|width|height|name)$/.test(name))
      edits.set(at.startOffset, { end: at.endOffset, by: (name === "type" ? 'type="submit"' : "") + breaks(paste.slice(at.startOffset, at.endOffset)) })
    edits.set(last, { end: endOffset, by: `${breaks(paste.slice(last, endOffset))}>${sendWords(tag).replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</button>` })
  }
  const { startOffset = 0, attrs, endTag } = (form && sendLink(form))?.sourceCodeLocation ?? {}
  if (endTag) {
    edits.set(startOffset + 1, { end: startOffset + 2, by: 'button type="submit"' })
    for (const [name, at] of Object.entries(attrs ?? {})) if (/^(?:href|target|rel|download|type)$/.test(name)) edits.set(at.startOffset, { end: at.endOffset, by: breaks(paste.slice(at.startOffset, at.endOffset)) })
    edits.set(endTag.startOffset, { end: endTag.endOffset, by: "</button>" })
  }
  let code = paste
  for (const [start, { end, by }] of [...edits].sort(([a], [b]) => b - a)) code = code.slice(0, start) + by + code.slice(end)
  return { code, at: start => [...edits].reduce((now, [from, { end, by }]) => from < start ? now + by.length - (end - from) : now, start) }
}

const comment = String.raw`\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*(?=\n|$)`, quoted = `"[^"\\n]*"|'[^'\\n]*'|\`[^\`]*\``
const plain = String.raw`${comment}|${quoted}|[^{}"'\`/]|\/(?![/*])|"(?![^"\n]*")|'(?![^'\n]*')`
const braces = String.raw`\{(?:${plain}|\{(?:${plain}|\{(?:${plain})*\})*\})*\}`
const reactTag = new RegExp(String.raw`<[A-Za-z][\w.]*(?:(?:\s|${comment})+(?:[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|${braces}))?|${braces}))+`, "g")
const commentOrText = new RegExp(`${comment}|${quoted}`, "g")
// Round a value, what changes nothing in it, as `transparent` in react-source.ts: parentheses, `!`, `as` and `satisfies`.
const before = String.raw`[\s(]*`, close = String.raw`[\s!]|\)(?!\s*[.[(])`
const after = String.raw`(?:${close})*(?:(?:as|satisfies)\s(?:[\w$<>,[\]]|(?<=[\w$])\.|&(?!&)|\|(?!\|)|"[^"\n]*"|'[^'\n]*'|\{[^{}]*\}|${close})*)?`
const reactClass = new RegExp(String.raw`(\sclassName\s*=\s*(?:\{${before})?(["'\`]))((?:(?!\2)[^{}\\])*)\2`)
const reactStyle = new RegExp(String.raw`\sstyle\s*=\s*\{${before}\{((?:${plain})*)\}${after}\}`)
const reactText = new RegExp(String.raw`^${before}(["'\`])((?:(?!\1)[^\\$])*)\1${after}$`), reactNumber = new RegExp(String.raw`^${before}(-?[\d.]+)${after}$`)
const reactLine = /(?:"[^"]*"|'[^']*'|`[^`]*`|\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\]|[^,])+/g
/** The same for a React paste as it is written, without the compiler and only to see which classes a `style` beats: a `className` that is one
 * plain text, and the texts and numbers of `style={{...}}`. A value that is not written there leaves its own property as it is, and a
 * part without a name, such as `...base`, the whole tag. */
export function reactStylesAsClasses(paste: string): string {
  return paste.replace(reactTag, tag => {
    const bare = tag.replace(commentOrText, part => part.startsWith("/") ? " " : part)
    const [, , , list] = reactClass.exec(bare) ?? [], [, lines] = reactStyle.exec(bare) ?? []
    if (list === undefined || !lines) return tag
    const style = (lines.match(reactLine) ?? []).filter(line => line.trim()).map(line => {
      const [, , name, given = ""] = /^\s*(["']?)([\w-]+)\1\s*(?::([^]*))?$/.exec(line) ?? [], [, , text] = reactText.exec(given) ?? []
      const number = reactNumber.exec(given)?.[1]
      return name && `${name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}: ${text ?? (!number ? "var(--unread)" : name === "lineHeight" || Number(number) === 0 ? number : `${number}px`)}`
    })
    const now = style.every(Boolean) ? asClasses(list, split(list), style.join("; ")) : undefined
    return now ? bare.replace(reactClass, (_, start: string, quote: string) => start + now.list + quote) : tag
  })
}
