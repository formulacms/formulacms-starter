import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import { isPlainArbitraryClass } from "../plain-class"
import { filesIn, readCss, splitCss, withoutFiles, type CssDeclaration, type CssNode, type CssRoot, type CssRule } from "./css-tools"
import type { Part } from "./keep-css"
import { iconFont } from "./content-list"
import { classParts } from "./paint-containment"

// A photo behind a part of a paste, drawn by CSS, becomes an ordinary <img> at the same place, so that the block has a picture field for it.
// Only a photo that fills its part, and that every visitor sees: the site owner can then put any other picture there. Every other one stays
// as it is, and is named as not copied.

type Tag = D.Element
const hasFile = (value: string) => filesIn(value).length > 0
/** A JPEG has no transparent ground, so a small one is a photo, such as a face, and no icon. */
const isJpeg = (value: string) => filesIn(value).some(({ address }) => /\.jpe?g(?:[?#]|$)/i.test(address))

/** The site owner puts another picture there, so the own size of the pasted file (`auto`) says nothing: the picture fills the part. */
const fits: Record<string, string> = { cover: "cover", contain: "contain", "100% 100%": "fill", auto: "cover", "auto auto": "cover" }
const isOwnSize = (size: string) => /^auto/.test(size)
const isInMiddle = (place: string) => /^(?:center|50%|top|bottom)(?: (?:center|top|bottom|[\d.]+%))?$/.test(place) || /^(?:top|bottom) (?:center|50%)$/.test(place)
const isGradient = (layer: string) => /^(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(layer) && splitCss(layer, " ").length === 1
const pick = (list: string[], i: number) => list[i % list.length]!
type Look = { fit?: string; place?: string; repeat?: string }
/** What is written beside an address in the short form. Undefined: something that a picture cannot follow. */
function besideFile(layer: string): Look & { colour: string } | undefined {
  const words = splitCss(withoutFiles(layer, " "), " ").flatMap(word => word.includes("(") ? [word] : word.split(/(\/)/).filter(Boolean))
  const place: string[] = [], size: string[] = [], repeat: string[] = [], colour: string[] = []
  let isSize = false
  for (const word of words) {
    if (word === "/") isSize = true
    else if (/^(?:fixed|local|text|(?:border|padding|content)-box)$/i.test(word)) return
    else if (/^(?:no-repeat|repeat(?:-[xy])?|space|round)$/i.test(word)) repeat.push(word)
    else if (/^(?:center|top|left|right|bottom|cover|contain|auto|[+-]?[\d.]+(?:%|[a-z]+)?|calc\(.*)$/i.test(word)) (isSize ? size : place).push(word)
    else if (!/^scroll$/i.test(word)) colour.push(word)
  }
  if (place.length === 3) return
  return { fit: size.join(" ").toLowerCase() || "auto", place: place.join(" ") || "0% 0%", repeat: repeat.join(" ").toLowerCase() || "repeat", colour: colour.join(" ") }
}
/** The layers of a background without those that go into the picture. */
function photoIn(value: string) {
  const layers = splitCss(value, ","), at = layers.findIndex(hasFile), look = at < 0 ? undefined : besideFile(layers[at]!)
  if (!look || layers.filter(hasFile).length > 1 || !layers.slice(0, at).every(isGradient) || /image-set\(/i.test(value)) return
  return { at, look, above: layers.slice(0, at), rest: layers.slice(at + 1).join(", ") || look.colour || "none", isLast: at === layers.length - 1 }
}

export type PasteRules = ReadonlyMap<unknown, { ones: CssDeclaration[]; those: { text: string; parts: Part[]; own: string }[]; isAlways: boolean }>
type Said = { name: string; says: string; from: unknown; isSure: boolean }
type Page = {
  paste: string; sheet: CssRoot; styles: Tag[]; rules: PasteRules
  /** The tags that a block can have, and all tags of the paste. `bodyTag` stands for the page, also when the paste has no <body>. */
  body: Tag[]; every: Tag[]; bodyTag: Tag; page: D.ParentNode
  script: string
  reaches: (tag: Tag, parts: Part[], isSure?: boolean) => boolean
  said: (tag: Tag) => Said[]
}

const isTag = (node: D.Node | null | undefined): node is Tag => !!node && "tagName" in node
const quoted = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`
type Edit = { start: number; end: number; by: string }
const edited = (paste: string, edits: Edit[]) => edits.map((edit, i) => ({ ...edit, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i)
  .reduce((text, { start, end, by }) => text.slice(0, start) + by + text.slice(end), paste)
const hasContent = (tag: Tag): boolean => tag.childNodes.some(node => isTag(node) ? /^(?:img|svg)$/.test(node.tagName) || hasContent(node) : "value" in node && /\S/.test(node.value))
/** A title is one text, and has no place for an icon. */
const isInTitle = (tag: Tag): boolean => /^h[1-6]$/.test(tag.tagName) || (isTag(tag.parentNode) && isInTitle(tag.parentNode))
const styleOf = (tag: Tag) => tag.attrs.find(({ name }) => name === "style")?.value ?? ""
const isPseudo = (text: string) => /::|:(?:before|after)\b/.test(text)
const inLayer = (node: CssNode): boolean => !!node.parent && node.parent.type !== "root" && ((node.parent.type === "atrule" && /^layer$/i.test((node.parent as { name?: string }).name ?? "")) || inLayer(node.parent as CssNode))
const canHold = /^(?:body|div|section|article|aside|header|footer|main|nav|figure|li|address|a)$/
const ownPlace = /^:(?:first|nth|only)-(?:child|of-type)/
/** Close to what a browser counts: ids, then classes, then tags. */
function weightOf(parts: Part[]) {
  let weight = 0, inWhere = false
  for (const { kind, text, deep } of parts.flatMap(({ tokens }) => tokens)) {
    if (!deep) inWhere = inWhere && /^[()]$/.test(text)
    if (text === ":where") inWhere = true
    if (!inWhere) weight += kind === "id" ? 1e4 : /^::/.test(text) || (kind === "tag" && text !== "*") ? 1 : /^(?:class|attr)$/.test(kind) || (kind === "pseudo" && !/^:(?:not|is|has)$/.test(text)) ? 100 : 0
  }
  return weight
}

type About = { one: CssDeclaration; own: string[]; isAlways: boolean; weight: number }
const endOf = /::?(?:before|after)$/
/** What the CSS of a paste says of one of its tags. */
export function lookIn({ rules, body, every, bodyTag, page, reaches }: Page) {
  const inside = (tag: Tag) => (tag === bodyTag && !tag.sourceCodeLocation ? page : tag).childNodes
  const children = (tag: Tag) => inside(tag).filter(isTag), all = (tag: Tag): Tag[] => children(tag).flatMap(child => [child, ...all(child)])
  const parts = [...every.filter(({ tagName }) => !/^(?:html|body|head)$/.test(tagName)), bodyTag]
  const inStyle = new Map(parts.flatMap(tag => { try { const css = readCss(styleOf(tag)); return hasFile(styleOf(tag)) ? [[tag, css] as const] : [] } catch { return [] } }))
  /** What the paste says of the background of a tag, or of another property, in the order of the style sheet. `end` is `before` or `after` for what stands there. */
  const about = (tag: Tag, asked = /^background(?!-color)/i, end = ""): About[] => [...[...rules.values()].flatMap(({ ones, those, isAlways }) => {
    const its = ones.some(({ prop }) => asked.test(prop)) ? those.flatMap(one => end ? endOf.exec(one.text)?.[0].endsWith(end) ? [{ ...one, parts: withoutEnd(one.parts) }] : [] : isPseudo(one.text) ? [] : [one]).filter(({ parts }) => reaches(tag, parts)) : []
    if (!its.length) return []
    const sure = its.filter(({ parts }) => reaches(tag, parts, true))
    return ones.filter(({ prop }) => asked.test(prop)).map(one => ({ one, own: its.map(({ own }) => own), isAlways: isAlways && sure.length === its.length, weight: Math.max(...its.map(({ parts }) => weightOf(parts))) + (one.important ? 1e9 : 0) }))
  }), ...(end ? [] : inStyle.get(tag)?.nodes ?? readStyle(tag)).flatMap(one => one.type === "decl" && asked.test(one.prop) ? [{ one, own: [], isAlways: true, weight: one.important ? 2e9 : 1e8 }] : [])]

  /** Whether a first child more in a tag, or a last one, changes what a rule reaches in it. */
  const countsChildren = (tag: Tag, more = "div", isLast = false) => {
    const those = children(tag), next = isLast ? undefined : those[0], couldBe = ({ tokens }: Part) => tokens.every(({ kind, name, deep }) => deep || (kind === "tag" ? name === "*" || name.toLowerCase() === more : !/^(?:class|id|attr)$/.test(kind)))
    const alone = (one: Tag, { tokens }: Part) => reaches(one, [{ join: "", tokens }]), counts = isLast ? /^:(?:last|nth-last|only)-(?:child|of-type)/ : ownPlace
    return [...rules.values()].some(({ those: selectors }) => selectors.some(({ text, parts }) => (/:has\(/.test(text) && body.some(one => reaches(one, parts))) || parts.some((part, i) => {
      const places = part.tokens.filter(({ text }) => counts.test(text)), isNext = /[+~]/.test(part.join) && couldBe(parts[i - 1]!)
      if (!inside(tag).length && part.tokens.some(({ text }) => text === ":empty") && alone(tag, part)) return true
      return those.some(one => alone(one, part) && (places.some(({ text }) => !text.endsWith("of-type") || one.tagName === more) || (isNext && !isLast && (one === next || part.join.includes("~")))))
    })))
  }
  return { inside, children, all, parts, inStyle, about, countsChildren }
}
const withoutEnd = (parts: Part[]) => parts.map((part, i) => i < parts.length - 1 ? part : { ...part, tokens: part.tokens.filter(({ text, deep }) => deep || !endOf.test(text)) })
export const winner = (list: About[]) => list.reduce<About | undefined>((best, one) => !best || one.weight >= best.weight ? one : best, undefined)

const isPadding = /^padding(?:-(?:top|right|bottom|left))?$/i
/** The space inside a tag at one side, as it is written for every width. */
function paddingAt(list: About[], side: "top" | "right" | "bottom" | "left") {
  const one = winner(list.filter(({ isAlways, one }) => isAlways && /^padding$/i.test(one.prop) || isAlways && one.prop.toLowerCase() === `padding-${side}`))?.one
  const sides = splitCss(one?.value.trim().toLowerCase() || "0", " "), i = one?.prop.includes("-") ? 0 : ["top", "right", "bottom", "left"].indexOf(side)
  return sides[i] ?? sides[i - 2] ?? sides[0]!
}
/** Whether a picture without a size stands in space of its own: larger than that at the other end, as a site keeps it for an icon. */
const hasSpace = (list: About[], side: "top" | "right" | "bottom" | "left", other: typeof side) => isIconSize(paddingAt(list, side)) && inPixels(paddingAt(list, side)) > (inPixels(paddingAt(list, other)) || 0)

/** The paste with an <img> for each photo behind a part of it. Undefined when it has none that a picture field can take over. */
export function withPhotoFields(read: Page): string | undefined {
  const { paste, sheet, styles, rules, body, bodyTag, script, reaches, said } = read
  // A script that sets a background would find none.
  if (/background/i.test(script)) return
  const { children, all, parts, inStyle, about, countsChildren } = lookIn(read)
  const isPlaced = (tag: Tag) => said(tag).some(({ name, says, from, isSure }) => name === "position" && isSure && !from && /^(?:relative|absolute)$/.test(says))
  /** A part in the tag whose place is counted from a tag further out. */
  const isLoose = (tag: Tag): boolean => children(tag).some(one => said(one).some(({ name, says }) => name === "position" && says === "absolute") || (!isPlaced(one) && isLoose(one)))

  /** A link with a title, a picture or a list is a card, and stays one with a photo more. Any other link would become one, or not be copied. */
  const isInOwnLink = (tag: Tag): boolean => {
    if (tag.tagName === "button") return true
    if (tag.tagName === "a") return !all(tag).some(({ tagName }) => /^(?:h[1-6]|img|ul|ol)$/.test(tagName)) || !said(tag).some(({ name, says, from, isSure }) => name === "display" && isSure && !from && !/^inline$|none/.test(says))
    return isTag(tag.parentNode) && isInOwnLink(tag.parentNode)
  }

  type Photo = { tag: Tag; image: About; fit: string; css: (n: number) => string; more: { one: CssDeclaration; own: string[]; says: string }[] }
  function photoOf(tag: Tag): Photo | undefined {
    const list = about(tag), images = list.filter(({ one }) => /^background(?:-image)?$/i.test(one.prop)), image = winner(images)
    const found = image && photoIn(image.one.value)
    if (!found || !image.isAlways || !canHold.test(tag.tagName) || isInOwnLink(tag) || !(tag === bodyTag || (body.includes(tag) && tag.sourceCodeLocation?.startTag)) || list.some(({ one }) => inLayer(one))) return
    // Another picture, or none, at some widths, in dark or under the mouse. A second one in the same rule is for old browsers.
    if (images.some(other => other !== image && (!other.isAlways || (hasFile(other.one.value) && other.one.parent !== image.one.parent)))) return
    const looks: Record<keyof Look, { about: About; says: string }[]> = { fit: [], place: [], repeat: [] }, blends: About[] = []
    for (const about of list) {
      const { prop, value } = about.one, name = prop.toLowerCase()
      if (name === "background-image") continue
      if (name === "background-blend-mode") { blends.push(about); continue }
      if (name === "background") {
        const look = about === image ? found.look : besideFile(value.includes("gradient(") || hasFile(value) ? "" : value)
        if (!look) return
        for (const key of ["fit", "place", "repeat"] as const) looks[key].push({ about, says: look[key]! })
        continue
      }
      const key = ({ "background-size": "fit", "background-position": "place", "background-repeat": "repeat" } as const)[name]
      if (!key) { if (/^(?:initial|unset|scroll|normal|padding-box|border-box)$/i.test(value)) continue; return }
      const says = splitCss(value.toLowerCase(), ",")
      if (key === "fit" && found.above.some((_, i) => !/^(?:auto|cover|contain|100% 100%)$/.test(pick(says, i)))) return
      looks[key].push({ about, says: pick(says, found.at) })
    }
    const last = (key: keyof Look) => { const best = winner(looks[key].filter(({ about }) => about.isAlways).map(({ about }) => about)); return looks[key].findLast(({ about }) => about === best) }
    /** The one that counts everywhere, and those for a width or for dark. */
    const those = (key: keyof Look) => [...[last(key)].flatMap(one => one ?? []), ...looks[key].filter(({ about }) => !about.isAlways)]
    const sizes = last("fit") ? those("fit") : [{ about: image, says: "auto" }, ...those("fit")], places = those("place"), repeat = those("repeat"), isOnce = !!last("repeat") && repeat.every(({ says }) => says === "no-repeat")
    // A picture of its own size at one side is a drawing beside the words. An empty part shows nothing but its picture.
    if (sizes.some(({ says }) => isOwnSize(says)) && !(isOnce && hasContent(tag) && places.length > 0 && places.every(({ says }) => isInMiddle(says)))) return
    // In the middle, but in a space of its own over or under the words: an icon.
    if (sizes.some(({ says }) => isOwnSize(says)) && places.some(({ says }) => { const [, y = .5] = sharesOf(says); return y !== .5 && hasSpace(about(tag, isPadding), y < .5 ? "top" : "bottom", y < .5 ? "bottom" : "top") })) return
    // One colour below the photo blends with it as before. A gradient would blend with both.
    const blend = pick(splitCss(winner(blends)?.one.value.toLowerCase() ?? "normal", ","), found.at), isBlended = blend !== "normal"
    if (isBlended && (blends.some(({ isAlways }) => !isAlways) || !/^[a-z-]+$/.test(blend) || found.above.length > 0 || found.rest.includes("gradient("))) return
    if (!sizes.every(({ says }) => fits[says]) || (sizes.some(({ says }) => says === "contain") && !isOnce) ||
      !places.every(({ says }) => /^(?:(?:center|top|left|right|bottom|[+-]?[\d.]+(?:%|[a-z]+)?|calc\(.*\))\s*){1,4}$/.test(says) && splitCss(says, " ").length !== 3)) return
    const stands = isPlaced(tag)
    if ((!stands && isLoose(tag)) || said(tag).some(({ name, says }) => name === "position" && says === "static") || countsChildren(tag)) return
    const more = [...sizes.map(({ about, says }) => ({ about, says: `object-fit: ${fits[says]}` })), ...places.map(({ about, says }) => ({ about, says: `object-position: ${says}` }))]
    const own = more.filter(({ about }) => !about.own.length).map(({ says }) => `${says} !important; `).join(""), hosts = [...new Set(more.filter(({ about }) => about.own.length).map(({ about }) => about.one.parent))]
    /** The end of the class of the picture: `withFrames` reads it again. */
    const fit = sizes.every(({ says }) => fits[says] === "cover") ? "cover" : "file"
    return { tag, image, fit, more: hosts.map(host => { const its = more.filter(({ about }) => about.one.parent === host); return { ...its[0]!.about, says: its.map(({ says }) => `${says} !important`).join("; ") } }), css: n => [
      `/* A photo behind this part, as a picture of the block. */`,
      `${tag === bodyTag ? "body" : `:where(.photo-${n}-place)`} { ${stands ? "" : "position: relative; "}isolation: isolate; }`,
      `.photo-${n} { all: initial !important; display: block !important; position: absolute !important; inset: 0 !important; z-index: -1 !important; overflow: hidden !important; border-radius: inherit !important;${isBlended ? ` mix-blend-mode: ${blend} !important;` : ""} }`,
      ...(found.above.length ? [`.photo-${n}::after { all: initial !important; content: "" !important; position: absolute !important; inset: 0 !important; pointer-events: none !important; background: ${found.above.join(", ")} !important; }`] : []),
      `:where(.photo-${n}) :where(.photo-${n}-${fit}) { all: initial !important; display: block !important; width: 100% !important; height: 100% !important; object-position: 0% 0% !important; ${own}}`,
    ].join("\n") }
  }

  const photos = new Map(parts.flatMap(tag => { const photo = photoOf(tag); return photo ? [[tag, photo] as const] : [] }))
  // A rule keeps its photo when one of the parts that it reaches cannot take it.
  const reached = (one: CssDeclaration) => { const rule = rules.get(one.parent); return rule ? parts.filter(tag => rule.those.some(({ parts }) => reaches(tag, parts))) : [] }
  for (let before = -1; before !== photos.size;) {
    before = photos.size
    for (const [tag, { image }] of photos) if (rules.get(image.one.parent)?.those.some(({ text }) => isPseudo(text)) || reached(image.one).some(other => photos.get(other)?.image.one !== image.one)) photos.delete(tag)
  }
  if (!photos.size) return

  const edits: Edit[] = [], numbers = new Map<string, number>(), base: string[] = []
  const from = [...rules.values()].flatMap(({ ones }) => ones)
  // Size, place and repeat of a photo that is gone say nothing any more.
  const isBare = (tag: Tag) => { const photo = photos.get(tag); return !!photo && photoIn(photo.image.one.value)!.isLast }, isIdle = (one: CssNode) => one.type === "decl" && /^background-(?:size|position|repeat|attachment|blend-mode)$/i.test(one.prop)
  const idle = from.filter(one => isIdle(one) && reached(one).length > 0 && reached(one).every(isBare))
  let free = 1
  while (paste.includes(`photo-${free}`)) free++
  const gone = new Set<CssDeclaration>()
  for (const [tag, { image, fit, css, more }] of photos) {
    // Parts of one list have the same classes.
    const key = [css(0), ...more.map(({ one, own, says }) => `${says} ${own} ${from.indexOf(one)}`)].join("\n")
    const isNew = !numbers.has(key), n = numbers.get(key) ?? free + numbers.size
    numbers.set(key, n)
    if (isNew) {
      base.push(css(n))
      for (const { one, own, says } of more) {
        const host = one.parent!, isRule = host.type === "rule"
        const { nodes } = readCss(`\n${(isRule ? own : ["&"]).map(one => `${one} .photo-${n}-${fit}`).join(", ")} { ${says} }`)
        if (isRule) host.after(nodes)
        else (host as CssRoot).append(nodes)
      }
    }
    const holder = `<div class="photo-${n}"><img class="photo-${n}-${fit}" alt=""></div>`, at = tag.sourceCodeLocation
    if (tag === bodyTag) edits.push({ start: at?.startTag?.endOffset ?? 0, end: at?.startTag?.endOffset ?? 0, by: holder })
    else {
      const open = at!.startTag!, attr = at!.attrs?.class, list = [tag.attrs.find(({ name }) => name === "class")?.value.trim(), `photo-${n}-place`].filter(Boolean).join(" "), start = open.startOffset + 1 + tag.tagName.length
      edits.push(attr ? { start: attr.startOffset, end: attr.endOffset, by: `class=${quoted(list)}` } : { start, end: start, by: ` class=${quoted(list)}` }, { start: open.endOffset, end: open.endOffset, by: holder })
    }
    const style = inStyle.get(tag), attr = at?.attrs?.style
    if (!attr || !style?.nodes.includes(image.one)) { gone.add(image.one); continue }
    if (isBare(tag)) style.nodes.filter(isIdle).forEach(one => one.remove())
    take(image.one)
    edits.push({ start: attr.startOffset, end: attr.endOffset, by: style.nodes.length ? `style=${quoted(style.toString().trim())}` : "" })
  }
  function take(one: CssDeclaration) {
    const { rest } = photoIn(one.value)!
    for (const other of [...one.parent!.nodes ?? []]) if (other !== one && other.type === "decl" && /^background(?:-image)?$/i.test(other.prop) && hasFile(other.value)) other.remove()
    if (rest === "none" && one.prop.toLowerCase() === "background-image") one.remove()
    else one.value = rest
  }
  for (const one of gone) take(one)
  for (const one of idle) one.remove()

  return edited(paste, [...edits, ...sheetEdits(styles, `${base.join("\n")}\n${sheet.toString()}`)])
}

/** The sign of an icon that the CSS of a paste draws: a picture file in an empty tag, before or after words, or at their side. An <svg> of the paste never has it. */
export const cssIcon = /^css-icon(?:-|$)/
const length = /^(\d*\.?\d+)(px|r?em)$/, inPixels = (size: string) => { const [, n, unit] = length.exec(size) ?? []; return n ? Number(n) * (unit === "px" ? 1 : 16) : NaN }
const isIconSize = (size: string) => inPixels(size) > 0 && inPixels(size) <= 64
const share = (word = "center") => ({ left: 0, top: 0, center: .5, right: 1, bottom: 1 } as Record<string, number>)[word] ?? (/^[\d.]+%$/.test(word) ? parseFloat(word) / 100 : /^0(?:px)?$/.test(word) ? 0 : undefined)
/** The share of the free space at the left and at the top of a picture. */
function sharesOf(place: string) {
  const words = place.split(/\s+/), [x, y] = /^(?:top|bottom)$/.test(words[0]!) || /^(?:left|right)$/.test(words[1] ?? "") ? [words[1], words[0]] : words
  return words.length < 3 ? [share(x), share(y)] : []
}

/** The paste with an <i> for each small picture that its CSS draws once, so that the block has an icon field for it. The mask of a colour gives an icon of this colour. */
export function withIconFields(read: Page, isInWords: (tag: Tag) => boolean): string | undefined {
  const { paste, sheet, styles, rules, body, script, reaches, said } = read
  if (paste.includes("css-icon") || /background|mask/i.test(script) || [...rules.values()].some(({ those }) => those.some(({ parts }) => parts.at(-1)!.tokens.some(({ kind, name }) => kind === "tag" && /^i$/i.test(name))))) return
  const { inside, about, inStyle, countsChildren } = lookIn(read)
  type Icon = { tag: Tag; end: string; image: About; isMask: boolean; isEmpty: boolean; paint: About[]; css: string }
  function iconOf(tag: Tag, end: string): Icon | undefined {
    const family = [/^(?:-webkit-)?mask(?:-image)?$/i, /^background(?:-image)?$/i].map(asked => about(tag, asked, end)), isMask = family[0]!.some(({ one }) => hasFile(one.value)), images = family[isMask ? 0 : 1]!
    const image = winner(images), value = image?.one.value ?? ""
    if (!image?.isAlways || !hasFile(value) || isJpeg(value) || splitCss(value, ",").length > 1 || /image-set\(/i.test(value) || (isMask && winner(family[1]!)?.one.value.includes("url(")) || images.some(other => !other.isAlways || (hasFile(other.one.value) && other.one.parent !== image.one.parent && other.weight === image.weight && other !== image))) return
    const isEmpty = !end && !inside(tag).some(node => isTag(node) || ("value" in node && /\S/.test(node.value)))
    if (end ? !/^(?:""|'')$/.test(winner(about(tag, /^content$/i, end))?.one.value ?? "") : !isEmpty && !hasContent(tag)) return
    if ((!isEmpty && isInWords(tag)) || isInTitle(tag)) return
    if (!tag.sourceCodeLocation?.startTag || !tag.sourceCodeLocation.endTag || (!end && tag.tagName !== "i" && countsChildren(tag, "i")) || (end && countsChildren(tag, "i", end === "after"))) return

    const kind = isMask ? "mask" : "background", look = besideFile(value.replace(/\b(?:alpha|luminance|match-source|add)\b/g, "")), lasts = (name: string) => about(tag, new RegExp(`^(?:-webkit-)?${kind}-${name}$`, "i"), end)
    if (!look) return
    /** The last of what is written, when it counts at every width. */
    const last = (name: string, short: string) => { const list = lasts(name), best = winner(list); return list.some(({ isAlways }) => !isAlways) ? "" : best && (best.weight >= image.weight || /-image$/i.test(image.one.prop)) ? best.one.value.trim().toLowerCase() : short }
    const size = last("size", look.fit!), place = last("position", look.place!), repeat = last("repeat", look.repeat!), [x, y] = sharesOf(place)
    const box = ["width", "height"].map(name => about(tag, new RegExp(`^${name}$`, "i"), end)), [wide, high] = box.map(list => winner(list)?.one.value.trim().toLowerCase())
    const isSquare = /^1(?:\s*\/\s*1)?$/.test(winner(about(tag, /^aspect-ratio$/i, end))?.one.value.trim() ?? ""), width = wide ?? (isSquare ? high : undefined), height = high ?? (isSquare ? wide : undefined)
    const isSized = !!width && !!height && box.flat().every(({ one }) => isIconSize(one.value.trim().toLowerCase())), [w = "", h = w] = splitCss(size, " ")
    let css = ""
    if (end || isEmpty) {
      if (!isSized) return
      const least = inPixels(width) <= inPixels(height) ? width : height, drawn = /^(?:contain|cover|auto)$/.test(w) ? least : /^[\d.]+%$/.test(w) ? `calc(${width} * ${parseFloat(w) / 100})` : w
      const isWhole = /^(?:contain|cover|auto|100%)$/.test(w) || w === width
      if ((!isWhole && !/%$/.test(w) && !isIconSize(w)) || (repeat !== "no-repeat" && !(isWhole && width === height && w !== "auto"))) return
      if (/^auto$/.test(w) && /(?:^|\s)-|(?:[1-9]|\.)\d*[a-z]/.test(place)) return
      if (!isWhole || (width !== height && (x !== .5 || y !== .5))) {
        if (x === undefined || y === undefined) return
        const space = (side: string, part: number) => part ? `calc((${side} - ${drawn}) * ${+part.toFixed(4)})` : "0"
        css = `padding: ${space(height, y)} ${space(width, 1 - x)} ${space(height, 1 - y)} ${space(width, x)};`
      }
    } else {
      // At the side of words. Without a written size the picture stands in the space that the words leave free, and is no higher than its part, or than a line.
      const side = (x ?? 0) > .5 ? "right" : "left", spaces = about(tag, isPadding), free = paddingAt(spaces, side), isOwn = w === "auto" && h === "auto"
      const s = isOwn ? x !== .5 && hasSpace(spaces, side, side === "left" ? "right" : "left") && (!high || isIconSize(high)) ? `min(${free}, ${high ?? "1em"})` : "" : w, t = isOwn || h === "auto" ? s : h
      const at = (part: number | undefined, side: string, written?: string) => part === undefined ? inPixels(written ?? "") >= 0 ? `${side}: ${written}` : "" : part ? `${side}: calc((100% - ${s}) * ${part})` : `${side}: 0`
      const [across = "", down = "center"] = splitCss(place, " "), left = at(x, "left", across), top = at(y, "top", down).replace(s, t)
      if (isMask || !s || (!isOwn && (!isIconSize(s) || !isIconSize(t))) || repeat !== "no-repeat" || !left || !top || said(tag).some(({ name, says }) => name === "position" && /^(?:static|sticky|fixed)$/.test(says))) return
      css = `position: absolute; ${left}; ${top}; width: ${s}; height: ${t};`
    }
    const paint = isMask ? about(tag, /^background(?:-color)?$/i, end) : []
    if (isMask && (!paint.some(({ isAlways }) => isAlways) || paint.some(({ one }) => /gradient\(|url\(/i.test(one.value)))) return
    return { tag, end, image, isMask, isEmpty, paint, css }
  }

  const key = (tag: Tag, end: string) => `${body.indexOf(tag)}${end}`, icons = new Map(body.flatMap(tag => ["", "before", "after"].flatMap(end => { const icon = iconOf(tag, end); return icon ? [[key(tag, end), icon] as const] : [] })))
  // A rule keeps its picture when one of the tags that it reaches cannot take it, and an end keeps its place for the others.
  const ends = (one: { text: string }) => endOf.exec(one.text)?.[0].replace(/^:+/, "") ?? "", reached = (one: { text: string; parts: Part[] }) => body.filter(tag => reaches(tag, ends(one) ? withoutEnd(one.parts) : one.parts)).map(tag => key(tag, ends(one)))
  const every = [...rules.values()].map(rule => ({ ...rule, those: rule.those.filter(({ text }) => ends({ text }) || !isPseudo(text)).map(one => ({ ...one, reached: reached(one) })) }))
  for (let before = -1; before !== icons.size;) {
    before = icons.size
    for (const { ones, those } of every) {
      const isFile = ones.some(({ prop, value }) => /^(?:-webkit-)?(?:mask|background)(?:-image)?$/i.test(prop) && hasFile(value))
      if (isFile && those.some(({ reached }) => reached.some(one => !icons.has(one)))) those.flatMap(({ reached }) => reached).forEach(one => icons.delete(one))
      if (ones.some(({ prop }) => /^content$/i.test(prop))) for (const one of those) if (ends(one) && one.reached.some(tag => !icons.has(tag))) one.reached.forEach(tag => icons.delete(tag))
    }
  }
  // A block leaves out the class of an icon font. Here such a name has the size and the place of the icon, so it gets another one.
  const likeFont = (tag: Tag) => (tag.attrs.find(({ name }) => name === "class")?.value ?? "").split(/\s+/).filter(name => iconFont.test(name)), renamed = new Set([...icons.values()].flatMap(({ tag, isEmpty }) => isEmpty ? likeFont(tag) : []))
  if (!icons.size || (renamed.size && (/\[class/.test(sheet.toString()) || [...renamed].some(name => script.includes(name))))) return

  const edits: Edit[] = [], own = new Map<string, number>(), painted = new Map<CssDeclaration, Set<string>>(), files = new Set<CssDeclaration>()
  const base = [`/* The icons that the CSS of the paste drew. */`, `.css-icon-fill { display: block !important; width: 100% !important; height: 100% !important; }`, `.css-icon-place { background: none !important; }`, `:where(.css-icon-words) { position: relative; }`]
  for (const { tag, end, image, isMask, isEmpty, paint, css } of icons.values()) {
    const at = tag.sourceCodeLocation!, open = at.startTag!, isSelf = isEmpty && tag.tagName === "i", number = css ? own.get(css) ?? own.size + 1 : 0
    if (css) own.set(css, number)
    const list = ["css-icon", ...(end ? [`css-icon-${end}`] : isEmpty && !isSelf ? ["css-icon-fill"] : []), ...(isMask ? ["css-icon-mask"] : []), ...(number ? [`css-icon-${number}`] : [])]
    for (const { one, own } of paint) {
      const its = painted.get(one) ?? new Set<string>()
      own.forEach(own => its.add(end ? own.replace(endOf, ` > .css-icon-${end}.css-icon-mask`) : `${own}${isSelf ? "" : " > "}.css-icon-mask`))
      painted.set(one, its)
    }
    const host = isSelf ? list : isEmpty ? isMask ? ["css-icon-place"] : [] : end ? [] : ["css-icon-words"], attr = at.attrs?.class, start = open.startOffset + 1 + tag.tagName.length
    const names = [tag.attrs.find(({ name }) => name === "class")?.value.trim().split(/\s+/).map(name => isEmpty && renamed.has(name) ? `pasted-${name}` : name).join(" "), ...host].filter(Boolean).join(" ")
    if (host.length || (isEmpty && likeFont(tag).length)) edits.push(attr ? { start: attr.startOffset, end: attr.endOffset, by: `class=${quoted(names)}` } : { start, end: start, by: ` class=${quoted(names)}` })
    const inner = end === "after" ? at.endTag!.startOffset : open.endOffset
    if (!isSelf) edits.push({ start: inner, end: inner, by: `<i class="${list.join(" ")}"></i>` })
    const style = inStyle.get(tag)
    if (!end && at.attrs?.style && style?.nodes.includes(image.one)) {
      style.walkDecls(one => { if (hasFile(one.value)) drop(one) })
      const colour = isMask && paint.findLast(({ own }) => !own.length)?.one.value
      edits.push({ start: at.attrs.style.startOffset, end: at.attrs.style.endOffset, by: `style=${quoted([style.toString().trim(), ...(colour ? [`color: ${colour}`] : [])].filter(Boolean).join("; "))}` })
    }
  }
  function drop(one: CssDeclaration) {
    const colour = /^background$/i.test(one.prop) ? besideFile(one.value)?.colour || "none" : ""
    if (colour) one.value = colour
    else one.remove()
  }
  for (const { ones, those } of every) {
    const host = ones[0]?.parent, ours = those.filter(one => one.reached.some(tag => icons.has(tag)))
    if (!host || !ours.length) continue
    if (ours.some(({ reached }) => reached.some(tag => icons.has(tag)))) ones.filter(({ prop, value }) => /^(?:-webkit-)?(?:mask|background)(?:-image)?$/i.test(prop) && hasFile(value)).forEach(one => files.add(one))
    // The colour of a mask is the text colour of its icon.
    const isAll = those.every(({ reached }) => reached.every(tag => icons.get(tag)?.isMask))
    if (isAll) for (const one of ones) {
      if (painted.has(one)) one.prop = "color"
      else if (/^transition/i.test(one.prop)) one.value = one.value.replace(/(?<![\w-])background(?:-color)?(?![\w-])/gi, "color")
    } else for (const one of ones) if (painted.has(one)) host.after(readCss(`\n${[...painted.get(one)!].join(", ")} { color: ${one.value}${one.important ? " !important" : ""} }`).nodes)
    // What stood before or after the words is a tag now. The rule reaches it as before.
    if (host.type === "rule") (host as CssRule).selectors = (host as CssRule).selectors.flatMap(text => {
      const one = ours.find(({ own }) => own === text), end = one && ends(one)
      return !end ? [text] : [...(one.reached.every(tag => icons.has(tag)) ? [] : [text]), text.replace(endOf, ` > .css-icon-${end}`)]
    })
  }
  files.forEach(drop)
  if (renamed.size) sheet.walkRules(rule => { rule.selector = rule.selector.replace(/\.([\w-]+)/g, (text, name: string) => renamed.has(name) ? `:is(${text}, .pasted-${name})` : text) })
  base.push(`.css-icon-mask { background: none !important; }`, ...[...own].map(([css, n]) => css.startsWith("padding") ? `.css-icon-${n} > * { box-sizing: border-box !important; ${css.replace(";", " !important;")} }` : `.css-icon-${n} { ${css} }`))
  return edited(paste, [...edits, ...sheetEdits(styles, `${base.join("\n")}\n${sheet.toString()}`)])
}
/** The style sheets of the paste, as one. */
function sheetEdits(styles: Tag[], css: string): Edit[] {
  const at = styles[0]?.sourceCodeLocation?.startOffset ?? 0
  return [...styles.map(({ sourceCodeLocation: at }) => ({ start: at!.startOffset, end: at!.endOffset, by: "" })), { start: at, end: at, by: `<style>\n${css}\n</style>` }]
}

/** An answer of AI without `frame` and `sizes`, and without the `ratio` of an icon. Only the product writes them (`withFrames`, `withButtonBoxes`): on any other picture `frame` would cut what is shown whole.
 * The prompt of Snapshot offers `sizes`, which only chooses the file to load: there only `frame` goes. */
export const withoutFrames = (body: string, names = ["frame", "sizes"]) => body.replace(/<(?:KitImage|BlockImage|KitIcon)\b(?:"[^"]*"|'[^']*'|\{[^}]*\}|[^"'{>])*>/g, image => image.replace(/\s*([\w-]+)\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/g, (prop, name: string) => name === "ratio" || names.includes(name) ? "" : prop))
/** The block with what makes a crop and a focal point of the site owner fill the place of such a photo too, and a phone load a small file. */
export const withFrames = (body: string) => body.replace(/<KitImage\b[^>]*?className="([^"]*)"/g, (image, list: string) => {
  const names = list.split(/\s+/), fills = names.some(name => /^photo-\d+-cover$/.test(name)) || (behind.concat("object-cover").every(name => names.includes(name)) && !names.some(name => /:object-(?:contain|fill)$/.test(name)))
  return fills ? `${image} frame="cover" sizes="100vw"` : image
})

// The same for a paste whose look is Tailwind.
const behind = ["absolute", "inset-0", "-z-10", "size-full"]
const placeClass = /^bg-(center|top|bottom|left|right|(?:top|bottom)-(?:left|right)|(?:left|right)-(?:top|bottom))$/
/** `object-left-top` for `0 0`. Empty: a place that has no name. */
function objectPlace(place: string) {
  const words = place.toLowerCase().split(/\s+/).map((word, i) => /^50%$/.test(word) ? "center" : /^0(?:%|px)?$/.test(word) ? i ? "top" : "left" : word === "100%" ? i ? "bottom" : "right" : word)
  const sides = ["left", "right", "top", "bottom"].filter(side => words.includes(side))
  return words.length < 3 && words.every(word => word === "center" || sides.includes(word)) ? `object-${sides.join("-") || "center"}` : ""
}
/** One colour over the whole photo, written as a gradient from it to itself. */
function flatColour(layer: string) {
  const [, inner = ""] = /^linear-gradient\((.*)\)$/i.exec(layer) ?? [], stops = splitCss(inner, ",").map(stop => stop.toLowerCase().replace(/\s*([(),/])\s*/g, "$1").replace(/\s+/g, "_")).filter(stop => !/^(?:to_|[\d.]+deg)/.test(stop))
  const [written = ""] = stops
  return stops.length > 1 && new Set(stops).size === 1 && isPlainArbitraryClass(`bg-[${written}]`) && /^(?:#|(?:rgb|hsl|ok)[a-z]*\()/.test(written) ? `bg-[${written}]` : undefined
}

type Class = ReturnType<typeof classParts> & { token: string }
/** The edits that take the picture of a small empty tag away, when a class or `style` draws it once and in the whole tag. */
function iconClasses(tag: Tag, classes: Class[]): Edit[] | undefined {
  const lines = readStyle(tag).flatMap(one => one.type === "decl" && /^(?:-webkit-)?(?:background|mask)/i.test(one.prop) ? [one] : []), at = tag.sourceCodeLocation!
  const its = classes.filter(({ name }) => /^(?:bg|mask)-/.test(name)), drawn = its.filter(({ name }) => /^(?:bg|mask)-\[(?:image:)?url\([^,]*\)\]$/i.test(name) && hasFile(name) && !isJpeg(name)), written = lines.filter(({ prop, value }) => /-image$/i.test(prop) && hasFile(value) && !isJpeg(value))
  const isMask = [...drawn.map(({ name }) => name), ...written.map(({ prop }) => prop.replace(/^-webkit-/i, ""))].some(name => /^mask/i.test(name)), kind = isMask ? "mask" : "bg"
  const sizes = classes.flatMap(({ token, name }) => { const [, side, n, own] = /^(size|w|h)-(?:([\d.]+)|\[([^\]]+)\])$/.exec(name) ?? []; return side ? [{ side, isSmall: token === name && (n ? Number(n) * 4 <= 64 && Number(n) > 0 : isIconSize(own!)) }] : [] })
  const said = (name: string) => lines.findLast(({ prop }) => prop.toLowerCase().endsWith(`-${name}`))?.value.toLowerCase(), has = (name: string) => its.some(one => one.token === `${kind}-${name}`)
  const colours = its.filter(({ name }) => !/^(?:bg|mask)-(?:\[(?:image:)?url|contain$|cover$|center$|no-repeat$)/.test(name))
  if (drawn.length + (written.length ? 1 : 0) !== 1 || !sizes.length || !sizes.every(({ isSmall }) => isSmall) || !(sizes.some(({ side }) => side === "size") || (sizes.some(({ side }) => side === "w") && sizes.some(({ side }) => side === "h"))) ||
    its.some(({ token, name }) => token !== name && !colours.some(one => one.token === token)) || !(has("contain") || has("cover") || /^(?:contain|cover|100%(?: 100%)?)$/.test(said("size") ?? "")) || !(has("no-repeat") || said("repeat") === "no-repeat") ||
    lines.some(({ prop }) => !/-(?:image|size|position|repeat)$/i.test(prop)) || (isMask ? !colours.length || colours.some(({ name }) => !/^bg-(?!\[(?:image|url)|gradient|linear|radial|conic|none|clip|origin|blend)/.test(name)) : colours.some(({ name }) => /^mask/.test(name)))) return
  const list = classes.filter(one => !its.includes(one) || colours.includes(one)).map(({ token, name }) => isMask && colours.some(one => one.token === token) ? token.replace(name, name.replace(/^bg-/, "text-")) : token).join(" ")
  const css = lines[0]?.parent, { class: attr, style } = at.attrs ?? {}
  lines.forEach(one => one.remove())
  return [...(attr ? [{ start: attr.startOffset, end: attr.endOffset, by: `class=${quoted(list)}` }] : []), ...(css && style ? [{ start: style.startOffset, end: style.endOffset, by: css.nodes?.length ? `style=${quoted(css.toString().trim())}` : "" }] : [])]
}

/** The paste with an <img> for each photo that fills a part of it, from `style` or from a background class with an address. */
export function withPhotoClasses(paste: string): string {
  if (!/url\(/i.test(paste)) return paste
  const page = /<body[\s>]/i.test(paste) ? parse(paste, { sourceCodeLocationInfo: true }) : parseFragment(paste, { sourceCodeLocationInfo: true }), edits: Edit[] = []
  const children = (node: D.ParentNode) => node.childNodes.filter(isTag), all = (node: D.ParentNode): Tag[] => children(node).flatMap(child => [child, ...all(child)])
  const classesOf = (tag: Tag) => (tag.attrs.find(({ name }) => name === "class")?.value ?? "").split(/\s+/).filter(Boolean)
  const isPlaced = (tag: Tag) => classesOf(tag).some(name => /^(?:relative|absolute|fixed|sticky)$/.test(name))
  const isLoose = (tag: Tag): boolean => children(tag).some(one => classesOf(one).some(name => classParts(name).name === "absolute") || (!isPlaced(one) && isLoose(one)))
  /** A link around a picture has a form of its own, which cannot hold a part behind it. */
  const isInLink = (tag: Tag): boolean => /^(?:a|button)$/.test(tag.tagName) || (isTag(tag.parentNode) && isInLink(tag.parentNode))
  for (const tag of all(page)) {
    const classes = classesOf(tag).map(token => ({ token, ...classParts(token) })), at = tag.sourceCodeLocation, open = at?.startTag
    const lines = readStyle(tag).flatMap(one => one.type === "decl" && /^background(?!-color)/i.test(one.prop) ? [one] : [])
    const image = lines.findLast(({ prop }) => /^background(?:-image)?$/i.test(prop)), drawn = classes.filter(({ name }) => /^bg-\[(?:image:)?[^\]]*url\(/i.test(name))
    const written = image && hasFile(image.value) ? image.value : !image && drawn.length === 1 && !drawn[0]!.conditions.length ? drawn[0]!.name.slice(4, -1).replace(/^image:/, "").replaceAll("_", " ") : undefined
    const found = written === undefined ? undefined : photoIn(written)
    // A small picture in an empty tag is an icon. Its class says so to AI and to the comparison, as that of an icon font does.
    const icon = open && !tag.childNodes.length && !isInTitle(tag) ? iconClasses(tag, classes) : undefined
    if (icon) { edits.push(...icon, { start: open!.endOffset, end: open!.endOffset, by: `<i class="icon-[css] block size-full"></i>` }); continue }
    if (!found || !open || !canHold.test(tag.tagName) || tag.tagName === "body" || isInLink(tag) || !found.isLast || tag.attrs.some(({ name }) => /^(?:x-bind)?:(?:class|style)$/.test(name))) continue
    const shades = found.above.map(flatColour), others = classes.filter(({ name }) => /^bg-/.test(name) && !drawn.some(one => one.name === name))
    const fit = others.flatMap(({ token, conditions, name }) => { const [, is] = /^bg-(auto|cover|contain)$/.exec(name) ?? []; return is ? [{ token, conditions, name: `object-${is === "auto" ? "cover" : is}` }] : [] })
    const place = others.flatMap(({ token, conditions, name }) => { const [, is] = placeClass.exec(name) ?? []; return is ? [{ token, conditions, name: `object-${is}` }] : [] })
    const repeat = others.filter(({ name }) => /^bg-(?:no-)?repeat(?:-|$)/.test(name)), said = (name: string) => lines.findLast(({ prop }) => prop.toLowerCase() === `background-${name}`)?.value.toLowerCase()
    const isShort = !!image && image.prop.toLowerCase() === "background", blend = others.flatMap(({ token, conditions, name }) => { const [, is] = /^bg-blend-([a-z-]+)$/.exec(name) ?? []; return is ? [{ token, conditions, name: `mix-blend-${is}` }] : [] }), mine = [...fit, ...place, ...repeat, ...blend]
    // What `style` says counts at every width.
    const size = said("size") ?? (isShort ? found.look.fit : undefined), where = said("position") ?? (isShort ? found.look.place : undefined), again = said("repeat") ?? (isShort ? found.look.repeat : undefined)
    const withConditions = ({ conditions, name }: { conditions: string[]; name: string }) => [...conditions, name].join(":"), isSized = size !== undefined || fit.some(({ conditions }) => !conditions.length)
    const shapes = size !== undefined ? [fits[size] ? `object-${fits[size]}` : ""] : [...(isSized ? [] : ["object-cover"]), ...fit.map(withConditions)], places = where !== undefined ? [objectPlace(where)] : place.map(withConditions)
    const isOnce = again !== undefined ? again === "no-repeat" : repeat.length === 1 && repeat[0]!.token === "bg-no-repeat", isOwn = size !== undefined ? isOwnSize(size) : !isSized || fit.some(({ token }) => token.endsWith("bg-auto"))
    if (shades.includes(undefined) || [...shapes, ...places].includes("") || (isOwn && !(isOnce && hasContent(tag) && places.length > 0 && places.every(name => /object-(?:center|top|bottom)$/.test(name)))) || (shapes.some(name => /contain$/.test(name)) && !isOnce) || (blend.length > 0 && shades.length > 0) ||
      mine.some(({ conditions }) => conditions.some(one => !/^(?:(?:max-|min-)?(?:sm|md|lg|xl|2xl)|dark|portrait|landscape)$/.test(one))) ||
      lines.some(({ prop, important }) => important || !/^background(?:-(?:image|size|position|repeat))?$/i.test(prop)) || others.some(({ name }) => /^bg-(?:fixed|local|none|clip-|origin-|size-|position-|\[(?:length|position|size))/.test(name)) ||
      (!image && others.some(({ name }) => /^bg-(?:gradient-|linear-|radial|conic|\[(?:image|linear|radial|conic))/.test(name))) || classes.some(({ token, before, after, name }) => (/^bg-/.test(name) && (before.endsWith("!") || after)) || /^(?:static|contents|inline)$/.test(token))) continue
    // A first child more: where a class counts the children, or has a look for each of them, the photo stays named.
    if (classes.some(({ conditions, name }) => /^divide-/.test(name) || conditions.some(one => /^(?:\*|\[.*[>_*]|empty$)/.test(one))) ||
      children(tag).flatMap(classesOf).some(token => classParts(token).conditions.some(one => /^(?:not-)?(?:first|only|odd|even|nth)(?:-|$)/.test(one))) ||
      (!isPlaced(tag) && isLoose(tag))) continue

    const list = [...classes.filter(one => !drawn.includes(one) && !mine.some(({ token }) => token === one.token)).map(({ token }) => token), ...(isPlaced(tag) ? [] : ["relative"]), ...(classes.some(({ token }) => token === "isolate") ? [] : ["isolate"])].join(" ")
    const corners = classes.filter(({ name }) => /^rounded(?:-|$)/.test(name)).map(({ token }) => token), attr = at!.attrs?.class, start = open.startOffset + 1 + tag.tagName.length, style = at!.attrs?.style
    edits.push(attr ? { start: attr.startOffset, end: attr.endOffset, by: `class=${quoted(list)}` } : { start, end: start, by: ` class=${quoted(list)}` })
    if (image && style) {
      const css = image.parent!
      for (const one of lines) if (one === image && isShort && found.rest !== "none") { one.prop = "background-color"; one.value = found.rest } else one.remove()
      edits.push({ start: style.startOffset, end: style.endOffset, by: css.nodes?.length ? `style=${quoted(css.toString().trim())}` : "" })
    }
    const picture = [...behind, ...shapes, ...(places.length && (where !== undefined || place.some(({ conditions }) => !conditions.length)) ? [] : ["object-left-top"]), ...places, ...blend.map(withConditions), ...corners].join(" ")
    edits.push({ start: open.endOffset, end: open.endOffset, by: [`<img class=${quoted(picture)} alt="">`, ...shades.map(shade => `<div class=${quoted(["absolute inset-0 -z-10", shade, ...corners].join(" "))}></div>`).reverse()].join("") })
  }
  return edited(paste, edits)
}
function readStyle(tag: Tag): CssNode[] { try { return readCss(styleOf(tag)).nodes } catch { return [] } }
