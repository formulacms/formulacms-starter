import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import { siteCss } from "../../../site/generated-outputs"
import { lookIn, winner, withIconFields, withPhotoClasses, withPhotoFields } from "./css-pictures"
import { canBeBuilt, cssString, filesIn, readCss, withoutFiles, type CssAtRule, type CssDeclaration, type CssNode, type CssRoot, type CssRule } from "./css-tools"
import { isSendInput, pastedForm } from "./form-inputs"
import { iconFont } from "./content-list"
import { paintOfClass } from "./drawing"
import { packageAt } from "./keep-script"
import type { Lost } from "./not-copied"
import { changedSign } from "./pasted-icon"
import { hasOwnCss, siteDesign } from "./paste-refusal"

/** The CSS of a paste as the block keeps it: the text of `pasted.css` beside the renderer, and the addresses of its web fonts.
 * `asPasted`: the paste before our section went around it, for the questions that count its parts. */
export type PastedCss = { source: string; fonts: string[]; asPasted: string }

type Tag = D.Element
const isTag = (node: D.Node | null | undefined): node is Tag => !!node && "tagName" in node
const inside = (node: D.Node): D.ChildNode[] => "childNodes" in node ? node.childNodes : []
const all = (node: D.Node): Tag[] => inside(node).flatMap(child => isTag(child) ? [child, ...all(child)] : [])
const value = ({ attrs }: Tag, name: string) => attrs.find(attr => attr.name === name)?.value
const isIn = (tag: Tag, host: Tag): boolean => tag.parentNode === host || (isTag(tag.parentNode) && isIn(tag.parentNode, host))
const classesOf = (tag: Tag) => (value(tag, "class") ?? "").split(/\s+/).filter(Boolean)
const textOf = (node: D.Node): string => "value" in node ? node.value : inside(node).map(textOf).join("")
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const quoted = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`
const bare = (name: string) => name.replace(/\\(.)/g, "$1")
const hasWords = (node: D.Node) => inside(node).some(child => "value" in child && child.value.trim())

const inert = /^(?:script|style|link|meta|title|template|noscript|base)$/
/** A block cannot hold these, except the one form that `pastedForm` finds, with its inputs. */
const cut = /^(?:form|table|iframe|video|audio|select|textarea|input|object)$/
const noMark = /^(?:br|wbr|source|picture|track|html|head|body)$/
/** Tags in a sentence. In a formatted text they stand without a class. */
const inText = /^(?:a|span|strong|b|em|i|small|mark|code|kbd|u|ins|s|del|sup|sub|abbr|time|cite|q)$/
/** Those of them that a title and a formatted text do not have, and that can stand there as a highlight. */
const asHighlight = /^(?:span|small|code|kbd|abbr|time|cite)$/
/** What a selector without a tag means when it says this of the words: not their look at rest. */
const notAtRest = /^::?(?:selection|placeholder|marker|backdrop|file-selector-button|focus|-(?:webkit|moz|ms)-)/i
const noLook = /^(?:box-sizing|will-change|animation-(?!name)|transition|scroll-|text-align|text-indent|list-style|-webkit-(?:tap-|overflow-|transition|box-sizing)|-moz-box-sizing)/
const inherited = /^(?:--|color|font|line-height|letter-|word-|white-space|visibility|cursor|direction|quotes|hyphens|tab-size|overflow-wrap|pointer-events|text-(?:decoration|transform|shadow|rendering|wrap)|-webkit-(?:font|text)-|-moz-osx-font)/
/** The values that take a box, a line or a ground away. */
const noBox = /^(?:0(?:px)? solid(?: \S+)?|(?:(?:0(?:px|%|r?em)?|none|auto|initial|unset|revert|normal|baseline|transparent|static|relative|visible|100%)(?:\s+|$))+)$/
/** The boxes that a block puts between a tag and the words of its text, also while the owner types there. */
const textBox = 'span:not([class]), [class*="[&_a]"], .ProseMirror'
/** `vertical-align` has other ones: `100%` raises the words. */
const onLine = /^(?:0(?:px|%|r?em)?|baseline|initial|unset|revert)$/
const drawing = /^(?:g|path|circle|ellipse|line|polyline|polygon|rect|text|tspan|use|defs|stop|lineargradient|radialgradient|clippath|mask|symbol)$/i

const paints = ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "fill-opacity", "fill-rule", "opacity", "display", "visibility"]
const ofSight = /^(?:opacity|display|visibility)$/

const title = (size: string, space: string) => `display: block; margin: ${space} 0; font-size: ${size}; font-weight: bold;`
const list = (sign: string) => `display: block; margin: 1em 0; padding-left: 40px; list-style: ${sign};`
/** What a browser gives a tag without any CSS. A block may draw another tag for it, so the look goes with the mark. */
const looks: Record<string, string> = {
  h1: title("2em", ".67em"), h2: title("1.5em", ".83em"), h3: title("1.17em", "1em"), h4: title("1em", "1.33em"), h5: title(".83em", "1.67em"), h6: title(".67em", "2.33em"),
  p: "display: block; margin: 1em 0;", ul: list("disc"), ol: list("decimal"), li: "display: list-item;", dl: "display: block; margin: 1em 0;", dt: "display: block;", dd: "display: block; margin-left: 40px;",
  blockquote: "display: block; margin: 1em 40px;", figure: "display: block; margin: 1em 40px;", address: "display: block; font-style: italic;",
  pre: "display: block; margin: 1em 0; font-family: monospace; font-size: 13px; white-space: pre;",
  button: "display: inline-block; box-sizing: border-box; padding: 1px 6px; border: 2px outset buttonborder; background: buttonface; color: buttontext; font: 13.3333px Arial, sans-serif; letter-spacing: normal; text-align: center; text-decoration: none; text-transform: none;",
  // A form, a label and the inputs: https://html.spec.whatwg.org/multipage/rendering.html#form-controls
  form: "display: block;", fieldset: "display: block; margin: 0 2px; padding: .35em .75em .625em; border: 2px groove threedface;", legend: "display: block; padding: 0 2px;",
  input: "display: inline-block; box-sizing: content-box; padding: 1px 2px; border: 2px inset buttonborder; background: field; color: fieldtext; font: 13.3333px Arial, sans-serif; letter-spacing: normal; text-align: start; text-transform: none;",
  textarea: "display: inline-block; box-sizing: content-box; padding: 2px; border: 1px solid buttonborder; background: field; color: fieldtext; font: 13.3333px monospace; letter-spacing: normal; text-align: start; text-transform: none;",
  select: "display: inline-block; box-sizing: border-box; padding: 0; border: 1px solid buttonborder; background: field; color: fieldtext; font: 13.3333px Arial, sans-serif; letter-spacing: normal; text-align: start; text-transform: none;",
  strong: "font-weight: bold;", b: "font-weight: bold;", em: "font-style: italic;", cite: "font-style: italic;", small: "font-size: smaller;",
  code: "font-family: monospace; font-size: 13px;", kbd: "font-family: monospace; font-size: 13px;", mark: "background: yellow; color: black;",
  u: "text-decoration: underline;", ins: "text-decoration: underline;", s: "text-decoration: line-through;", del: "text-decoration: line-through;",
  // An empty <i> draws the sign of an icon font: a letter in its box. The block has an icon there.
  i: "display: inline-block; line-height: 1;",
  sign: "display: inline-block; line-height: 1;",
  // The site owner puts a photo of another size here.
  img: "height: auto; max-width: 100%;", svg: "display: inline-block;",
}
/** The tags that a formatted text can have, with those that it writes for them. */
const inProse: Record<string, string> = { b: "b, strong", strong: "b, strong", i: "i, em", em: "i, em", s: "s, del", del: "s, del", u: "u, ins", ins: "u, ins",
  ...Object.fromEntries("code mark sub sup small h1 h2 h3 h4 h5 h6 ul ol li blockquote pre hr".split(" ").map(tag => [tag, tag])) }

const word = String.raw`(?:[\w-]|[^\0-\x7f]|\\.)+`
const tokens = new RegExp(String.raw`(?<attr>\[(?:"[^"]*"|'[^']*'|[^\]"'])*\])|\.(?<class>${word})|#(?<id>${word})|(?<pseudo>::?(?:(?:nth-[\w-]+|lang|dir)\([^)]*\)|[\w-]+))|(?<comb>\s*[>+~]\s*|\s+)|(?<tag>\*|${word})|(?<other>[^])`, "g")
export type Token = { kind: "attr" | "class" | "id" | "pseudo" | "comb" | "tag" | "other"; text: string; name: string; deep: boolean }
function read(selector: string): Token[] {
  let depth = 0
  return [...selector.trim().matchAll(tokens)].map(({ 0: text, groups }) => {
    const [kind, name] = Object.entries(groups!).find(([, found]) => found !== undefined) as [Token["kind"], string]
    if (text === ")") depth--
    const token = { kind, text, name: bare(name), deep: depth > 0 }
    if (text === "(") depth++
    return token
  })
}
export type Part = { join: string; tokens: Token[] }
/** The parts of a selector, each with the sign before it. */
export function selectorParts(selector: string): Part[] {
  const parts: Part[] = [{ join: "", tokens: [] }]
  for (const token of read(selector)) {
    if (token.kind === "comb" && !token.deep) parts.push({ join: token.text.trim() ? ` ${token.text.trim()} ` : " ", tokens: [] })
    else parts.at(-1)!.tokens.push(token)
  }
  return parts
}
const isChoice = /^:(?:not|is|where|matches|(?:-\w+-)?any)$/
const isPage = ({ kind, name }: Token) => (kind === "tag" && /^(?:html|body)$/i.test(name)) || (kind === "pseudo" && /^:(?:root|host)$/.test(name))
const isDark = ({ kind, text, name }: Token) => (kind === "class" && /^(?:dark|dark-mode|dark-theme|theme-dark)$/.test(name)) || (kind === "attr" && /^\[data-(?:bs-)?(?:theme|mode|color-scheme)\s*=\s*["']?dark["']?\s*\]$/.test(text))

const isFontHost = (address: string) => /^(?:https?:)?\/\/fonts\.(?:googleapis\.com|bunny\.net)\//.test(address)
const fileOf = (address: string) => address.split(/[?#]/)[0]!.split("/").findLast(Boolean) ?? address
const https = (address: string) => address.startsWith("//") ? `https:${address}` : address
/**
 * Sets the own CSS of an HTML paste aside, as the file `pasted.css` of the block `type`. The rules stay as they were written. Only what they
 * reach is narrowed to this block, and no class of the Block editor loses against them: the file stands in a layer below the utilities.
 * AI, the comparison and every later check read `paste`: the same section in one plain <section> that stands for the page, with a class such as
 * `tag-h2` on each tag, because the block may draw another tag there. A paste whose look is Tailwind comes back as it is, with a picture for each photo of its CSS.
 */
export async function keepCss(paste: string, type: string, root = process.cwd()): Promise<{ paste: string; css?: PastedCss; lost: Lost[] }> {
  if (!await hasOwnCss(paste)) return { paste: withPhotoClasses(paste), lost: [] }
  const page = /<body[\s>]/i.test(paste) ? parse(paste, { sourceCodeLocationInfo: true }) : parseFragment(paste, { sourceCodeLocationInfo: true })
  const every = all(page), lost: Lost[] = [], fonts: string[] = []
  const within = (tag: Tag, names: RegExp): boolean => isTag(tag.parentNode) && ((tag.parentNode !== form?.tag && names.test(tag.parentNode.tagName)) || within(tag.parentNode, names))
  const form = pastedForm(page), ofForm = new Set<Tag>(form ? [form.tag, ...form.controls.keys(), ...every.filter(tag => isSendInput(tag) && isIn(tag, form.tag))] : [])
  const pageTags = every.filter(({ tagName }) => /^(?:html|body)$/.test(tagName)), host = pageTags.find(({ tagName }) => tagName === "body")
  // A block draws a picture without its <picture>. One that has a look is a box around it, and becomes a <span>, which a browser draws alike.
  // What stands in a drawing belongs to its file.
  const inDrawing = (tag: Tag) => within(tag, /^svg$/)
  const styles = every.filter(tag => tag.tagName === "style" && !inDrawing(tag)).map(textOf).join("\n"), namesPicture = /(?<![\w.#-])picture(?![\w-])/i.test(styles.replace(/\/\*[^]*?\*\//g, ""))
  const isBox = (tag: Tag) => tag.tagName === "picture" && !!tag.sourceCodeLocation?.endTag && (namesPicture || ["class", "id", "style"].some(name => value(tag, name)))
  const body = every.filter(tag => tag.sourceCodeLocation && !inert.test(tag.tagName) && (isBox(tag) || !noMark.test(tag.tagName)) && (ofForm.has(tag) || !cut.test(tag.tagName)) &&
    !within(tag, /^(?:head|script|style|template|noscript|form|table|iframe|video|audio|select|object|svg)$/))
  const edits: { start: number; end: number; by: string }[] = []
  const takeAway = (tag: Tag) => { const at = tag.sourceCodeLocation; if (at) edits.push({ start: at.startOffset, end: at.endOffset, by: "" }) }
  const scripts = every.filter(tag => tag.tagName === "script" && !inDrawing(tag))
  const script = [...scripts.map(textOf), ...every.flatMap(({ attrs }) => attrs.filter(({ name }) => /^on[a-z]+$/.test(name)).map(({ value }) => value))].join("\n")
  const scriptNames = new Map<string, boolean>()
  const inScript = (name: string) => { if (!scriptNames.has(name)) scriptNames.set(name, new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`).test(script)); return scriptNames.get(name)! }
  const libraries = (scripts.map(tag => value(tag, "src") ?? "").join("\n") + script).toLowerCase()

  // The style sheets.
  const sheet = readCss(""), sheets: Tag[] = []
  for (const tag of every) {
    const at = tag.sourceCodeLocation?.startOffset ?? 0
    if (tag.tagName === "link" && /\bstylesheet\b/i.test(value(tag, "rel") ?? "")) {
      const address = value(tag, "href")?.trim() ?? "", name = packageAt(address)
      // `keepScript` keeps the style of a library beside its script.
      if (name && libraries.includes(name)) continue
      if (isFontHost(address)) fonts.push(https(address))
      else lost.push({ key: "style-file", value: fileOf(address), at })
      takeAway(tag)
    }
    if (tag.tagName !== "style" || inDrawing(tag)) continue
    takeAway(tag)
    const media = value(tag, "media")?.trim(), text = textOf(tag).replace(/<!--|-->/g, "")
    try { sheet.append(readCss(media && media !== "all" ? `@media ${media} {\n${text}\n}` : text)); sheets.push(tag) } catch {
      // `hasOwnCss` has read another style element.
      lost.push({ key: "style", value: "style", at })
    }
  }

  // The names of the paste, and those that Tailwind knows too: such a class would bring its Tailwind look into the block.
  const inPaste = new Set([...body, ...pageTags].flatMap(classesOf)), ids = new Set([...body, ...pageTags].map(tag => value(tag, "id")).filter(Boolean))
  const tags = new Set(every.map(({ tagName }) => tagName)), kept = new Set([...body, ...pageTags].map(({ tagName }) => tagName))
  const defined = new Set<string>(), named = new Set<string>(), variables = new Map<string, string>()
  sheet.walkRules(rule => { if (!inSteps(rule)) for (const { kind, name } of rule.selectors.flatMap(read)) {
    if (kind === "class") defined.add(name)
    if (kind === "tag") named.add(name.toLowerCase())
  } })
  const design = await siteDesign(), names = [...new Set([...inPaste, ...defined])], drawn = design.candidatesToCss(names)
  const known = new Map(names.flatMap((name, i) => drawn[i] && name !== "sr-only" ? [[name, drawn[i]] as const] : []))
  // More than two that the paste does not define are no accident: it has both looks, and those classes stay.
  const isMixed = [...known.keys()].filter(name => !defined.has(name)).length > 2
  const own = new Map([...known.keys()].flatMap(name => inScript(name) || name === "hidden" || (isMixed && !defined.has(name)) ? [] : [[name, `own-${name}`]]))
  const ofSite = new Set([...siteCss(root).matchAll(/(--[a-z][\w-]*)\s*:/gi)].map(([, name]) => name!).concat([...design.theme.entries()].map(([name]) => name)))
  sheet.walkDecls(/^--/, ({ prop }) => { if ((ofSite.has(prop) || prop.startsWith("--tw-")) && !inScript(prop)) variables.set(prop, `--${type}${prop.slice(1)}`) })

  // An icon font draws its sign in an empty tag. That is no styled word, also not between words.
  const isSign = (tag: Tag) => !textOf(tag).trim() && (tag.tagName === "i" ? tag.attrs.length > 0 && !every.some(({ tagName, parentNode }) => parentNode === tag && /^(?:a|button|img|svg)$/.test(tagName)) : inText.test(tag.tagName) && classesOf(tag).some(name => iconFont.test(name)))
  const inSentence = (tag: Tag) => !(tag.tagName === "i" && isSign(tag)) && inText.test(tag.tagName) && (hasWords(tag.parentNode!) || within(tag, /^(?:p|h[1-6]|summary)$/))
  const beside = (tag: Tag) => inside(tag.parentNode!).filter(isTag).filter(({ tagName }) => !inert.test(tagName))
  // Words in a sentence whose look hangs on the name of their tag, such as `h1 span`. A title and a text cannot have that tag, but they can have a
  // highlight, which the site owner sets and removes with its button. So the words are a <mark> for the block, and the rules for their tag reach it.
  // One kind of tag can have it in a paste. Every other one gets the mark of its tag, and "Not copied" names what the block cannot hold.
  const styledWords = new Set<Tag>(), highlights = new Set<Tag>()
  const bodyTag = host ?? { tagName: "body", attrs: [], childNodes: [], parentNode: { childNodes: [] } } as unknown as Tag
  const around = (tag: D.Node | null): Tag[] => isTag(tag) ? [tag, ...around(tag.parentNode)] : host ? [] : [bodyTag]
  const functions = new Map<Token, { inner: Token[]; those: Part[][] }>()
  /** What stands in a `:not()` or another function of a selector, read once. */
  function inFunction(token: Token, tokens: Token[]) {
    const found = functions.get(token)
    if (found) return found
    const i = tokens.indexOf(token)
    const inner = tokens.slice(i + 2, tokens.findIndex((other, at) => at > i && other.text === ")" && !other.deep))
    const read = { inner, those: isChoice.test(token.text) ? (readCss(`${inner.map(({ text }) => text).join("")} {}`).nodes[0] as CssRule).selectors.map(selectorParts) : [] }
    functions.set(token, read)
    return read
  }
  /** Whether a selector can reach a tag. What is not known here, such as a state or a place, counts as yes, and as no when `isSure`.
   * `used` gets the other tags that the selector needs for it. */
  const reaches = (tag: Tag, parts: Part[], isSure = false, used: Tag[] = []): boolean => {
    const { join, tokens } = parts.at(-1)!, before = parts.slice(0, -1)
    const onPage = /^(?:html|body)$/.test(tag.tagName) && tokens.some(token => isPage(token) || isDark(token))
    const isIt = (token: Token): boolean => {
      const { kind, text, name, deep } = token, asked = kind === "attr" && attributeOf(text)
      if (deep || /^[()]$/.test(text)) return true
      if (isPage(token)) return onPage
      if (kind === "tag") return name === "*" || name.toLowerCase() === tag.tagName
      if (kind === "class") return onPage || inScript(name) ? !isSure : classesOf(tag).includes(name)
      if (kind === "id") return onPage ? !isSure : value(tag, "id") === name
      if (asked && !onPage && !inScript(asked.name)) return matches(tag, asked)
      if (text === ":has") used.push(...[...all(tag), ...beside(tag)].filter(one => inFunction(token, tokens).inner.some(({ kind, name }) => kind === "tag" && (name === "*" || name.toLowerCase() === one.tagName))))
      if (!isChoice.test(text)) return !isSure
      const isNot = text === ":not"
      return isNot !== inFunction(token, tokens).those.some(one => reaches(tag, one, isNot ? !isSure : isSure, isNot ? [] : used))
    }
    const near = /[+~]/.test(join) ? beside(tag) : [], hosts = near.length ? near.slice(0, near.indexOf(tag)).slice(join.includes("+") ? -1 : 0) : around(tag.parentNode).slice(0, join === " > " ? 1 : undefined)
    return tokens.every(isIt) && (!before.length || hosts.some(one => hostIs(one, before, isSure, used) && used.push(one)))
  }
  const answers = new Map<Part, Map<Tag, { is: boolean; those: Tag[] }>[]>()
  /** `reaches` for a tag around or beside another one. Every tag in it asks the same, so the answer is kept. */
  function hostIs(tag: Tag, parts: Part[], isSure: boolean, used: Tag[]) {
    const part = parts.at(-1)!, known = answers.get(part) ?? [new Map(), new Map()], those: Tag[] = []
    const answer = known[+isSure]!.get(tag) ?? { is: reaches(tag, parts, isSure, those), those }
    answers.set(part, known)
    known[+isSure]!.set(tag, answer)
    used.push(...answer.those)
    return answer.is
  }
  const above = ({ parent }: CssNode): (CssRule | CssAtRule)[] => parent && parent.type !== "root" ? [parent as CssRule, ...above(parent as CssRule)] : []
  /** The selectors of a rule, with those of the rules around it. */
  const whole = (rule: CssRule): string[] => {
    const host = above(rule).find(one => one.type === "rule"), outer = host && `:is(${whole(host).join(", ")})`
    return outer ? rule.selectors.map(one => one.includes("&") ? one.replaceAll("&", outer) : `${outer} ${one}`) : rule.selectors
  }
  type Said = { name: string; says: string; from: unknown; isSure: boolean }
  const says = ({ prop, value }: CssDeclaration) => ({ name: prop.toLowerCase(), says: value.trim().toLowerCase().replace(/^400$/, "normal").replace(/^700$/, "bold") })
  const rules = new Map<unknown, { ones: CssDeclaration[]; those: { text: string; parts: Part[]; own: string }[]; isAlways: boolean }>()
  sheet.walkDecls(one => {
    if (rules.get(one.parent)?.ones.push(one)) return
    const hosts = above(one), rule = hosts.find(host => host.type === "rule")
    if (rule && !inSteps(rule) && !hosts.some(host => host.type === "atrule" && /^(?:only\s+)?print\b/i.test(host.params))) rules.set(one.parent, { ones: [one], those: whole(rule).map((text, i) => ({ text, parts: selectorParts(text), own: rule.selectors[i]! })), isAlways: hosts.every(host => host.type === "rule" || /^layer$/i.test(host.name)) })
  })
  const inStyle = (style: string): Said[] => { try { return readCss(style).nodes.flatMap(one => one.type === "decl" ? [{ ...says(one), from: undefined, isSure: true }] : []) } catch { return [] } }
  const saidOf = new Map<Tag, Said[]>()
  /** What the paste says of a tag. */
  function said(tag: Tag): Said[] {
    const found = saidOf.get(tag) ?? [...rules].flatMap(([from, { ones, those, isAlways }]) => {
      const its = those.filter(({ text, parts }) => !/::|:(?:before|after)\b/.test(text) && reaches(tag, parts)), isSure = its.some(({ parts }) => reaches(tag, parts, true))
      return its.length ? ones.map(one => ({ ...says(one), from: isAlways && isSure ? undefined : from, isSure })) : []
    }).concat(inStyle(value(tag, "style") ?? ""))
    saidOf.set(tag, found)
    return found
  }
  const readPage = { paste, sheet, styles: sheets, rules, body, every, bodyTag, page, script, reaches, said }
  const { about } = lookIn(readPage)
  // Icons first: a small picture that covers its place is no photo.
  const withPhotos = withIconFields(readPage, tag => inSentence(tag) || within(tag, /^p$/)) ?? withPhotoFields(readPage)
  if (withPhotos) {
    const made = await keepCss(withPhotos, type, root)
    return made.css ? { ...made, css: { ...made.css, asPasted: paste } } : made
  }
  /** Whether a declaration can change the look of a tag: it says something else than the tags around it, or than a browser. */
  function changes(tag: Tag, one: CssDeclaration) {
    const { name, says: now } = says(one), asAround = ({ name, says }: { name: string; says: string }) => /^(?:inherit|unset|currentcolor)$/.test(says) || (name === "font-size" && /^(?:100%|1em)$/.test(says))
    if (noLook.test(name) || (inherited.test(name) && asAround({ name, says: now }))) return false
    if (/^border-(?:style|color)$/.test(name) && one.parent?.some(other => other.type === "decl" && /^border(?:-width)?$/.test(other.prop) && /^0/.test(other.value))) return false
    if (!inherited.test(name)) return !(/^(?:display|opacity|scale)$/.test(name) ? /^(?:inline|1|initial|unset|revert)$/ : name === "vertical-align" ? onLine : noBox).test(now)
    if (/^font(?:-size|-weight)?$/.test(name) && /\d(?:em|%)|(?:small|larg|bold|light)er\b/.test(now)) return true
    for (const host of around(tag.parentNode)) {
      const isAbout = (other: Said) => other.name === name || name.startsWith(`${other.name}-`) || other.name.startsWith(`${name}-`) || (other.name === "font" && name === "line-height")
      const own = said(host).filter(isAbout), found = own.length ? own : inStyle(host.tagName === "a" ? "color: linktext; text-decoration: underline" : looks[host.tagName] ?? "").filter(isAbout)
      if (found.length && !found.every(other => other.isSure && asAround(other))) return !found.every(other => other.isSure && (!other.from || other.from === one.parent) && other.name === name && other.says === now)
    }
    return name.startsWith("--") || !/^(?:normal|none|auto|initial|visible)$/.test(now)
  }
  const isWord = (tag: Tag) => (tag.tagName === "q" || asHighlight.test(tag.tagName)) && inSentence(tag), sentence = body.filter(tag => inText.test(tag.tagName) && inSentence(tag))
  // `apart`: the rule asks how tags stand in each other, and a formatted text can write them in another order. A link always stands around the others.
  const apart = new Set<Tag>(), isStyled = ({ tagName }: Tag) => inText.test(tagName) && tagName !== "a"
  /** The selectors that reach words in a sentence. */
  const forWords = new Set<string>()
  for (const { ones, those } of rules.values()) for (const { text, parts, own } of those) {
    const { join, tokens } = parts.at(-1)!, last = tokens.map(({ text }) => text).join(""), itself = read(last.replace(/:(?:not|has)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, "").replace(/([(,])[^(),]*[\s>+~](?=[^\s>+~(),"']+\s*[),])/g, "$1")), byTag = itself.some(({ kind, name }) => kind === "tag" && name !== "*")
    // The box that a block draws between a tag and its words breaks a `>` in a function, such as `:where(h2 > span)`.
    const hasSign = tokens.some(({ kind, text, deep }) => deep && kind === "comb" && !!text.trim())
    const isDrawn = !/::?(?:before|after)\b/.test(last), byPlace = /[+~]/.test(join) || /:(?:first|last|only|nth(?:-last)?)-(?:child|of)/.test(last)
    // The comparison names a class on the words. A rule for their tag and their class (`span.unit`) needs the mark of the tag beside it.
    const isName = ({ kind }: Token) => /^(?:class|id|attr)$/.test(kind), hasName = byTag && itself.some((one, i) => isName(one) && (!one.deep || itself[i - 1]?.kind === "tag"))
    const isOther = !byTag && itself.some(one => isName(one) || notAtRest.test(one.text))
    for (const tag of /:has\(/.test(text) ? body : sentence) {
      const used: Tag[] = []
      if (!reaches(tag, parts, false, used) || !ones.some(one => isDrawn ? changes(tag, one) : one.prop === "content" && !/^(?:none|normal)$/.test(one.value))) continue
      if (inSentence(tag)) forWords.add(own)
      const isApart = hasName || hasSign || used.some(one => isStyled(one) && inSentence(one) && all(one).includes(tag)) ||
        ((join === " > " || byPlace) && isStyled(tag) && (all(tag).some(one => inText.test(one.tagName)) || (isTag(tag.parentNode) && isStyled(tag.parentNode))))
      for (const one of [...!isOther && inSentence(tag) && (isApart || isWord(tag)) ? [tag] : [], ...[...used, ...byPlace ? beside(tag) : []].filter(isWord)]) { styledWords.add(one); if (isApart) apart.add(one) }
    }
  }
  let highlight: string | undefined
  for (const tag of body) {
    if (!styledWords.has(tag) || !asHighlight.test(tag.tagName) || (highlight ?? tag.tagName) !== tag.tagName || tags.has("mark") || !tag.sourceCodeLocation!.endTag) continue
    let host: D.Node | null = tag.parentNode
    while (isTag(host) && inText.test(host.tagName)) host = host.parentNode
    const near = inside(tag.parentNode!), i = near.indexOf(tag)
    // Words that are the whole text have no sentence, and words with an icon are a field of their own. The label of a link is plain text. Two highlights that touch are one.
    if (!textOf(host!).replace(textOf(tag), "").trim() || all(tag).some(one => /^(?:img|svg)$/.test(one.tagName) || isSign(one)) || within(tag, /^(?:a|button|summary|label)$/) ||
      [near[i - 1], near[i + 1]].some(one => isTag(one) && one.tagName === tag.tagName) || [...highlights].some(one => all(one).includes(tag)) ||
      apart.has(tag) || [tag.tagName, ...tag.attrs.flatMap(({ name, value }) => [name, ...value.split(/\s+/)])].some(name => name && inScript(name))) continue
    highlights.add(tag)
    highlight = tag.tagName
  }

  // Classes for what a selector names and a block does not have: an id, another attribute, a style in the tag.
  const more = new Map<Tag, string[]>(), marks = new Map<string, string>()
  const mark = (tag: Tag, name: string) => { if (!more.get(tag)?.includes(name)) more.set(tag, [...more.get(tag) ?? [], name]) }
  const markOf = (what: string, start = "with") => { const name = marks.get(what) ?? `${start}-${marks.size + 1}`; marks.set(what, name); return name }
  /** The question for an attribute. A script can change its answer, so then it stays one. */
  function attribute(text: string) {
    const asked = attributeOf(text)
    if (!asked || /^(?:href|target|open)$/.test(asked.name) || (asked.name !== "class" && inScript(asked.name))) return text
    const those = [...body, ...pageTags].filter(tag => matches(tag, asked))
    if (!those.length) return
    those.forEach(tag => mark(tag, markOf(text)))
    return `.${markOf(text)}`
  }
  const isAlike = (one?: Tag, two?: Tag) => !!one && !!two && one.tagName === two.tagName && value(one, "class") === value(two, "class")
  // Equal parts beside other parts become a list. Its <ul> is then one more box between them and their host.
  const rows = new Set(body.flatMap(tag => {
    const parts = beside(tag), i = parts.indexOf(tag)
    return !inText.test(tag.tagName) && (isAlike(tag, parts[i - 1]) || isAlike(tag, parts[i + 1])) && parts.some(part => !isAlike(tag, part)) ? [...classesOf(tag), tag.tagName] : []
  }))
  // The site saves the words of a list row and of a quote as a paragraph in it.
  const hasRowsOfText = body.some(tag => tag.tagName === "p" && isTag(tag.parentNode) && /^(?:li|blockquote)$/.test(tag.parentNode.tagName))

  function tagIs(name: string) {
    const tag = name.toLowerCase()
    if (tag === "*") return name
    if (tag === "a") return "a:where(:not(.tag-button))"
    // The lines of a list carry no class.
    if (tag === "option") return tag
    if (drawing.test(tag)) return `${name}:where(:not([data-icon-place] *))`
    // Paragraphs that follow each other are one text. Its box has the mark, and gives them its space.
    const prose = tag === "p" ? `.prose ${hasRowsOfText ? "" : "> "}p:not(.tag-p *)` : tag === highlight ? "mark:not([class])" : inProse[tag] && (inText.test(tag) ? `:is(${inProse[tag]}):not([class])` : `.prose ${inProse[tag]}`)
    return `:not(x):where(.tag-${/^html$/.test(tag) ? "body" : tag}${prose ? `, ${prose}` : ""})`
  }
  /** One selector of the paste, as it stands in the file. Empty: it reaches nothing in the section or its script. */
  function selectors(text: string, isNested: boolean, mode?: string): string[] {
    const parts = selectorParts(text), conditions = mode ? [mode] : []
    let ofPage: Token[] | undefined
    while (!isNested && parts.length) {
      const { tokens } = parts[0]!, isRoot = tokens.some(isPage)
      const dark = tokens.find(token => isDark(token) && !token.deep && !pageTags.some(tag => token.kind === "class" ? classesOf(tag).includes(token.name) : matches(tag, attributeOf(token.text)!)))
      const others = tokens.filter(token => token !== dark && !isPage(token))
      if (!isRoot && !(dark && !others.length)) break
      if (dark) conditions.push(":is(.dark *)")
      // A class that only the script puts on the page itself.
      const set = others.filter(({ kind, name }) => kind === "class" && !inPaste.has(name) && inScript(name))
      if (set.length) conditions.push(`:is(${set.map(({ text }) => text).join("")} *)`)
      if (isRoot || parts.length === 1) ofPage = [...ofPage ?? [], ...others.filter(token => !set.includes(token))]
      parts.shift()
    }
    if (ofPage) parts.unshift({ join: "", tokens: [{ kind: "tag", text: "body", name: "body", deep: false }, ...ofPage] })
    else if (parts[0] && !isNested && conditions.length) parts[0].join = ""
    let isThere = true
    const written = ({ kind, text, name, deep }: Token): string => {
      const needs = (is: boolean) => { if (!is && !deep) isThere = false }
      switch (kind) {
        case "class": needs(inPaste.has(name) || inScript(name)); return own.has(name) ? `.own-${text.slice(1)}` : text
        case "id":
          needs(ids.has(name) || inScript(name))
          for (const tag of [...body, ...pageTags]) if (value(tag, "id") === name) mark(tag, `id-${name}`)
          return `:is(.id-${text.slice(1)}, ${text})`
        case "attr": { const by = attribute(text); needs(!!by); return by ?? ".nowhere" }
        case "tag":
          needs(name === "*" || name === "body" || (drawing.test(name) ? tags : kept).has(name.toLowerCase()) || new RegExp(`(?:<|["'\`])${escaped(name)}\\b`, "i").test(script))
          return tagIs(name)
        default: return text
      }
    }
    const all = parts.reduce<string[]>((before, { join, tokens }, i) => {
      // The block can draw another tag there, so the place among the tags of one type is that among the marks.
      const type = tokens.find(({ kind, deep }) => kind === "tag" && !deep)?.name.toLowerCase(), marked = !!type && type !== highlight && !/^(?:\*|a|html|body)$/.test(type) && !drawing.test(type)
      const isWords = i === parts.length - 1 && (forWords.has(text) || /:not\([a-z]/i.test(text)), box = `:where(${textBox}, .prose p)`, words = tokens.map(token => {
        const place = marked && !token.deep && /^:(first|last)-of-type$/.exec(token.text)?.[1]
        return place ? place === "first" ? `:not(.tag-${type} ~ *)` : `:not(:has(~ .tag-${type}))` : written(token)
      }).join("")
      const part = isWords && (!type || type === "*") ? words.replace(/(?=::|:(?:before|after)\b)|$/, `:not(${box})`) : words
      return before.flatMap(start => [start + join + part, ...(isWords && join === " > " ? [1, 2, 3].map(count => `${start}${` > ${box}`.repeat(count)} > ${part}`) : []), ...(join === " > " && tokens.some(({ kind, name }) => (kind === "class" || kind === "tag") && rows.has(name)) ? [`${start} > :where(ul:not([class])) > ${part}`] : [])])
    }, [conditions.length ? `&${conditions.join("")} ` : ""])
    return isThere ? all : []
  }
  // Paragraphs that follow each other become one text: a box with the mark, a `.prose` in it, and the paragraphs in that. The box has the look
  // and the space around the text. What a paste says of one of the paragraphs, or of the space between them, needs selectors of its own.
  const hasTexts = body.some(tag => { const parts = beside(tag), next = parts[parts.indexOf(tag) + 1]; return tag.tagName === "p" && next?.tagName === "p" })
  const isParagraph = (part: Token[]) => part.some(({ kind, name, deep }) => !deep && (kind === "tag" ? name.toLowerCase() === "p" : kind === "class" && body.some(tag => tag.tagName === "p" && classesOf(tag).includes(name))))
  const endOf = (text: string) => { const last = lastOf(text); return isParagraph(last) ? last.find(({ text, deep }) => !deep && atEnd.test(text))?.text.slice(1).split("-")[0] : undefined }
  /** The selector without its words about the place, when it speaks of the space between paragraphs. */
  function between(text: string) {
    const beside = /^([^]*?)([^\s>+~()]+)\s*[+~]\s*([^\s>+~()]+)$/.exec(text), alone = beside ? beside[1]! + beside[3]! : text.replace(notAtEnd, "")
    return alone !== text && isParagraph(lastOf(alone)) && (!beside || isParagraph(read(beside[2]!))) ? alone : undefined
  }
  let hasEnds = false
  if (hasTexts) sheet.walkRules(rule => { if (!inSteps(rule) && rule.selectors.some(endOf) && rule.some(isMargin)) hasEnds = true })
  function texts(rule: CssRule, isNested: boolean, mode?: string) {
    const margins = rule.clone(), others = rule.clone(), those = rule.selectors
    margins.each(one => { if (!isMargin(one)) one.remove() })
    others.each(one => { if (isMargin(one)) one.remove() })
    const apart = margins.nodes.length ? [...new Set(those.flatMap(one => {
      const alone = between(one) ?? (hasEnds && !endOf(one) && isParagraph(lastOf(one)) ? one : undefined)
      return alone ? selectors(alone, isNested, mode).map(box => `${box} > .prose`) : []
    }))] : []
    if (apart.length) { margins.selector = apart.join(", "); rule.after(margins) }
    if (!others.nodes.length || !those.some(endOf)) return
    others.selector = those.flatMap(one => selectors(one, isNested, mode).flatMap(box => endOf(one) ? [`${box}:not(:has(> .prose > p + p))`, `${box} > .prose > p:${endOf(one)}-child`] : [box])).join(", ")
    rule.each(one => { if (!isMargin(one)) one.remove() })
    rule.after(others)
    return others
  }
  /** Whether the last part of a selector is a pasted icon. */
  const drawsIcon = (text: string) => lastOf(text).some(({ kind, name }) => kind === "tag" ? name === "svg" : kind === "class" && body.some(tag => tag.tagName === "svg" && classesOf(tag).includes(name)))

  let rem = 1
  const steps = new Map<string, string>()
  sheet.walkAtRules(/keyframes$/i, ({ params }) => { if (!inScript(params)) steps.set(params, `${type}-${params}`) })
  for (const rule of sheet.nodes) if (rule.type === "rule" && rule.selectors.some(one => /^(?:html|:root)$/.test(one))) for (const one of rule.nodes) if (one.type === "decl" && one.prop === "font-size") {
    const [, size, unit] = /^([\d.]+)(px|%|rem|em)$/.exec(one.value) ?? []
    if (size) rem = Number(size) / (unit === "%" ? 100 : unit === "px" ? 16 : 1)
  }
  function declaration(one: CssDeclaration, at = Infinity) {
    // `*zoom` was for Internet Explorer. It would stop the build.
    if (/[*_]/.test(one.raws.before ?? "")) { one.remove(); return }
    one.prop = variables.get(one.prop) ?? one.prop
    one.value = one.value.replace(/var\(\s*(--[\w-]+)/g, (text, name: string) => variables.has(name) ? `var(${variables.get(name)}` : text)
    if (rem !== 1) one.value = one.value.replace(/(?<![\w#.-])(-?[\d.]+)rem\b/g, (_, size: string) => `${+(Number(size) * rem).toFixed(5)}rem`)
    if (/^(?:-webkit-)?animation(?:-name)?$/.test(one.prop)) one.value = one.value.replace(new RegExp(word, "g"), name => steps.get(name) ?? name)
    if (one.prop === "position" && /^(?:fixed|(?:-webkit-)?sticky)$/.test(one.value)) { lost.push({ key: "fixed-part", at }); one.remove(); return }
    const files = filesIn(one.value).map(({ address }) => address)
    if (!files.length) return
    files.filter(Boolean).forEach(file => lost.push({ key: "picture-file", value: fileOf(file), at }))
    // The colour beside the picture stays.
    if (/^(?:background|background-image|list-style|list-style-image|mask|mask-image|-webkit-mask|-webkit-mask-image)$/.test(one.prop) && !/image-set\(/i.test(one.value)) one.value = withoutFiles(one.value, "none")
    else one.remove()
  }
  // `html, body { height: 100% }`: a part of the page with `height: 50%` is half a window high. The block is as high as its content, so that part
  // says it in the height of the window. Every part inside it measures from that part, as before.
  const heightOf = (tag: RegExp) => {
    let height = ""
    for (const rule of sheet.nodes) if (rule.type === "rule" && rule.selectors.some(one => tag.test(one))) rule.each(one => { if (one.type === "decl" && /^(?:height|block-size)$/.test(one.prop)) height = one.value })
    return Number(/^(\d*\.?\d+)(?:%|[sld]?vh)$/.exec(height)?.[1] ?? 0)
  }
  const pageHeight = heightOf(/^(?:html|:root)$/i) * heightOf(/^body$/i) / 100
  const isOfPage = (one: CssNode): one is CssDeclaration => pageHeight > 0 && one.type === "decl" && /^(?:m(?:in|ax)-)?(?:height|block-size)$/.test(one.prop) && one.value.includes("%")
  const inWindow = (one: CssDeclaration) => { one.value = one.value.replace(/(\d*\.?\d+)%/g, (_, size: string) => `${+(Number(size) * pageHeight / 100).toFixed(3)}vh`) }
  function heights(rule: CssRule, isNested: boolean, mode?: string) {
    const those = rule.selectors.filter(one => !/::|:(?:before|after)\b/.test(one) && !lastOf(one).some(isPage) && !isInPart(one)).flatMap(one => selectors(one, isNested, mode))
    // A part that lies on the page takes no place there, and a block cuts it at its end.
    if (!those.length || !rule.some(isOfPage) || rule.some(one => one.type === "decl" && one.prop === "position" && /^(?:absolute|fixed)$/.test(one.value))) return []
    const part = rule.clone({ selector: those.map(one => `${one}:where(.tag-body > *, .tag-body > :where(ul:not([class])) > *)`).join(", ") })
    part.each(one => { if (isOfPage(one)) inWindow(one); else one.remove() })
    rule.after(part)
    return [part]
  }
  const top: CssNode[] = []
  function walk(host: CssRoot | CssRule | CssAtRule, isNested = false, mode?: string) {
    for (const node of [...host.nodes ?? []]) {
      if (node.type === "decl") declaration(node)
      if (node.type === "rule") {
        if (node.selectors.every(one => /^(?:html|:root)$/.test(one))) node.walkDecls("font-size", size => { size.remove() })
        // On a page that is about its window. The section only cuts what is too wide.
        if (node.selectors.every(one => { const last = lastOf(one); return last.some(isPage) && last.length === 1 })) node.walkDecls(/^overflow(?:-[xy])?$/, one => { if (/hidden/.test(one.value)) one.value = one.value.replace(/hidden/g, "clip"); else one.remove() })
        const icon = node.selectors.some(drawsIcon), found = [...new Set(node.selectors.flatMap(one => selectors(one, isNested, mode)))]
        if (!found.length) { node.remove(); continue }
        const inScreen = heights(node, isNested, mode), split = hasTexts ? texts(node, isNested, mode) : undefined
        node.selector = found.join(", ")
        // An icon of this site takes its colour from the text.
        if (icon) node.each(one => { if (one.type === "decl" && /^(?:fill|stroke)$/.test(one.prop) && !/^(?:none|currentcolor|transparent)$/i.test(one.value) && !node.some(other => other.type === "decl" && other.prop === "color")) one.cloneAfter({ prop: "color" }) })
        for (const one of [node, ...inScreen, ...split ? [split] : []]) { walk(one, true); if (!one.nodes.length) one.remove() }
      }
      if (node.type !== "atrule") continue
      const name = node.name.toLowerCase()
      if (name === "import") {
        const [, one, two, three] = /^(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))/.exec(node.params) ?? [], address = one ?? two ?? three ?? ""
        if (isFontHost(address)) fonts.push(https(address))
        else lost.push({ key: "style-file", value: fileOf(address), at: Infinity })
        node.remove()
      } else if (name === "font-face") {
        node.walkDecls("font-family", ({ value }) => { lost.push({ key: "font-file", value: value.replace(/^["']|["']$/g, ""), at: Infinity }) })
        node.remove()
      } else if (/keyframes$/.test(name) || /^(?:property|counter-style|font-feature-values|font-palette-values)$/.test(name)) {
        node.params = steps.get(node.params) ?? variables.get(node.params) ?? node.params
        node.walkDecls(one => declaration(one))
        top.push(node.clone())
        node.remove()
      } else if (name === "layer" && !node.nodes) { top.unshift(node.clone()); node.remove() }
      else if (/^(?:media|supports|container|layer|scope|starting-style)$/.test(name) && node.nodes) {
        // The site has a switch for dark. It counts, and not the setting of the device.
        const asked = /(?:\s+and\s+)?\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)(?:\s+and\s+)?/i.exec(name === "media" ? node.params : "")
        walk(node, isNested, asked ? asked[1]!.toLowerCase() === "dark" ? ":where(.dark *)" : ":where(:not(.dark *))" : mode)
        const rest = asked && node.params.replace(asked[0], asked[0].match(/\band\b/gi)?.length === 2 ? " and " : "").replace(/^(?:only\s+)?(?:screen|all)$/i, "").trim()
        if (!node.nodes.length) node.remove()
        else if (rest === "") node.replaceWith(node.nodes)
        else if (rest) node.params = rest
      } else {
        // Such as @apply and @include: a tool made CSS of it before.
        if (!/^(?:charset|namespace|page)$/.test(name)) lost.push({ key: "style", value: `@${node.name}`, at: Infinity })
        node.remove()
      }
    }
  }
  walk(sheet)
  // A style in the tag. Rows that differ in it stay one list, so theirs is left to `withClasses`.
  const styled = readCss("")
  for (const tag of body) {
    const style = value(tag, "style")?.trim(), at = tag.sourceCodeLocation!
    if (!style || !at.attrs?.style || beside(tag).some(other => isAlike(tag, other) && value(other, "style")?.trim() !== style)) continue
    try {
      const rule = readCss(`.${markOf(`style ${style}`)} {}`), { nodes } = readCss(style)
      const [first] = rule.nodes
      if (first?.type !== "rule") continue
      first.append(nodes)
      if (tag.parentNode === (host ?? page)) first.each(one => { if (isOfPage(one)) inWindow(one) })
      first.walkDecls(one => declaration(one, at.startOffset))
      mark(tag, markOf(`style ${style}`))
      edits.push({ start: at.attrs.style.startOffset, end: at.attrs.style.endOffset, by: "" })
      if (first.nodes.length && !styled.some(one => one.type === "rule" && one.selector === first.selector)) styled.append(first)
    } catch {
      // It stays where it is, and is reported there.
    }
  }

  // The tags get their marks.
  const looksOf = new Set<string>()
  const sizes = readCss("")
  for (const tag of body) {
    const { tagName } = tag, at = tag.sourceCodeLocation!, open = at.startTag ?? at, before = classesOf(tag), marksOf = more.get(tag) ?? []
    if (tagName === "svg") {
      marksOf.push(...sizeOf(tag))
      paintIn(tag)
    }
    const now = tagName === "picture" ? "span" : highlights.has(tag) ? "mark" : undefined
    if (now) for (const { startOffset, endOffset } of [open, at.endTag!]) { const end = paste.slice(startOffset, endOffset).toLowerCase().indexOf(tagName) + startOffset + tagName.length; edits.push({ start: end - tagName.length, end, by: now }) }
    if (tagName === "picture") {
      inside(tag).filter(isTag).filter(({ tagName }) => tagName === "source").forEach(takeAway)
    }
    if (tagName !== "a" && (styledWords.has(tag) ? !highlights.has(tag) : !inSentence(tag) && (named.has(tagName) || looks[tagName] || (!before.length && !marksOf.length && !inText.test(tagName)))) && !(tagName === "i" && textOf(tag).trim())) {
      marksOf.unshift(`tag-${tagName}`)
      looksOf.add(tagName)
    }
    if (tagName === "i" && styledWords.has(tag)) marksOf.push(markOf("i"))
    if (tagName !== "i" && isSign(tag)) { marksOf.unshift("tag-sign"); looksOf.add("sign") }
    const list = [...marksOf, ...before.map(name => own.get(name) ?? name)].join(" ")
    if (list === before.join(" ")) continue
    const place = open.startOffset + 1 + tagName.length, attr = at.attrs?.class
    edits.push(attr ? { start: attr.startOffset, end: attr.endOffset, by: `class=${quoted(list)}` } : { start: place, end: place, by: ` class=${quoted(list)}` })
  }
  /** The file of an icon knows no CSS, so the paint that the CSS gives its shapes becomes their attributes. A paint that is not the same everywhere,
   * or another look of a shape, gets the sign that the drawing in the paste is another one. A look under the pointer is left out. */
  function paintIn(svg: Tag) {
    const open = svg.sourceCodeLocation!.startTag
    if (!open || !svg.sourceCodeLocation!.endTag) return
    let isOther = false
    /** Undefined: the CSS says nothing. */
    const paintFor = (tag: Tag, name: string): string | undefined => {
      const list = about(tag, new RegExp(`^${name}$`, "i")).filter(({ one }) => !(one.parent?.type === "rule" && one.parent.selectors.every(text => /:(?:hover|focus|active)/.test(text))))
      const best = winner(list), says = best?.one.value.trim()
      if (says === undefined) return
      if (list.some(({ isAlways }) => !isAlways) || !/^[\w#.%(), +-]+$/.test(says) || /var\(|^(?:inherit|initial|unset|revert)/i.test(says)) isOther = true
      return says
    }
    for (const tag of [svg, ...all(svg)]) {
      const { startTag, attrs } = tag.sourceCodeLocation ?? {}
      if (!startTag) continue
      if (tag !== svg) isOther ||= said(tag).some(({ name, says }) => /^(?:transform|rotate|scale|translate|animation(?:-name)?|color|d|c[xy]|r[xy]?|x|y|clip-path|mask|filter|mix-blend-mode|paint-order|marker(?:-.+)?|vector-effect)$/.test(name) && !/^(?:none|initial|currentcolor)$/.test(says))
      // A shape without a class has its size from its attributes, and only a rect takes one from the CSS.
      if (tag.tagName === "rect") isOther ||= said(tag).some(({ name }) => /^(?:width|height)$/.test(name))
      const painted = new Set<string | undefined>()
      for (const name of paints) {
        // Whether the svg shows, and how much, stays in the CSS of the block.
        if (tag === svg && ofSight.test(name)) continue
        const says = paintFor(tag, name) ?? (tag === svg && value(tag, name) === undefined
          ? around(tag.parentNode).map(one => paintFor(one, name)).find(says => says !== undefined) : undefined)
        if (says === undefined || isOther) continue
        painted.add(name)
        const at = attrs?.[name], place = startTag.startOffset + 1 + tag.tagName.length
        edits.push(at ? { start: at.startOffset, end: at.endOffset, by: `${name}=${quoted(says)}` } : { start: place, end: place, by: ` ${name}=${quoted(says)}` })
      }
      const left = classesOf(tag).filter(name => !defined.has(name) && design.candidatesToCss([name])[0]), at = attrs?.class
      // The class of Tailwind would win over the paint that the CSS gives, and nobody can say here which one the page shows.
      isOther ||= left.some(name => painted.has(paintOfClass(name)))
      // Their classes and styles are read now.
      if (tag === svg) continue
      if (at && left.length < classesOf(tag).length) edits.push({ start: at.startOffset, end: at.endOffset, by: left.length ? `class=${quoted(left.join(" "))}` : "" })
    }
    if (isOther) edits.push({ start: open.endOffset, end: open.endOffset, by: changedSign })
  }
  /** The size that a drawing has without CSS. An attribute would become a class, and that wins over the pasted CSS. */
  function sizeOf(tag: Tag): string[] {
    const [width, height] = ["width", "height"].map(name => /^\s*([\d.]+)(px|em|rem|%)?\s*$/.exec(value(tag, name) ?? "")).map(found => found && `${found[1]}${found[2] ?? "px"}`)
    const [, , wide, high] = (value(tag, "viewbox") ?? value(tag, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number)
    const text = [width && `width: ${width};`, height && `height: ${height};`, wide && high && `aspect-ratio: ${wide} / ${high};`].filter(Boolean).join(" ")
    for (const name of ["width", "height"]) { const at = tag.sourceCodeLocation!.attrs?.[name]; if (at) edits.push({ start: at.startOffset, end: at.endOffset, by: "" }) }
    if (!text) return []
    const name = markOf(`size ${text}`, width || height ? undefined : "with-ratio")
    if (!sizes.toString().includes(`.${name} `)) sizes.append(readCss(`.${name} { ${text} }`))
    return [name]
  }
  const pageMarks = pageTags.flatMap(tag => [...more.get(tag) ?? [], ...classesOf(tag).map(name => own.get(name) ?? name)]), pageStyle = host && value(host, "style")
  const starts = host?.sourceCodeLocation?.startTag?.endOffset ?? 0, ends = host?.sourceCodeLocation?.endTag?.startOffset ?? paste.length
  edits.push({ start: starts, end: starts, by: `<section class=${quoted(["tag-body", ...new Set(pageMarks)].join(" "))}${pageStyle ? ` style=${quoted(pageStyle)}` : ""}>\n` }, { start: ends, end: ends, by: "\n</section>" })
  let text = paste
  for (const { start, end, by } of edits.map((edit, i) => ({ ...edit, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i)) text = text.slice(0, start) + by + text.slice(end)

  // The file.
  if (!canBeBuilt(sheet.toString())) prune(sheet)
  function prune(host: CssRoot | CssRule | CssAtRule) {
    for (const node of [...host.nodes ?? []]) {
      if (node.type === "comment" || canBeBuilt(`a { ${node.toString()} }`)) continue
      if (node.type !== "decl") prune(node)
      if (node.type !== "decl" && node.nodes?.length && canBeBuilt(`a { ${node.toString()} }`)) continue
      lost.push({ key: "style", value: node.type === "decl" ? node.prop : node.type === "rule" ? node.selector : `@${node.name}`, at: Infinity })
      node.remove()
    }
  }
  const first = sheet.clone()
  first.walkComments(one => { one.remove() })
  first.walkDecls(one => { if (one.important) one.important = false; else one.remove() })
  sheet.walkDecls(one => { if (one.important) one.remove() })
  for (const one of [first, sheet]) for (let before = ""; before !== one.toString();) {
    before = one.toString()
    one.walk(node => { if ("nodes" in node && node.nodes && !node.nodes.length) node.remove() })
  }
  const block = `[data-block="${type}"]`
  // A text without a colour is black in a browser, and on this site it has the colour of the site: white on a dark site, also on a pasted pale ground.
  // So a pasted ground gives the nearest pasted text colour, or else that of a browser.
  const onGround = readCss("")
  for (const one of [sheet, styled, first]) {
    const says = one.clone()
    says.walkComments(one => { one.remove() })
    says.walkDecls(one => {
      if (one.prop === "color") one.replaceWith(one.clone({ prop: "--pasted-text", value: "currentcolor" }))
      else if (/^background(?:-color|-image)?$/.test(one.prop) && isGround(one.value) || isBehind(one)) one.replaceWith(one.clone({ prop: "color", value: "var(--pasted-text)" }), one.clone({ prop: "color-scheme", value: "light" }))
      else one.remove()
    })
    for (let before = ""; before !== says.toString();) { before = says.toString(); says.walk(node => { if ("nodes" in node && node.nodes && !node.nodes.length) node.remove() }) }
    onGround.append(says.nodes)
  }
  const hasGround = onGround.toString().includes("var(--pasted-text)")
  const layer = (name: string, css: string) => css.trim() && `@layer ${name} {\n${indented(css)}\n}`
  const inBlock = (css: CssRoot) => css.nodes.length ? `:where(${block}) {\n${indented(css.toString())}\n}` : ""
  const quiet = [...known].filter(([name]) => inScript(name) && defined.has(name)).map(([name, css]) => {
    const props = new Set<string>()
    readCss(css).walkDecls(({ prop }) => { if (!prop.startsWith("--")) props.add(prop) })
    return `${block} .${name.replace(/[^\w-]/g, "\\$&")} { ${[...props].map(prop => `${prop}: revert-layer;`).join(" ")} }`
  })
  const layers = [
    layer("browser", `:where(${block} .tag-body) {\n${indented([
      `&, :where(:not(img, svg, svg *)), &::before, &::after, :where(*)::before, :where(*)::after { all: revert; }`,
      `& { line-height: normal; }`,
      `:where(img, svg) { display: revert; vertical-align: revert; }`,
      `:where(h1, h2, h3, h4, h5, h6, p, ul, ol, li, dl, dd, blockquote, figure, pre):where(:not(.prose *)) { display: block; margin: 0; padding: 0; font: inherit; }`,
      `:where(ul, ol):where(:not(.prose *)) { list-style: none; }`,
      `/* A list that the paste did not have adds no box. */\n:where(ul:not([class], .prose *)) { display: contents; }`,
      ...Object.keys(looks).filter(tag => looksOf.has(tag)).map(tag => `:where(.tag-${tag}) { ${looks[tag]} }`),
      // The browser draws the button of a choice and a tick box itself.
      ...([["radio", "3px 3px 0 5px"], ["checkbox", "3px 3px 3px 4px"]] as const).filter(([type]) => looksOf.has("input") && body.some(tag => tag.tagName === "input" && (value(tag, "type") ?? "").toLowerCase() === type))
        .map(([type, margin]) => `:where(.tag-input[type="${type}"]) { box-sizing: border-box; margin: ${margin}; padding: 0; border: 0; background: none; }`),
      ...(looksOf.has("p") ? [`/* Paragraphs of one text have the space of its box. */\n:where(.tag-p > .prose) { display: contents; margin: inherit; }\n:where(.tag-p > .prose > p) { margin: inherit; }\n:where(.tag-p > .prose > p:first-child) { margin-top: 0; }\n:where(.tag-p > .prose > p:last-child) { margin-bottom: 0; }`] : []),
      ...(highlight ? [`/* A highlight here is the <${highlight}> of the paste. */\n:where(mark:not([class])) { ${`background: none; color: inherit; ${looks[highlight] ?? ""}`.trim()} }`] : []),
      ...(hasRowsOfText ? [] : [":where(.prose :is(li, blockquote) > p) { margin: 0; }"]),
      ...sizes.nodes.map(node => node.type === "rule" ? `:where(${node.selector}) { ${node.nodes.map(one => `${one.toString()};`).join(" ")} }` : ""),
    ].join("\n"))}\n}`),
    layer("ground", hasGround ? `:where(${block}) {\n${indented(`:where(.tag-body) { --pasted-text: canvastext; }\n:where(a) { --pasted-text: linktext; }\n:where(.tag-button) { --pasted-text: buttontext; }\n:where(${highlight ? "" : "mark, "}.tag-mark) { --pasted-text: black; }\n${onGround.toString()}`)}\n}` : ""),
    layer("own", [...top.filter(node => node.type === "atrule" && node.name === "layer").map(node => `${node.toString()};`), inBlock(sheet),
      ...top.filter(node => !(node.type === "atrule" && node.name === "layer")).map(node => node.toString().trim())].filter(Boolean).join("\n")),
    layer("inline", inBlock(styled)),
    layer("first", inBlock(first)),
  ].filter(Boolean)
  const source = `/* The CSS of this section, as it was pasted. A class that the Block editor puts on a tag normally wins over this file.
 * In a text with formatted paragraphs, the size of the paragraphs can stay: change it here.
 * Where the paste says "h2", this file says ":not(x):where(.tag-h2)": it has the same weight and also finds the title when the block draws an h3.
 * ".tag-body" is the page of the paste. "own" has your rules, "first" those with !important, "browser" the look without any CSS,
 * "ground" the text colour on a background of the paste, where the paste gives none. */
@layer site-pasted {
  @layer browser, ground, own, inline, first;
${indented(layers.join("\n\n"))}
}

/* Here only this file counts: names that the script needs and Tailwind knows too, pictures, icons and formatted texts. */
@layer utilities {
${indented([...quiet,
    // The classes that the site itself puts on a picture and an icon. One of the Block editor takes their place.
    `${block} .tag-img.h-auto { height: revert-layer; }`,
    `${block} .tag-img.max-w-full { max-width: revert-layer; }`,
    `${block} :is(.tag-svg, .tag-i, .tag-sign).block { display: revert-layer; }`,
    ...(looksOf.has("i") || looksOf.has("sign") ? [`${block} ${looksOf.has("sign") ? ":is(.tag-i, .tag-sign)" : ".tag-i"}${paste.includes("css-icon") ? ":not(.css-icon)" : ""} > * { display: inline-block; width: 1em; height: 1em; vertical-align: top; }`] : []),
    `:where(${block}) div.prose:not(x), :where(${block}) div.prose :not(x), :where(${block}) div.prose :not(x)::before, :where(${block}) div.prose :not(x)::after,\n:where(${block}) [class*="[&_a]"] a:not(x), :where(${block}) [class*="[&_a]"] a:not(x):hover { all: revert-layer; }`,
    `:where(${block}) div.prose :not(x)::marker { color: revert-layer; }`,
  ].join("\n"))}
}
`
  return { paste: text.trim(), css: { source, fonts: [...new Set(fonts)], asPasted: paste }, lost }
}
/** What `withPhotoFields` says of a part with a photo: that photo is its ground. */
const isBehind = ({ prop, parent }: CssDeclaration) => prop === "isolation" && parent?.type === "rule" && /\.photo-\d+-place|\.tag-body/.test((parent as CssRule).selector)
/** Whether a background hides what is behind it: more than `none`, and more than a thin tint. */
const isGround = (value: string) => /gradient\(|var\(/i.test(value) ||
  !/(?:,|\/)\s*(?:0|0?\.[0-4]\d*|[0-4]?\d%)\s*\)/.test(value) && !!value.replace(/\b(?:none|transparent|inherit|initial|unset|revert|revert-layer|no-repeat|repeat(?:-[xy])?|center|top|left|right|bottom|cover|contain|fixed|scroll|local)\b|[\d.]+(?:px|%|r?em|v[wh])?|[\s/,]/gi, "")
const indented = (css: string) => css.replace(/\n\s*\n+/g, "\n").trim().replace(/^(?=.)/gm, "  ")
const lastOf = (selector: string) => { const parts = read(selector); return parts.slice(parts.findLastIndex(({ kind, deep }) => kind === "comb" && !deep) + 1) }
/** Whether a selector speaks of something inside a part of the page. */
const isInPart = (selector: string) => { const parts = read(selector), i = parts.findLastIndex(({ kind, text, deep }) => kind === "comb" && !deep && !/[+~]/.test(text)); return i > 0 && !parts.slice(0, i).some(isPage) }
const atEnd = /^:(?:first|last)-(?:child|of-type)$/, notAtEnd = /:not\(\s*:(?:first|last)-(?:child|of-type)\s*\)/g
const isMargin = (one: CssNode) => one.type === "decl" && /^margin(?:-|$)/.test(one.prop)
const inSteps = (rule: CssRule) => rule.parent?.type === "atrule" && /keyframes$/i.test((rule.parent as CssAtRule).name)

/** What a copy keeps as it is written: a comment, an escaped sign, an address (it can name a file) and a string that is no animation. */
const asWritten = String.raw`/\*[^]*?\*/|\\[^]|(?<![\w-])[uU][rR][lL]\(\s*(?:(?:${cssString})\s*|(?:[^"'()\\]|\\[^])*)\)|${cssString}`
/** The CSS of the block `from` for its copy `to`, with its own names for the variables and the animations. */
export function cssForCopy(css: string, from: string, to: string) {
  const own = `${escaped(from)}-`, steps = [...css.matchAll(new RegExp(`@(?:-webkit-)?keyframes\\s+["']?${own}([\\w-]+)`, "g"))].map(([, name]) => name!)
  const step = `${own}(?:${steps.map(escaped).join("|") || "(?!)"})`
  // CSS lets the name of an animation stand in quotes.
  const names = new RegExp(`(["'])${step}\\1|${asWritten}|(?<![\\w-])(--(?=${own}[\\w-])|(?=${step}(?![\\w-])))${own}`, "g")
  return css.replaceAll(`[data-block="${from}"]`, `[data-block="${to}"]`).replace(names, (text, quote?: string, start?: string) => (quote ?? start) === undefined ? text : text.replace(from, to))
}

type Asked = { name: string; test: string; value: string }
function attributeOf(text: string): Asked | undefined {
  const [, name, test = "", one, two, three = ""] = /^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]*))\s*[is]?\s*)?\]$/.exec(text) ?? []
  return name ? { name: name.toLowerCase(), test, value: one ?? two ?? three } : undefined
}
function matches(tag: Tag, { name, test, value: asked }: Asked) {
  const has = value(tag, name)
  if (has === undefined) return false
  switch (test) {
    case "": return true
    case "=": return has === asked
    case "~=": return has.split(/\s+/).includes(asked)
    case "|=": return has === asked || has.startsWith(`${asked}-`)
    case "^=": return !!asked && has.startsWith(asked)
    case "$=": return !!asked && has.endsWith(asked)
    default: return !!asked && has.includes(asked)
  }
}
