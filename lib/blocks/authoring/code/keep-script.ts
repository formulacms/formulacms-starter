import { existsSync } from "node:fs"
import { join } from "node:path"
import { Script } from "node:vm"
import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import ts from "typescript"
import { numberIn, type Counter, type Wiring } from "../../../site/with-script"
import { pastedForm } from "./form-inputs"
import type { Lost } from "./not-copied"
import { undeclared } from "./script-names"
import { reachedButtons } from "./script-reach"
import { display } from "./tree"

/** What a paste had beside its look: the attributes for `wiring.json`, and the code for `script.js`. Every line of the script is the one of the paste. */
export type PastedScript = { wiring: Wiring; source: string; packages: string[] }

type Tag = D.Element
type Row = { tag?: string; class?: string; attributes?: Record<string, string | boolean> }
const isTag = (node: D.Node | null | undefined): node is Tag => !!node && "tagName" in node
const inside = (node: D.Node): D.ChildNode[] => "content" in node ? node.content.childNodes : "childNodes" in node ? node.childNodes : []
const all = (node: D.Node): Tag[] => inside(node).flatMap(child => isTag(child) ? [child, ...all(child)] : [])
const value = ({ attrs }: Tag, name: string) => attrs.find(attr => attr.name === name)?.value
const classesOf = (tag: Tag) => (value(tag, "class") ?? "").split(/\s+/).filter(Boolean)
const textOf = (node: D.Node): string => "value" in node ? node.value : inside(node).map(textOf).join("")
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const quoted = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`

const inert = /^(?:script|style|link|meta|title|template|noscript|base)$/
/** A block cannot hold these, so nothing in them is kept for a script. */
const cut = /^(?:form|table|iframe|video|audio|input|select|textarea|svg)$/
/** Tags in a sentence. A mark on one would change how its text is read, so it needs a reason. */
const inText = /^(?:span|strong|em|b|i|small|mark|code|u|s|sup|sub|time|abbr|br|a|img)$/
const kept = /^(?:id|role|tabindex|hidden|inert|aria-[\w-]+|data-[\w.-]+|popover(?:target|targetaction)?)$/
const names: Record<string, string> = { tabindex: "tabIndex", popovertarget: "popoverTarget", popovertargetaction: "popoverTargetAction" }
const isCode = (type = "") => /^\s*(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)?\s*$/i.test(type)
const isAddress = (text = "") => /^(?:https?:)?\/\//i.test(text)
const address = (text: string) => text.startsWith("//") ? `https:${text}` : text
/** The package in an address of a public script server. */
export const packageAt = (text: string) => /(?:\/npm\/|unpkg\.com\/|esm\.sh\/|skypack\.dev\/|\/ajax\/libs\/)((?:@[\w.-]+\/)?[\w.-]+?)(?:@|\/|$)/i.exec(text)?.[1]?.toLowerCase()

/** Numbers beside the one that a counter counts to. */
const notCounted = /-(?:start|from|duration|delay|speed|step|interval|time|decimals?|index|id)$/

/** `motion` of `motion/react`, and `@gsap/react` of `@gsap/react/x`. */
const packageOf = (from: string) => /^(?:@[^/]+\/)?[^/]+/.exec(from)![0]

type Edit = { start: number; end: number; by: string }
/** One script of the paste: its text, and what it imports. */
type Part = { code: string; imports: { names: string; from: string }[]; isModule: boolean; waits: boolean }

/** Reads one script without running it. Its imports go out, because they stand at the top of a file. Undefined: it has a syntax error. */
function readPart(code: string, isModule: boolean): Part | { error: string } {
  const file = ts.createSourceFile("script.js", code, { languageVersion: ts.ScriptTarget.Latest }, true, ts.ScriptKind.JS)
  const [wrong] = (Reflect.get(file, "parseDiagnostics") as ts.DiagnosticWithLocation[] | undefined) ?? []
  if (wrong) return { error: ts.flattenDiagnosticMessageText(wrong.messageText, " ") }
  const [refused] = /\bdocument\.(?:write(?:ln)?\s*\(|currentScript\b)/.exec(code) ?? []
  if (refused) return { error: refused.replace(/\s*\($/, "") }
  const imports: Part["imports"] = []
  let text = code, waits = false
  for (const statement of [...file.statements].reverse()) {
    if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement)) text = text.slice(0, statement.getStart(file)) + text.slice(statement.end)
    const [exported] = ts.canHaveModifiers(statement) ? ts.getModifiers(statement)?.filter(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) ?? [] : []
    if (exported) text = text.slice(0, exported.getStart(file)) + text.slice(exported.end).trimStart()
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    // On one line, so that two slashes can take it out.
    const names = statement.importClause && ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, statement.importClause, file).replace(/\s*\n\s*/g, " ")
    imports.unshift({ names: names ?? "", from: statement.moduleSpecifier.text })
    text = text.slice(0, statement.getStart(file)) + text.slice(statement.end).replace(/^[^\S\n]*\n/, "")
  }
  const look = (node: ts.Node) => {
    if (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier)) waits = true
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, look)
  }
  look(file)
  return { code: text, imports, isModule, waits }
}

/** `{ a, b as c }`, `X` or `* as X` of an import, as the left side of a `const` for the loaded library. */
function takenFrom({ names }: Part["imports"][number], loaded: string) {
  const clause = (ts.createSourceFile("import.js", `import ${names} from "x"`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS).statements[0] as ts.ImportDeclaration).importClause
  const named = clause?.namedBindings
  const parts = [...(clause?.name ? [`default: ${clause.name.text}`] : []),
    ...(named && ts.isNamedImports(named) ? named.elements.map(({ propertyName, name }) => propertyName ? `${propertyName.getText()}: ${name.text}` : name.text) : [])]
  return [...(parts.length ? [`const { ${parts.join(", ")} } = ${loaded}`] : []), ...(named && ts.isNamespaceImport(named) ? [`const ${named.name.text} = ${loaded}`] : [])]
}

/** One handler for every row of a list, also for the rows that the site owner adds: the same text, or one whose numbers go on counting,
 * such as `open(1)`, `open(2)`, or `open("tab-1")`, `open("tab-2")`. Undefined: the rows differ in another way. */
function forEveryRow(acts: string[]): string | undefined {
  const read = acts.map(act => {
    const file = ts.createSourceFile("act.js", act, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), found: (ts.NumericLiteral | ts.StringLiteralLike)[] = []
    const look = (node: ts.Node): void => { if (ts.isNumericLiteral(node) || ts.isStringLiteralLike(node)) found.push(node); else ts.forEachChild(node, look) }
    look(file)
    return found.map(node => ({ node, start: node.getStart(file), end: node.end, text: node.getText(file) }))
  })
  let same = acts[0]!
  for (const [i, { node, start, end, text }] of [...read[0]!.entries()].reverse()) {
    const texts = read.map(found => found[i]?.text ?? "")
    if (texts.every(other => other === text)) continue
    const rows = texts.map(one => one.match(/\d+/g) ?? []), isNumber = ts.isNumericLiteral(node)
    if (("name" in node.parent && node.parent.name === node) || (isNumber && texts.some(one => !/^\d+$/.test(one))) || texts.some(one => one.replace(/\d+/g, "0") !== text.replace(/\d+/g, "0"))) return undefined
    const counted: string[] = []
    for (const [j, first] of rows[0]!.entries()) {
      const from = Number(first), step = Number(rows[1]![j]) - from
      // Two prices, such as 499 and 899, do not count. A larger step needs a third row that proves it.
      if ((Math.abs(step) > 1 && acts.length < 3) || rows.some((row, n) => row[j] !== String(from + n * step))) return undefined
      counted.push(!step ? first : step === 1 ? from ? `pastedRow + ${from}` : "pastedRow" : `${from} + pastedRow * ${step}`)
    }
    let n = 0
    const by = isNumber ? ts.isCallExpression(node.parent) ? counted[0]! : `(${counted[0]!})`
      : `\`${(ts.isStringLiteral(node) ? text.slice(1, -1).replace(/`|\$\{/g, "\\$&") : text.slice(1, -1)).replace(/\d+/g, number => { const now = counted[n++]!; return now === number ? now : `\${${now}}` })}\``
    same = same.slice(0, start) + by + same.slice(end)
  }
  // What the numbers do not explain, such as another name, must be the same in every row.
  const beside = (act: string, i: number) => read[i]!.reduceRight((text, { start, end }) => `${text.slice(0, start)}0${text.slice(end)}`, act)
  return acts.every((act, i) => read[i]!.length === read[0]!.length && beside(act, i) === beside(acts[0]!, 0)) ? same : undefined
}

/**
 * Sets the script of an HTML paste aside, with what it looks for. AI, the comparison and every later check read `paste`: the same
 * section with one class, such as `js-1`, on each tag that the script needs, and with a plain box for each button that it uses.
 * No line of the script is run here or changed. A paste without a script comes back as it is. `ownCss`: `keepCss` has read the paste. Its
 * look comes from its own rules, so no class of Tailwind is added, and its fonts load with the script.
 */
export function keepScript(paste: string, ownCss?: { fonts: readonly string[] }): { paste: string; script?: PastedScript; lost: Lost[] } {
  const lost: Lost[] = []
  if (!/<script|\son[a-z]+\s*=/i.test(paste)) return { paste, lost }
  const page = /<body[\s>]/i.test(paste) ? parse(paste, { sourceCodeLocationInfo: true }) : parseFragment(paste, { sourceCodeLocationInfo: true })
  const within = (tag: Tag, names: RegExp): boolean => isTag(tag.parentNode) && (names.test(tag.parentNode.tagName) || within(tag.parentNode, names))
  // A script in a drawing belongs to its file, which no block has.
  const tags = all(page).filter(tag => tag.sourceCodeLocation && !(tag.tagName === "script" && within(tag, /^svg$/)))
  const edits: Edit[] = []
  const takeAway = (tag: Tag) => { const { startOffset: start, endOffset: end } = tag.sourceCodeLocation!; edits.push({ start, end, by: "" }) }
  // A script can read what a visitor types, and send it elsewhere. So a block with a form has none.
  if (pastedForm(page)) {
    for (const tag of tags) if (tag.tagName === "script") {
      takeAway(tag)
      const src = value(tag, "src")?.trim(), code = textOf(tag)
      if (isCode(value(tag, "type")) && !/tailwindcss/i.test(src ?? "") && !/\btailwind\.config\s*=/.test(code)) lost.push({ key: "script-file", value: src, at: tag.sourceCodeLocation!.startOffset })
    }
    return { paste: edits.reverse().reduce((text, { start, end }) => text.slice(0, start) + text.slice(end), paste), lost }
  }

  // The scripts.
  const parts: Part[] = [], libraries: ({ script: string; integrity?: string } | { module: string })[] = [], known = new Map<string, string>()
  for (const tag of tags) if (tag.tagName === "script" && value(tag, "type")?.trim().toLowerCase() === "importmap") {
    try {
      const { imports } = JSON.parse(textOf(tag)) as { imports?: Record<string, unknown> }
      for (const [name, to] of Object.entries(imports ?? {})) if (typeof to === "string") known.set(name, to)
    } catch {
      // The browser reads no such map either.
    }
    takeAway(tag)
  }
  for (const tag of tags) {
    if (tag.tagName !== "script") continue
    const type = value(tag, "type"), src = value(tag, "src")?.trim(), at = tag.sourceCodeLocation!.startOffset, code = textOf(tag)
    const refuse = (key: "script-file" | "script-error", value: string) => void lost.push({ key, value, at })
    if (/^\s*(?:text\/(?:babel|jsx|typescript))/i.test(type ?? "")) { refuse("script-file", type!.trim()); continue }
    if (!isCode(type)) continue
    // The block has the classes of this site already.
    if (/tailwindcss/i.test(src ?? "") || /\btailwind\.config\s*=/.test(code)) { takeAway(tag); continue }
    if (src !== undefined) {
      // Their attributes, such as `x-data` and `hx-get`, are not in a block.
      const name = /\b(alpinejs|htmx)\b/i.exec(src)?.[1]
      if (name || !isAddress(src)) refuse("script-file", name ?? (src.split(/[?#]/)[0]!.split("/").at(-1) || src))
      else libraries.push(/module/i.test(type ?? "") ? { module: address(src) } : { script: address(src), ...(value(tag, "integrity") && { integrity: value(tag, "integrity")! }) })
      takeAway(tag)
      continue
    }
    if (!code.trim()) { takeAway(tag); continue }
    const part = readPart(code, /module/i.test(type ?? ""))
    if ("error" in part) refuse("script-error", part.error)
    else { parts.push(part); takeAway(tag) }
  }
  const handlersOf = (tag: Tag) => inert.test(tag.tagName) || cut.test(tag.tagName) || within(tag, cut) ? [] : tag.attrs.filter(({ name }) => /^on[a-z]+$/.test(name) && name !== "onload")
  const handled = tags.filter(tag => handlersOf(tag).length || (tag.tagName === "a" && /^\s*javascript:(?!\s*(?:void\b|;|$))/i.test(value(tag, "href") ?? "")))
  if (!parts.length && !libraries.length && !handled.length) return { paste, lost }
  const code = [...parts.map(part => part.code), ...handled.flatMap(tag => [...handlersOf(tag).map(({ value }) => value), value(tag, "href") ?? ""])].join("\n")

  // What the script looks for.
  const says = (name: string) => new RegExp(`(?:^|[^\\w-])${escaped(name)}(?![\\w-])`).test(code)
  const isLookedUp = (name: string) => new RegExp(`(["'\`])(?:(?!\\1)[^])*?\\.${escaped(name)}(?![\\w-])|getElementsByClassName\\(\\s*["'\`][^"'\`]*(?<![\\w-])${escaped(name)}(?![\\w-])`).test(code)
  const dataset = (name: string) => name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
  /** As `data-to`, `dataset.to`, `{ to } = one.dataset`, or `.data("to")` of jQuery. */
  const readsData = (name: string) => says(name) || new RegExp(`dataset\\s*(?:\\.|\\[["'])${escaped(dataset(name))}\\b|\\{[^{}]*\\b${escaped(dataset(name))}\\b[^{}]*\\}\\s*=[^;\\n]*\\.dataset\\b|\\.data\\(\\s*["'](?:${escaped(name.slice(5))}|${escaped(dataset(name))})["']`).test(code)
  const reached = new Set(reachedButtons(paste))
  const needs = (tag: Tag) => handled.includes(tag) || classesOf(tag).some(isLookedUp) || tag.attrs.some(({ name, value }) =>
    (name === "id" && !!value && says(value)) || (name.startsWith("data-") && readsData(name)) ||
    (/^(?:role|aria-[\w-]+)$/.test(name) && says(name)))
  const isLink = (tag: Tag) => tag.tagName === "a" && !/^\s*(?:$|#|javascript:)/i.test(value(tag, "href") ?? "")
  const isControl = (tag: Tag) => tag.tagName === "button" ? reached.has(tag.sourceCodeLocation!.startOffset) || handled.includes(tag) || needs(tag) || tag.attrs.some(({ name }) => kept.test(name) && name !== "aria-label")
    : tag.tagName === "a" && !isLink(tag) && needs(tag)
  // A plain box or text without a role may not have a name (https://www.w3.org/TR/wai-aria-1.2/#generic): no screen reader has to read it, and Create refuses it.
  const isIdleName = (tag: Tag, name: string) => /^aria-label(?:ledby)?$/.test(name) && /^(?:div|span|p)$/.test(tag.tagName) && !value(tag, "role") && !says(name)
  const isKept = (tag: Tag, name: string) => kept.test(name) && !(name === "aria-hidden" && !says("aria-hidden") && !says("ariaHidden")) &&
    !(name === "aria-label" && (isLink(tag) || /^(?:nav|img)$/.test(tag.tagName))) && !isIdleName(tag, name)
  const places = new Map<Tag, string>(), placeOf = (tag: Tag): string => {
    const found = places.get(tag)
    if (found !== undefined) return found
    let run = 0
    const beside = tag.parentNode ? inside(tag.parentNode).filter(isTag) : [tag]
    for (let i = 1; i <= beside.indexOf(tag); i++) if (beside[i]!.tagName !== beside[i - 1]!.tagName) run++
    const place = `${isTag(tag.parentNode) ? placeOf(tag.parentNode) : ""}/${tag.tagName}${run}`
    places.set(tag, place)
    return place
  }
  const body = tags.filter(tag => !inert.test(tag.tagName) && !cut.test(tag.tagName) && !within(tag, /^(?:head|script|style|template|noscript|form|table|iframe|video|audio|select|svg)$/) && !/^(?:html|head|body)$/.test(tag.tagName))
  const chosen = new Set(body.filter(tag => needs(tag) || isControl(tag) || (!inText.test(tag.tagName) && tag.attrs.some(({ name }) => isKept(tag, name)))))
  // Equal rows get the same mark, also when only one of them has an id. So they still are one list.
  const alike = (tag: Tag) => `${placeOf(tag)} ${classesOf(tag).join(" ")}`
  const alikes = new Set([...chosen].map(alike))
  for (const tag of body) if (alikes.has(alike(tag))) chosen.add(tag)

  /** The number that the script counts to, when the tag shows it already, or shows 0 or nothing. Undefined: not clear, so nothing changes. */
  const targetOf = (tag: Tag) => {
    if (!needs(tag) || isControl(tag) || !tag.sourceCodeLocation!.endTag || inside(tag).some(isTag)) return undefined
    const text = textOf(tag), shown = numberIn(text), from: Counter["from"] = !text.trim() ? "" : shown?.value === 0 ? "0" : undefined
    const all = tag.attrs.filter(({ name, value }) => name.startsWith("data-") && /^\s*\d[\d.,]*\s*$/.test(value))
    const numbers = from === "" && all.length === 1 ? all : all.filter(({ name }) => readsData(name) && !notCounted.test(name))
    const above = numbers.filter(({ value }) => numberIn(value)!.value > 0)
    const [found, other] = from !== undefined && above.length ? above : numbers.filter(({ value }) => numberIn(value)!.value === (from === undefined ? shown?.value : 0))
    return found && !other ? { name: found.name, from, text: shown ? text.replace(shown.written, found.value.trim()) : found.value.trim() } : undefined
  }
  const targets = new Map([...chosen].map(tag => [tag, targetOf(tag)]))
  /** One attribute for all rows of a list, or none: a row that counts in another way would get a wrong number. */
  const counterOf = (tag: Tag) => {
    const found = targets.get(tag)
    return found && [...chosen].every(other => placeOf(other) !== placeOf(tag) || value(other, found.name) === undefined || targets.get(other)?.name === found.name) ? found : undefined
  }

  /** What stood in the tags of one mark, by row. */
  const handlers = new Map<string, { mark: string; type: string; acts: string[] }>()
  const marks = new Map<string, string>(), wiring: Record<string, Row[]> = {}, lines: string[] = [], counters = new Map<string, Counter>()
  const takeOut = (tag: Tag, name: string) => {
    const at = tag.sourceCodeLocation!, attr = at.attrs?.[name]
    if (!attr) return
    const blank = /\s*$/.exec(paste.slice((at.startTag ?? at).startOffset + 1 + tag.tagName.length, attr.startOffset))![0].length
    edits.push({ start: attr.startOffset - blank, end: attr.endOffset, by: "" })
  }
  for (const tag of body) {
    for (const { name } of tag.attrs) if (isIdleName(tag, name)) takeOut(tag, name)
    if (!chosen.has(tag)) continue
    const { tagName, sourceCodeLocation: at } = tag, open = at!.startTag ?? at!, place = placeOf(tag)
    const mark = marks.get(place) ?? `js-${marks.size + 1}`
    marks.set(place, mark)
    const rows = wiring[mark] ??= [], row: Row = {}, attributes: Record<string, string | boolean> = {}
    const own = classesOf(tag), gone = new Set<string>(), control = isControl(tag)
    const label = control && !textOf(tag).trim() ? value(tag, "aria-label")?.trim() || value(tag, "title")?.trim() : undefined
    for (const { name, value: given } of tag.attrs) {
      if (/^on[a-z]+$/.test(name) && handlersOf(tag).length) { gone.add(name); continue }
      if (control && /^(?:type|value|disabled|href|target)$/.test(name)) { gone.add(name); attributes[name] = name === "disabled" ? true : name === "href" && /^\s*javascript:/i.test(given) ? "#" : given; continue }
      if (!isKept(tag, name)) continue
      gone.add(name)
      if (name === "aria-label" && label) continue
      attributes[names[name] ?? name] = (name === "hidden" && given !== "until-found") || name === "inert" ? true : given
    }
    if (control) {
      row.tag = tagName
      if (tagName === "button") attributes.type ??= "button"
    }
    let left = own
    const looked = own.filter(name => isLookedUp(name))
    // What a class hides until the script takes that class away. In an editor it stands open, as with the attribute.
    if (own.includes("hidden") && (says("hidden") || /\.(?:slide(?:Down|Toggle)|fade(?:In|To|Toggle)|show|toggle)\(/.test(code)) && !own.some(name => name !== "hidden" && display.test(name.slice(name.lastIndexOf(":") + 1)))) {
      left = own.filter(name => name !== "hidden")
      looked.push("hidden")
    }
    if (looked.length) row.class = looked.join(" ")
    if (Object.keys(attributes).length) row.attributes = attributes
    rows.push(row)

    // A counter shows the number that it counts to, so the site owner has a text to change.
    const counter = counterOf(tag)
    if (counter) {
      const from = counters.get(mark)?.from ?? counter.from
      counters.set(mark, { mark, number: counter.name, ...(from !== undefined && { from }) })
      if (counter.from !== undefined) edits.push({ start: open.endOffset, end: at!.endTag!.startOffset, by: counter.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;") })
    }

    let tagIs = tagName
    if (control) {
      const host = isTag(tag.parentNode) ? tag.parentNode : undefined
      tagIs = host && (inText.test(host.tagName) || /^(?:p|h[1-6]|label)$/.test(host.tagName)) ? "span" : "div"
      const shows = own.map(name => name.slice(name.lastIndexOf(":") + 1)).some(name => display.test(name))
      const inRow = !!host && classesOf(host).some(name => /^(?:inline-)?(?:flex|grid)$/.test(name.slice(name.lastIndexOf(":") + 1)))
      if (!ownCss) left = [...left, ...(!shows && !inRow ? ["inline-block"] : []), ...(!shows && !label && !own.some(name => /^text-(?:left|center|right|start|end|justify)$/.test(name)) ? ["text-center"] : [])]
    }
    const list = `class=${quoted([mark, ...left].join(" "))}`, place1 = open.startOffset + 1, end1 = place1 + tagName.length
    const attrs = at!.attrs ?? {}
    edits.push({ start: place1, end: end1, by: tagIs + (attrs.class ? "" : ` ${list}`) })
    if (attrs.class) edits.push({ start: attrs.class.startOffset, end: attrs.class.endOffset, by: list })
    for (const name of gone) takeOut(tag, name)
    if (tagIs !== tagName && at!.endTag) edits.push({ start: at!.endTag.startOffset, end: at!.endTag.endOffset, by: `</${tagIs}>` })
    if (label) edits.push({ start: open.endOffset, end: open.endOffset, by: `<span class="sr-only">${label.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</span>` })

    const acts = [...handlersOf(tag).map(({ name, value }) => [name.slice(2), value] as const),
      ...(tagName === "a" && handled.includes(tag) && /^\s*javascript:/i.test(value(tag, "href") ?? "") ? [["click", value(tag, "href")!.replace(/^\s*javascript:/i, "")] as const] : [])]
    for (const [i, [type, act]] of acts.entries()) {
      const key = `${mark} ${type} ${acts.slice(0, i).filter(([other]) => other === type).length}`
      const one = handlers.get(key) ?? { mark, type, acts: [] }
      handlers.set(key, one)
      one.acts[rows.length - 1] = act.trim()
    }
  }
  const run = (act: string) => /\breturn\b/.test(act) ? `    if ((function (event) { ${act}\n    }).call(this, event) === false) event.preventDefault()` : `    ${act}`
  for (const { mark, type, acts } of handlers.values()) {
    const all = `document.querySelectorAll(".${mark}")`, hear = `.addEventListener(${JSON.stringify(type)}, function (event) {`
    const every = acts.length === wiring[mark]!.length && !acts.includes(undefined as never) ? forEveryRow(acts) : undefined
    if (every !== undefined) lines.push(`  ${all}.forEach((pastedTag${every !== acts[0] ? ", pastedRow" : ""}) => pastedTag${hear}`, run(every), `  }))`)
    else acts.forEach((act, row) => lines.push(`  ${all}[${row}]?${hear}`, run(act), `  })`))
  }

  // One section around the parts that the script serves together. Several real sections stay several.
  const root = page.childNodes.some(node => isTag(node) && node.tagName === "html") ? tags.find(({ tagName }) => tagName === "body") : page
  const roots = root ? inside(root).filter(isTag).filter(tag => !inert.test(tag.tagName) && tag.sourceCodeLocation) : []
  const isLoose = !!root && inside(root).some(node => node.nodeName === "#text" && textOf(node).trim())
  if (roots.length > 1 && !isLoose && !roots.some(({ tagName }) => /^(?:section|header|footer|main)$/.test(tagName))) {
    edits.push({ start: roots[0]!.sourceCodeLocation!.startOffset, end: roots[0]!.sourceCodeLocation!.startOffset, by: "<section>\n" })
    edits.push({ start: roots.at(-1)!.sourceCodeLocation!.endOffset, end: roots.at(-1)!.sourceCodeLocation!.endOffset, by: "\n</section>" })
  }

  // The style of a library, beside its script.
  const packages = new Set([...libraries.map(one => packageAt("module" in one ? one.module : one.script)), ...parts.flatMap(part => part.imports.map(({ from }) => packageAt(known.get(from) ?? from)))].filter(Boolean))
  const styles = tags.filter(tag => tag.tagName === "link" && /\bstylesheet\b/i.test(value(tag, "rel") ?? "") && isAddress(value(tag, "href")) && packages.has(packageAt(value(tag, "href")!)))
  styles.forEach(takeAway)

  // An id that the script names and that is nowhere in the section, or only in a part that a block cannot hold.
  const ids = new Set(body.map(tag => value(tag, "id")).filter(Boolean))
  for (const [, , id] of code.matchAll(/(getElementById\(\s*["'`]|["'`]#)([A-Za-z][\w-]*)["'`]/g))
    if (!ids.has(id!) && !new RegExp(`\\bid\\s*=\\s*\\\\?["'\`]${escaped(id!)}\\b`).test(code)) lost.push({ key: "script-part", value: `#${id}`, at: Infinity })

  let source: ReturnType<typeof scriptSource>
  try {
    source = scriptSource(parts, libraries, known, styles.map(tag => address(value(tag, "href")!)), [...counters.values()], lines, ownCss?.fonts)
  } catch (error) {
    return { paste, lost: [{ key: "script-error", value: error instanceof Error ? error.message : String(error), at: 0 }] }
  }
  let text = paste
  // At one place, what goes in before stands before.
  for (const { start, end, by } of edits.map((edit, i) => ({ ...edit, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i)) text = text.slice(0, start) + by + text.slice(end)
  return { paste: text.trim(), script: { wiring, ...source }, lost }
}

const fontLine = (fonts: readonly string[]) => `  fonts: [${fonts.map(font => JSON.stringify(font)).join(", ")}],`
/** The files of a pasted section without a script whose CSS uses fonts of Google or Bunny. */
export const fontFiles = (fonts: readonly string[]) => ({ wiring: {}, source: `"use client"

// The fonts of this block, as they stood in the paste.
import { pastedScript } from "@/lib/site/pasted-script"

export const BlockScript = pastedScript(() => {}, {
${fontLine(fonts)}
})
` })

function scriptSource(parts: Part[], tags: ({ script: string; integrity?: string } | { module: string })[], known: ReadonlyMap<string, string>, styles: string[], counters: Counter[], handlers: string[], fonts: readonly string[] = []) {
  const libraries = [...tags], installed: string[] = [], packages: string[] = [], body: string[] = []
  for (const part of parts) {
    const taken: string[] = []
    for (const one of part.imports) {
      const from = known.get(one.from) ?? one.from
      if (isAddress(from)) {
        let i = libraries.findIndex(library => "module" in library && library.module === address(from))
        if (i < 0) i = libraries.push({ module: address(from) }) - 1
        if (one.names) taken.push(...takenFrom(one, `pastedLibraries[${i}]`))
      } else {
        installed.push(`import ${one.names ? `${one.names} from ` : ""}${JSON.stringify(from)}`)
        const name = packageOf(from)
        if (!packages.includes(name)) packages.push(name)
      }
    }
    // Each module has names of its own. Classic scripts share theirs.
    const own = part.isModule && parts.length > 1
    if (own) body.push("  {")
    // Such a line would go on with the one before it.
    body.push(...taken.map(line => `${own ? "    " : "  "}${line}`), `${/^(?:\s|\/\/[^\n]*\n|\/\*[^]*?\*\/)*[([`+-]/.test(part.code) ? "  ;\n" : ""}${part.code.replace(/^\s*\n|\s+$/g, "")}`)
    if (own) body.push("  }")
  }
  const settings = [
    ...(libraries.length ? [`  libraries: [\n${libraries.map(library => `    ${"module" in library ? `{ module: ${JSON.stringify(library.module)} }`
      : `{ script: ${JSON.stringify(library.script)}${library.integrity ? `, integrity: ${JSON.stringify(library.integrity)}` : ""} }`},`).join("\n")}\n  ],`] : []),
    ...(styles.length ? [`  styles: [${styles.map(style => JSON.stringify(style)).join(", ")}],`] : []),
    ...(fonts.length ? [fontLine(fonts)] : []),
    ...(counters.length ? [`  // The number of a counter is the text that you write in the block.`,
      `  counters: [${counters.map(({ mark, number, from }) => `{ mark: "${mark}", number: ${JSON.stringify(number)}${from === undefined ? "" : `, from: "${from}"`} }`).join(", ")}],`] : []),
  ]
  const uses = ["document", "window", "setTimeout", "setInterval", "requestAnimationFrame", "addEventListener", "removeEventListener"]
  const written = (declared: string[]) => [
    `// eslint-disable-next-line @typescript-eslint/no-unused-vars`,
    `${parts.some(({ waits }) => waits) ? "async " : ""}function start({ ${uses.join(", ")} }${libraries.length ? ", pastedLibraries" : ""}) {`,
    ...(declared.length ? [`  // The script sets these names without declaring them. A page allows that, a file does not.`, `  let ${declared.join(", ")}`] : []),
    ...body,
    ...(handlers.length ? [`  // What stood in the tags themselves, such as onclick.`, ...handlers] : []),
    `}`,
  ].join("\n")
  const names = undeclared([...installed, written([])].join("\n"))
  uses.push(...["$", "jQuery"].filter(name => names.read.has(name)))
  const start = written(names.set)
  // Only reads it. A name that stands twice, or what a module may not hold, would stop the build of the site.
  new Script(`"use strict"; { ${parts.flatMap(({ imports }) => imports.filter(({ from }) => !isAddress(known.get(from) ?? from) && from).flatMap(one => one.names ? takenFrom(one, "0") : [])).join("; ")}\n${start} }`)
  const source = [
    `"use client"`,
    ``,
    `// The script of this block, as it was pasted. It starts each time the block comes onto a page.`,
    `// Only what "document" itself looks up, and what a library looks up during the start, stays in this block.`,
    `// The rest, such as document.body, is the whole page, with the other copies of the block.`,
    `// A function that you return at the end of "start" runs when the visitor leaves the page.`,
    ...[...new Set(installed)],
    `import { pastedScript } from "@/lib/site/pasted-script"`,
    ``,
    settings.length ? `export const BlockScript = pastedScript(start, {\n${settings.join("\n")}\n})` : `export const BlockScript = pastedScript(start)`,
    ``,
    start,
    ``,
  ].join("\n")
  return { source, packages }
}

export const isInstalled = (name: string) => existsSync(join(process.cwd(), "node_modules", name, "package.json"))

/** What the script looks for and the block does not draw. */
export function marksWithoutPlace({ wiring }: Pick<PastedScript, "wiring">, body: string): Lost[] {
  return Object.entries(wiring).filter(([mark]) => !new RegExp(`\\b${mark}(?![\\w-])`).test(body)).flatMap(([, rows]) => rows.slice(0, 1).flatMap(({ class: names, attributes = {} }) => {
    const data = Object.keys(attributes).find(name => name.startsWith("data-"))
    const value = attributes.id ? `#${String(attributes.id)}` : names ? `.${names.split(" ")[0]}` : data && `[${data}]`
    return value ? [{ key: "script-part" as const, value, at: Infinity }] : []
  }))
}

/** The script file as it can be built now. The import of a package that is not installed waits as a comment, with the command:
 * until then only the script stops, and the block stands on the page. */
export function buildableScript({ source, packages }: Pick<PastedScript, "source" | "packages">, isInstalled: (name: string) => boolean) {
  const missing = packages.filter(name => !isInstalled(name))
  const file = ts.createSourceFile("script.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let text = source
  for (const statement of [...file.statements].reverse()) {
    const name = ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && packageOf(statement.moduleSpecifier.text)
    if (name && missing.includes(name)) text = `${text.slice(0, statement.getStart(file))}// Not installed. Run "pnpm add ${name}", then take the two slashes away from the next line.\n// ${text.slice(statement.getStart(file))}`
  }
  return { source: text, missing }
}
