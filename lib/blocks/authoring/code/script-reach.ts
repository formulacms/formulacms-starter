import { parse, type DefaultTreeAdapterTypes as D } from "parse5"
import ts from "typescript"

type Tag = D.Element
/** One part of a selector: a tag, and attributes with how they compare. `child`: it stands directly in the part before it. */
type Step = { tag?: string; asks: { name: string; how: string; text?: string }[]; child: boolean }
/** `all`: every tag that fits counts, not only the first. `within`: the call is on another thing than the document. */
type Call = { selector: string; all: boolean; within: boolean }

const isTag = (node: D.Node | null | undefined): node is Tag => !!node && "tagName" in node
const tagsIn = (node: D.ParentNode): Tag[] => node.childNodes.filter(isTag).flatMap(tag => [tag, ...tagsIn(tag)])
const hosts = ({ parentNode: host }: Tag, all: Tag[] = []): Tag[] => isTag(host) ? (all.push(host), hosts(host, all)) : all
const value = ({ attrs }: Tag, name: string) => attrs.find(attr => attr.name === name)?.value

const brackets = String.raw`\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|\((?:[^()]|\([^()]*\))*\)|\\.`
const word = String.raw`(?:[\w-]|[^\0-\x7f]|\\.)+`
const choices = new RegExp(`(?:${brackets}|[^,])+`, "g")
const compounds = new RegExp(String.raw`([\s>+~]*)((?:${brackets}|[^\s>+~])+)`, "g")
const parts = new RegExp(String.raw`::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?|([.#]?)(${word}|\*)|\[\s*(${word})\s*(?:([~|^$*]?)=\s*("[^"]*"|'[^']*'|[^\]\s]+)\s*[is]?\s*)?\]`, "gi")
const plain = (text: string) => text.replace(/^(["'])([^]*)\1$/, "$2").replace(/\\(.)/g, "$1")
const fits: Record<string, (own: string, text: string) => boolean> = {
  "": (own, text) => own === text, "~": (own, text) => own.split(/\s+/).includes(text), "|": (own, text) => own === text || own.startsWith(`${text}-`),
  "^": (own, text) => own.startsWith(text), "$": (own, text) => own.endsWith(text), "*": (own, text) => own.includes(text),
}

/** The parts of one selector without a comma. With a part that is not known here, such as `:has()`, only its last tag counts, without that part. */
function stepsOf(selector: string): Step[] {
  let known = true
  const steps = [...selector.trim().matchAll(compounds)].map(([, before = "", compound = ""], i): Step => {
    const found = [...compound.matchAll(parts)], sign = before.trim()
    known &&= found.every(([all]) => !all.startsWith(":")) && found.map(([all]) => all).join("") === compound && (sign === "" || (sign === ">" && i > 0))
    return {
      child: sign === ">", tag: found.find(([, sign, name]) => name && !sign)?.[2]?.toLowerCase(),
      asks: found.flatMap(([, sign, name, attribute, how = "", text]) => sign ? [{ name: sign === "#" ? "id" : "class", how: sign === "#" ? "" : "~", text: plain(name!) }]
        : attribute ? [{ name: plain(attribute).toLowerCase(), how, ...(text !== undefined && { text: plain(text) }) }] : []),
    }
  })
  return (known ? steps : steps.slice(-1)).filter(({ tag, asks }) => tag || asks.length)
}
/** How much work one paste may cost: comparisons, and letters of selectors. The most in 5,458 library files is 3,141. */
const workLimit = 400_000
type Spend = (amount: number) => void

function matches(tag: Tag, steps: Step[], spend: Spend): boolean {
  spend(1)
  const last = steps.at(-1), before = steps.slice(0, -1)
  return !!last && (!last.tag || last.tag === "*" || last.tag === tag.tagName) &&
    last.asks.every(({ name, how, text }) => { const own = value(tag, name); return own !== undefined && (text === undefined || fits[how]!(own, text)) }) &&
    (!before.length || (last.child ? hosts(tag).slice(0, 1) : hosts(tag)).some(host => matches(host, before, spend)))
}

/** The longest selector in 5,458 library files has 37 characters. A longer text than this is no real one. */
const longest = 500
const readers = /^(?:querySelector(?:All)?|closest|matches|getElement(?:ById|sByClassName|sByTagName))$/
const escaped = (text: string) => text.replace(/[^\w-]/g, "\\$&")
/** The selectors that a script gives to the page. The script is only read, never run. */
function callsIn(script: string): Call[] {
  if (!/querySelector|closest|matches|getElement|dataset/.test(script)) return []
  const calls: Call[] = []
  const nodes: ts.Node[] = [ts.createSourceFile("script.js", script, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }, false, ts.ScriptKind.JS)]
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    ts.forEachChild(node, child => void nodes.push(child))
    // `dataset.copyTarget` is the attribute `data-copy-target`.
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "dataset")
      calls.push({ selector: `[data-${escaped(node.name.text.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`))}]`, all: true, within: true })
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) continue
    const { name: { text: name }, expression: on } = node.expression, [given] = node.arguments
    if (!readers.test(name) || !given || !ts.isStringLiteralLike(given) || given.text.length > longest) continue
    const selector = name === "getElementById" ? `#${escaped(given.text)}`
      : name === "getElementsByClassName" ? given.text.trim().split(/\s+/).map(name => `.${escaped(name)}`).join("") : given.text
    const within = !(ts.isIdentifier(on) && on.text === "document")
    // With a part that is not known here, the first tag that fits is not certain.
    calls.push({ selector, all: within || selector.includes(":") || !/^(?:querySelector|getElementById)$/.test(name), within })
  }
  return [...new Map(calls.map(call => [JSON.stringify(call), call])).values()]
}

/** Every tag of the page that a script of it reaches. */
function reachedTags(page: Tag[], spend: Spend): Set<Tag> {
  const reached = new Set<Tag>()
  for (const script of page) {
    if (script.tagName !== "script" || value(script, "src") !== undefined || !/^\s*(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)?\s*$/i.test(value(script, "type") ?? "")) continue
    const calls = callsIn(script.childNodes.map(node => "value" in node ? node.value : "").join(""))
    /** How many selectors of the script fit a tag. */
    const times = new Map<Tag, number>()
    const found = new Map([...new Set(calls.map(({ selector }) => selector))].map(selector => {
      spend(selector.length)
      const choice = (selector.match(choices) ?? []).map(stepsOf), tags = new Set(page.filter(tag => choice.some(steps => matches(tag, steps, spend))))
      for (const tag of tags) times.set(tag, (times.get(tag) ?? 0) + 1)
      return [selector, tags]
    }))
    for (const { selector, all, within } of calls) {
      const own = found.get(selector)!, tags = [...own]
      // Such a call looks only inside a tag that another selector of the script fits, when there is one.
      const inside = !within ? [] : tags.filter(tag => {
        const around = hosts(tag)
        spend(around.length)
        return around.some(host => (times.get(host) ?? 0) > (own.has(host) ? 1 : 0))
      })
      for (const tag of inside.length ? inside : all ? tags : tags.slice(0, 1)) reached.add(tag)
    }
  }
  return reached
}

/** Where each button of a paste starts that a script of the same paste reaches, itself or a tag in it. A block has no script, so what it does there is lost.
 * When that is too much work or fails, every button counts: one name too many is better than an action that goes away without a word. */
export function reachedButtons(paste: string): number[] {
  if (!/<script/i.test(paste) || !/<button/i.test(paste)) return []
  const page = tagsIn(parse(paste, { sourceCodeLocationInfo: true }))
  let left = workLimit, reached = new Set(page)
  try {
    reached = reachedTags(page, amount => { if ((left -= amount) < 0) throw new Error("too much work") })
  } catch {
    // Also when the script itself cannot be read: this only names buttons, so it may never refuse a paste.
  }
  const buttons = new Set([...reached].flatMap(tag => [tag, ...hosts(tag)]).filter(({ tagName }) => tagName === "button"))
  return [...buttons].flatMap(({ sourceCodeLocation: at }) => at ? [at.startOffset] : [])
}
