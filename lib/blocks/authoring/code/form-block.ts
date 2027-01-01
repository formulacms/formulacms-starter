import { parseFragment } from "parse5"
import ts from "typescript"
import { isTick, newFormId, optionText, textsOfInput } from "@/convex/lib/blocks/formInputs"
import { aiClassAllowed } from "../renderer-expression-rule"
import { inputTextFields, type BlockSpec, type FieldSpec } from "../scaffold"
import { inputsOfForm, pastedForm, type PastedForm, type PastedInput } from "./form-inputs"
import { repairFault, type RepairFault } from "./repair"

type Tag = ts.JsxElement | ts.JsxSelfClosingElement
type Answer = { fields: Record<string, FieldSpec>; sample: Record<string, unknown>; body: string }

/** The form in the prepared code of a paste. */
export const formIn = (code: string): PastedForm | undefined => /<form\b/i.test(code) ? pastedForm(parseFragment(code, { sourceCodeLocationInfo: true })) : undefined

/** One line for AI for each input and each button or box of a choice: where it stands, its name, and the texts of it that the paste shows. */
export const formLines = (code: string): string[] => (formIn(code)?.inputs ?? []).flatMap(({ name, tag, hasLabel, inLabel, help, question, options, facts: { kind } }) => {
  const line = (one: PastedInput["tag"]) => `- line ${code.slice(0, one.sourceCodeLocation?.startOffset ?? 0).split("\n").length}`, more = help ? `, its help text primary.${name}Help` : ""
  if (isTick(kind)) return [`${line(tag)}: the tick box name="${name}"${hasLabel ? `, its words${inLabel ? " in the <label>" : ""} ${kind === "consent" ? `all as one <RichText as="span">, with the links in them: ` : ""}primary.${name}Label` : ", without words in the paste: draw none"}${more}`]
  if (!options?.[0]?.tag) return [`${line(tag)}: name="${name}"${hasLabel ? `, its label primary.${name}Label` : ", without a label in the paste: draw none"}${more}`]
  return [`${line(question ?? tag)}: the ${kind === "choice" ? "choice" : "multiple choice"} "${name}" of ${options.length} ${kind === "choice" ? "buttons" : "tick boxes"}${question ? `, its question primary.${name}Label` : ", without a question in the paste: draw none"}${more}`,
    ...options.map(option => `${line(option.tag!)}: name="${name}" option="${option.name}"${option.hasLabel ? `, its words primary.${optionText(name, option.name)}` : ", without words in the paste: draw none"}`)]
})

/** The tags of AI's code, with what this file asks of them. */
function tagsOf(body: string) {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), tags: { node: Tag; tag: string; label?: Tag; prop: (name: string) => ts.JsxAttribute | undefined; says: (name: string) => string | undefined }[] = []
  const visit = (node: ts.Node, label?: Tag) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node, tag = opening.tagName.getText(file)
      const prop = (name: string) => opening.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText(file) === name)
      const says = (name: string) => { const given = prop(name)?.initializer; return given && ts.isStringLiteral(given) ? given.text : undefined }
      tags.push({ node, tag, prop, says, ...(label && { label }) })
      if (tag === "label") label = node
    }
    ts.forEachChild(node, child => visit(child, label))
  }
  visit(file)
  return { file, tags }
}
const textAt = (tags: ReturnType<typeof tagsOf>["tags"], field: string) => tags.find(({ tag, says }) => /^(?:Rich)?Text$/.test(tag) && says("fieldPath") === `primary.${field}`)
const openingOf = (node: Tag) => ts.isJsxElement(node) ? node.openingElement : node
/** One input as the code names it: of a choice with buttons or boxes, each one. */
const partsOf = ({ name, options }: PastedInput) => options?.[0]?.tag ? options.map(option => ({ name, option: option.name, tag: option.tag!, inLabel: option.inLabel, words: option.hasLabel ? optionText(name, option.name) : undefined })) : undefined
const propsOf = (name: string, option?: string) => `name="${name}"${option === undefined ? "" : ` option="${option}"`}`
/** The help of an input has the colour of its label, so it can be read where the label can. Where nobody sees a label: that of the closest text of the form. */
const wordColour = /^(?:dark:)?text-(?!(?:xs|sm|base|lg|\d?xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$|\[[\d.])/
const edited = (body: string, edits: { start: number; end?: number; by: string }[]) => edits.map((edit, i) => ({ ...edit, i }))
  .sort((a, b) => b.start - a.start || b.i - a.i).reduce((text, { start, end = start, by }) => text.slice(0, start) + by + text.slice(end), body)

/** The answer with everything that FormulaCMS has read of the inputs itself: their texts, their classes and their height.
 * `faults`: what of the form AI drew in another way. */
export function withPastedInputs<A extends Answer>(answer: A, { tag: form, inputs, sends }: PastedForm): { answer: A; faults: RepairFault[] } {
  const { file, tags } = tagsOf(answer.body), drawn = tags.filter(({ tag }) => tag === "KitInput"), names = drawn.map(({ says }) => propsOf(says("name") ?? "", says("option")))
  const wanted = inputs.flatMap(input => (partsOf(input) ?? [{ name: input.name, option: undefined, tag: input.tag }]).map(part => ({ input, option: part.option, tag: part.tag, props: propsOf(part.name, part.option) })))
    // As the paste has them: a box that must be ticked can stand between two others of its question.
    .sort((a, b) => a.tag.sourceCodeLocation!.startOffset - b.tag.sourceCodeLocation!.startOffset)
  const faults: RepairFault[] = [], fault = (place: string, expected: string, found: string) => void faults.push(repairFault(["form", place, expected, found], `${place} ${expected}`))
  const forms = tags.filter(({ tag }) => tag === "KitForm").length
  if (forms !== 1) fault("the jsx", "one <KitForm fields={fields} ctx={ctx}> at the place of the <form>", `${forms}`)
  for (const { input, option, props } of wanted) {
    const count = names.filter(name => name === props).length
    if (count !== 1) fault(`the input ${input.name}${option ? `, option ${option}` : ""}`, `<KitInput fields={fields} ctx={ctx} ${props} />${count ? ", once" : ""}`, count ? `drawn ${count} times` : "not drawn")
  }
  for (const input of inputs) {
    const place = `the input ${input.name}`, buttons = partsOf(input), label = textAt(tags, `${input.name}Label`), isFree = !!buttons || (isTick(input.facts.kind) && !input.inLabel)
    const drawing = `<${input.sentence ? "RichText" : "Text"} fieldPath="primary.${input.name}Label" as="span" />`
    if (input.hasLabel && !(isFree ? label : label?.label)) fault(place, isFree ? `its ${buttons ? "question" : "words"}: ${drawing}` : `its label: <label>${drawing}</label>`, isFree ? "not drawn" : "not drawn in a <label>")
    for (const { option, words, inLabel } of buttons ?? []) if (words && !(inLabel ? textAt(tags, words)?.label : textAt(tags, words))) fault(`${place}, option ${option}`, inLabel ? `its words: <label><Text fieldPath="primary.${words}" as="span" /></label>` : `its words: <Text fieldPath="primary.${words}" as="span" />`, inLabel ? "not drawn in a <label>" : "not drawn")
    if (input.help && !textAt(tags, `${input.name}Help`)) fault(place, `its help text with fieldPath="primary.${input.name}Help"`, "not drawn")
  }
  for (const name of new Set(names)) if (!wanted.some(({ props }) => props === name)) fault(`the input with ${name}`, "only the inputs of the list", "drawn")
  if (!faults.length && names.join() !== wanted.map(({ props }) => props).join()) fault("the jsx", `the inputs in this order: ${wanted.map(({ props }) => props).join(", ")}`, names.join(", "))
  if (sends.size && !tags.some(({ tag, says }) => tag === "button" && says("type") === "submit")) fault("the jsx", 'the button that sends the form as <button type="submit">', "not drawn")

  // The sentence of a consent can hold links, so it is a text with marks.
  const sentences = tags.flatMap(({ node, tag, says }) => tag === "Text" && inputs.some(({ name, sentence }) => sentence && says("fieldPath") === `primary.${name}Label`) ? [{ start: openingOf(node).tagName.getStart(file), by: "Rich" }] : [])
  // The own name of the form, as the code can hold it. Without one, the title of the block names it (`KitForm`).
  const name = form.attrs.find(attr => attr.name === "aria-label")?.value.trim()
  const named = name && !/["\n]|&[\w#]+;/.test(name) ? tags.filter(({ tag, prop }) => tag === "KitForm" && !prop("aria-label")).map(({ node }) => ({ start: openingOf(node).tagName.end, by: ` aria-label="${name}"` })) : []
  const body = edited(answer.body, [...sentences, ...named, ...drawn.flatMap(({ node, prop, says }) => {
    const one = wanted.find(({ props }) => props === propsOf(says("name") ?? "", says("option"))), at = openingOf(node).tagName.end
    if (!one) return []
    const value = (name: string) => one.tag.attrs.find(attr => attr.name === name)?.value.trim() ?? ""
    const classes = value("class").split(/\s+/).filter(name => name && aiClassAllowed(name)).join(" "), rows = value("rows")
    return [...["className", "rows"].flatMap(name => { const own = prop(name); return own ? [{ start: own.getFullStart(), end: own.end, by: "" }] : [] }),
      { start: at, by: `${classes && ` className=${JSON.stringify(classes)}`}${one.input.facts.kind === "longText" && /^[1-9]\d?$/.test(rows) ? ` rows="${rows}"` : ""}` }]
  })])
  // The texts stand in the page editor where the form stands in the section. AI's answer may have required fields only, so `withInputs` adds the others.
  const first = drawn[0]?.node.getStart(file) ?? 0, texts = inputTextFields(inputsOfForm({ inputs }))
  const isBefore = (name: string) => { const at = answer.body.search(new RegExp(`\\bprimary\\.${name}\\b`)); return at >= 0 && at < first }
  const own = Object.entries(answer.fields ?? {}).filter(([name]) => !Object.hasOwn(texts, name)), labels = Object.entries(texts).filter(([name]) => name.endsWith("Label"))
  return { faults, answer: { ...answer, body, fields: Object.fromEntries([...own.filter(([name]) => isBefore(name)), ...labels, ...own.filter(([name]) => !isBefore(name))]),
    sample: { ...Object.fromEntries(Object.entries(answer.sample ?? {}).filter(([name]) => !Object.hasOwn(texts, name))), ...Object.fromEntries(inputs.map(({ name, label, sentence }) => [`${name}Label`, sentence ?? label])) } } }
}

/** The code with what the paste does not show and every visitor needs: each label names its input, also a label that only a
 * screen reader says, each input has a place for its help, and one part goes round the buttons or the boxes of a choice. After the comparison, which looks for the parts of the paste. */
export function withInputLabels(body: string, { inputs }: PastedForm): string {
  const { file, tags } = tagsOf(body), isDrawn = (name: string, option?: string) => tags.find(({ tag, says }) => tag === "KitInput" && says("name") === name && says("option") === option)
  const text = (field: string, more: string) => `<${inputs.some(({ name, sentence }) => sentence && field === `${name}Label`) ? "RichText" : "Text"}${more} fields={fields} ctx={ctx} fieldPath="primary.${field}" as="span"`
  const isHidden = (node?: ts.Node) => /(?:^|\s)sr-only(?:\s|$)/.test(tags.find(one => one.node === node)?.says("className") ?? "")
  const coloursOf = (node?: ts.Node) => (tags.find(one => one.node === node)?.says("className") ?? "").split(/\s+/).filter(name => wordColour.test(name)).map(name => ` ${name}`).join("")
  const shown = tags.filter(({ node, tag, label }) => /^(?:Rich)?Text$/.test(tag) && !isHidden(label) && tags.some(one => one.tag === "KitForm" && one.node.pos < node.pos && one.node.end > node.end) && !tags.some(one => one.tag === "button" && one.node.pos < node.pos && one.node.end > node.end))
  const helpColours = (around: ts.Node | undefined, input: ts.Node) => around && !isHidden(around) ? coloursOf(around)
    : [...shown.filter(({ node }) => node.end <= input.pos).reverse(), ...shown.filter(({ node }) => node.pos >= input.end)].map(({ node }) => coloursOf(node)).find(Boolean) ?? ""
  /** A label names the input with this id. Without one in the paste, only a screen reader says the words. */
  const named = (drawn: NonNullable<ReturnType<typeof isDrawn>>, field: string, id: string) => {
    const label = textAt(tags, field), around = label?.label ?? drawn.label, had = tags.find(({ node }) => node === around)?.prop("htmlFor")
    return { around, edits: [
      ...(around ? [...(had ? [{ start: had.getFullStart(), end: had.end, by: "" }] : []), { start: openingOf(around).tagName.end, by: ` htmlFor={${id}}` }] : []),
      // Words beside a button of a choice, without a label: here a press on them chooses it.
      ...(label ? around ? [] : [{ start: label.node.getStart(file), by: `<label htmlFor={${id}}>` }, { start: label.node.end, by: "</label>" }] : [{ start: drawn.node.getStart(file), by: drawn.label ? `${text(field, "")} className="sr-only" />` : `<label htmlFor={${id}} className="sr-only">${text(field, "")} /></label>` }]) ] }
  }
  const helpOf = (name: string, end: number, colours: string, width = "") => {
    const help = textAt(tags, `${name}Help`), id = ` id={\`\${block.id}-${name}-help\`}`
    // Words in a label would belong to the name of the input. Below a row of an input and its button, as what the form says (form-messages in globals.css).
    return help ? { start: openingOf(help.node).tagName.end, by: id } : { start: end, by: `${text(`${name}Help`, id)} className="${width}mt-1 block w-full shrink-0 text-sm${colours}" />` }
  }
  const holds = (host: ts.Node, node: ts.Node) => host !== node && host.pos <= node.pos && host.end >= node.end
  /** Where the help of a tick box stands: below the part with the box and its words, and with nothing else of the form. */
  const belowBox = (box: ts.Node, label: ts.Node | undefined) => {
    const own = [box, ...(label ? [label] : [])], last = own.reduce((a, b) => a.end > b.end ? a : b)
    const host = tags.findLast(({ node }) => own.every(one => holds(node, one)))
    return host && host.tag !== "KitForm" && !tags.some(one => one.node !== box && holds(host.node, one.node) && (one.tag === "KitInput" || one.says("type") === "submit")) ? host.node.end : last.end
  }
  return edited(body, inputs.flatMap(input => {
    const { name } = input, parts = partsOf(input)
    if (!parts) {
      const drawn = isDrawn(name)
      if (!drawn) return []
      const { around, edits } = named(drawn, `${name}Label`, `\`\${block.id}-${name}\``)
      if (isTick(input.facts.kind)) return [...edits, helpOf(name, belowBox(drawn.node, around ?? textAt(tags, `${name}Label`)?.node), helpColours(around, drawn.node), "col-span-full ")]
      return [...edits, helpOf(name, (drawn.label ?? drawn.node).end, helpColours(around, drawn.node))]
    }
    const buttons = parts.flatMap(({ option }) => { const drawn = isDrawn(name, option); return drawn ? [{ drawn, option }] : [] }), nodes = buttons.map(({ drawn }) => drawn.node)
    if (!nodes.length) return []
    const host = tags.findLast(({ node }) => nodes.every(one => holds(node, one)))?.node
    if (!host || !ts.isJsxElement(host)) return []
    const { openingElement: opening, closingElement: closing } = host, tag = opening.tagName.getText(file), children = host.children.filter(child => nodes.some(one => child === one || holds(child, one)))
    const isOwn = /^(?:div|ul|ol|section)$/.test(tag) && !tags.some(one => holds(host, one.node) && ((one.tag === "KitInput" && !nodes.includes(one.node)) || one.says("type") === "submit"))
    const group = `KitInput fields={fields} ctx={ctx} name="${name}"`, question = textAt(tags, `${name}Label`), words = question ? "" : `${text(`${name}Label`, "")} className="sr-only" />`, classes = tags.find(({ node }) => node === host)?.prop("className")
    const start = isOwn ? opening.end : children[0]!.getStart(file), end = isOwn ? closing.getStart(file) : children.at(-1)!.end
    const around = question && tags.findLast(({ node }) => holds(node, question.node))?.node
    return [
      ...(isOwn ? [{ start: opening.getStart(file), end: opening.end, by: `<${group}${classes ? ` ${classes.getText(file)}` : ""}>${words}` }, { start: closing.getStart(file), end: closing.end, by: "</KitInput>" },
        // The box of a list is now that of the choice.
        ...host.children.flatMap(child => ts.isJsxElement(child) && child.openingElement.tagName.getText(file) === "li" ? [child.openingElement, child.closingElement].map(({ tagName }) => ({ start: tagName.getStart(file), end: tagName.end, by: "div" })) : [])]
        : [{ start, by: `<${group} className="contents">${words}` }, { start: end, by: "</KitInput>" }]),
      ...buttons.flatMap(({ drawn, option }) => named(drawn, optionText(name, option), `\`\${block.id}-${name}-option-${option}\``).edits),
      helpOf(name, isOwn ? host.end : end, helpColours(around, host)),
    ]
  }))
}

/** The help, the placeholder and the words of the options of each input in the paste. */
export const moreTexts = ({ inputs }: PastedForm): Record<string, string> => Object.fromEntries(inputs.flatMap(({ name, help, placeholder, options }) =>
  [...(help ? [[`${name}Help`, help]] : []), ...(placeholder ? [[`${name}Placeholder`, placeholder]] : []), ...(options ?? []).map(option => [optionText(name, option.name), option.text])]))

/** The definition with the inputs of the form, their help, their placeholders and the words of their options. AI never writes them: a wrong rule would keep a visitor from writing, and nobody would see it. */
export function withInputs(spec: BlockSpec, form: PastedForm): BlockSpec {
  const inputs = inputsOfForm(form), texts = inputTextFields(inputs), { fields } = spec.primary
  // Publish names this field while a language has no sentence.
  const consents = Object.keys(inputs).filter(name => inputs[name]!.kind === "consent"), number = (at: number) => consents.length > 1 ? ` ${at + 1}` : ""
  const fieldLabels = Object.fromEntries(consents.map((name, at) => [`primary.${name}Label`, { en: `Consent sentence${number(at)}`, fr: `Phrase de consentement${number(at)}` }]))
  return { ...spec, formId: newFormId(), inputs, ...(consents.length && { fieldLabels: { ...spec.fieldLabels, ...fieldLabels } }),
    primary: { ...spec.primary, fields: Object.fromEntries(Object.entries(fields).flatMap(([field, own]) => {
      const name = Object.keys(inputs).find(one => field === `${one}Label`)
      return name ? textsOfInput(name, inputs[name]!).map(text => [text, texts[text]!]) : Object.hasOwn(texts, field) ? [] : [[field, own]]
    })) },
    preview: { ...spec.preview, primary: { ...spec.preview?.primary as Record<string, unknown>, ...moreTexts(form) } } }
}
