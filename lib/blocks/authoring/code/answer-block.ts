import "server-only"

import { isSentByEnter } from "../../../../convex/lib/blocks/formInputs"
import { resolveFieldContract } from "../../../../convex/lib/richtext/contracts"
import { exceedsServerActionBody } from "../../../server-action-body-limit"
import { assertSiteBlockWritable } from "../../../site/paths"
import { findBlockCreationReferenceConflicts } from "../create"
import { emptySampleFields, withUnnamedLinks } from "../factory-policy"
import { parseBlockSpecJson, parseProposedBlockSpecJson, previewBlockSpecPersistence, siteSpacingRemStep } from "../persist"
import { admitReferenceImage, type ReferenceImage } from "../reference"
import { readManifest } from "../registration"
import { aiRendererResult, fromCodeCannotAdapt } from "../renderer-expression-rule"
import type { BlockSpec, FieldSpec } from "../scaffold"
import { assertBlockWritesReady } from "../write-lock"
import { withFrames, withoutFrames } from "./css-pictures"
import { finalBlock, finalBlockWithoutPaste, hasPastedCss, styleOf, withButtonBoxes, withCaptionsInFigures, withLabelSpans, type FinalBlock } from "./adapt-paste"
import type { CompareResult, ContentList } from "./check-types"
import { compareBlock, tooManyCells } from "./compare-block"
import { readContentList } from "./content-list"
import { formIn, moreTexts, withInputLabels, withInputs, withPastedInputs } from "./form-block"
import { inputsOfForm } from "./form-inputs"
import { withInlineTexts } from "./inline-texts"
import { isReactPaste } from "./is-react-paste"
import type { PastedCss } from "./keep-css"
import { notCopied, type Lost, type NotCopied } from "./not-copied"
import { parseBlockHtml } from "./parse-html"
import { checkBlockName, diagnostic, linkReason, pasteRefusals, reasonOf, sizeWarning, syntaxWarning, type Reason } from "./paste-feedback"
import { pasteRefusal, undrawnNames } from "./paste-refusal"
import { differences, type FromReact } from "./react-paste"
import { readRichText } from "./read-block"
import { codeFaults, pasteFaults, repairFault, tagAt, type RepairFault } from "./repair"
import { sampleFitsPublication, tooLargeToPublish } from "./sample-publication"
import { reachedButtons } from "./script-reach"
import { partFaults } from "./site-parts"
import { withTitleFont } from "./site-styles"
import { withClasses } from "./tag-styles"
import { insideBody, preparedPaste, takeOut } from "./take-out"
import { isSyntaxError } from "./tree"

/** What AI writes for one block. The name and what stands beside it count only for a block without a paste. */
export type AiAnswer = { fields: Record<string, FieldSpec>; sample: Record<string, unknown>; body: string } &
  Partial<Pick<BlockSpec, "label" | "description" | "icon" | "group">>
/** The finished block: what is held, shown and saved. */
export type AiBlock = { spec: BlockSpec; body: string; styleSource: string }
type Refused = { ok: false; reason: string; reasonInfo: Reason; details: string[] }

const refused = (reason: string, reasonInfo: Reason, details = [reason]): Refused => ({ ok: false, reason, reasonInfo, details })
const thrown = (cause: unknown) => {
  const error = cause instanceof Error ? cause : new Error(String(cause))
  return refused(error.message, reasonOf(error))
}
const cannotAdapt = (details: string[]) => refused(fromCodeCannotAdapt, { key: "code.cannotAdapt" }, details)

const compared = (paste: ContentList, spec: BlockSpec, body: string) =>
  compareBlock(paste, { fields: spec.primary.fields, sample: spec.preview?.primary as Record<string, unknown>, body })

/** The sample with each drawing of the paste in the icon field that shows it (`compareBlock`): AI never sees or writes one. */
function withPastedIcons(spec: BlockSpec, icons: CompareResult["icons"] = []): BlockSpec {
  if (!icons.length) return spec
  const preview = structuredClone(spec.preview)
  for (const { path, drawn } of icons) {
    const names = path.split(/[.[\]]+/).filter(Boolean), last = names.pop()!
    const host = names.reduce<unknown>((value, name) => (value as Record<string, unknown> | undefined)?.[name], preview) as Record<string, unknown> | undefined
    if (host?.[last] === "") host[last] = drawn
  }
  return { ...spec, preview }
}

/** One structural row for each link with a label. */
const linkRows = (fields: AiAnswer["fields"], path: string): NonNullable<BlockSpec["coverage"]> =>
  Object.entries(fields ?? {}).flatMap(([name, field]) =>
    field?.kind === "link" && field.config?.pairsWith ? [{ path: `${path}.${name}`, status: "structural" as const, reason: linkReason }]
      : field?.kind === "list" && field.item?.kind === "group" ? linkRows(field.item.fields, `${path}.${name}[]`) : [])

/** Each rich text of a sample: its path, and what AI wrote beside what the cleaning of the sample made of it. */
function richTexts(fields: AiAnswer["fields"], raw: unknown, clean?: unknown, path = "primary"): { path: string; title: boolean; was: ReturnType<typeof readRichText>; is: ReturnType<typeof readRichText> }[] {
  return Object.entries(fields ?? {}).flatMap(([name, field]) => {
    const [was, is] = [raw, clean].map(from => (from as Record<string, unknown> | undefined)?.[name])
    const at = /^\d+$/.test(name) ? `${path}[${name}]` : `${path}.${name}`
    if (field?.kind === "group") return richTexts(field.fields, was, is, at)
    if (field?.kind === "list" && field.item) return (Array.isArray(was) ? was : []).flatMap((row, i) =>
      richTexts({ [i]: field.item }, { [i]: row }, { [i]: (is as unknown[] | undefined)?.[i] }, at))
    if (field?.kind !== "richText") return []
    const title = resolveFieldContract(field.config).contract === "title"
    const [first, last] = [was, is].map(value => readRichText(typeof value === "string" ? value : JSON.stringify(value ?? ""), title))
    return [{ path: at, title, was: first!, is: last! }]
  })
}
/** The words, the paragraphs, the line breaks and the marks of a rich text, each with its place. A title loses its links and its empty lines. */
const heart = ({ value, paragraphs, breaks, parts }: ReturnType<typeof readRichText>, title: boolean) =>
  JSON.stringify([value, paragraphs, title ? [...new Set(breaks?.map(({ at }) => at))].filter(at => at && at < value.length) : breaks, parts.filter(({ mark }) => !title || mark !== "link")])

/** A name whose files are not free. No repair of an answer helps here. */
async function takenName(type: string, root: string): Promise<Refused | undefined> {
  assertSiteBlockWritable(type, root, true)
  const [taken] = await findBlockCreationReferenceConflicts(type, root)
  if (taken) return refused(`A source reference already exists at ${taken}.`, { key: "code.referenceExists", values: { path: taken } })
}

const hasAddress = "a link in a text has an address"
/** A text of the answer that cannot stay as it is written. */
type WrongText = { path: string; what: string }
const wrongTexts = (wrong: WrongText[]) => cannotAdapt(wrong.map(({ path, what }) => `${path}: ${what}`))

/** Every answer of AI comes in here, for a paste, a picture or a description. */
function readable(given: AiAnswer): AiAnswer {
  const answer = withInlineTexts(given)
  return { ...answer, body: withoutFrames(answer.body) }
}

/** Reads the answer as the definition of a new block. The answer is not trusted: whatever Save would not accept is a
 * refusal, and `wrong` has each text that the block may not take over. */
function readAnswer(
  answer: AiAnswer, identity: Pick<BlockSpec, "type" | "label" | "description" | "icon" | "group">,
): { spec: BlockSpec; wrong: WrongText[] } | { spec?: undefined; wrong: WrongText[]; unread: Refused } {
  let wrong: WrongText[] = []
  try {
    // The cleaning takes every address away, so they are looked up before it.
    wrong = richTexts(answer.fields, answer.sample).filter(({ was }) => was.address).map(({ path }) => ({ path, what: hasAddress }))
    const coverage = linkRows(answer.fields, "primary")
    const { spec } = parseProposedBlockSpecJson(JSON.stringify({
      ...identity,
      primary: { kind: "group", fields: answer.fields }, preview: { primary: answer.sample },
      ...(coverage.length ? { coverage } : {}),
    }))
    // Create uses the cleaned text, so it must say what AI wrote (and what the comparison with a paste sees).
    const other = richTexts(spec.primary.fields, answer.sample, spec.preview?.primary)
      .filter(({ was, is, title }) => !was.address && heart(was, title) !== heart(is, title))
    return { spec, wrong: [...wrong, ...other.map(({ path }) => ({ path, what: "the cleaning of the text changes its words, its paragraphs or its marks" }))] }
  } catch (error) {
    return { wrong, unread: thrown(error) }
  }
}

/** Runs all that Save does to the block, so that nothing changes after it is shown. */
async function finishBlock(
  spec: BlockSpec, body: string, root: string, finish: (body: string, again: boolean) => FinalBlock,
): Promise<({ ok: true } & AiBlock) | Refused & { refusedCode?: Extract<FinalBlock, { ok: false }> }> {
  let final = finish(body, false)
  // Save may still take a guard out of the final text. Then the new text goes through the same rules, once.
  for (let again = false; ; again = true) {
    if (!final.ok) return {
      ...cannotAdapt([...final.faults, ...final.refused.map(({ code, what, offset }) => `${code}: ${what} at offset ${offset}`)]), refusedCode: final,
    }
    const { savedBody, conflicts: [conflict] } = await previewBlockSpecPersistence(spec, { rendererBody: final.body, root })
    if (conflict) return refused(conflict, diagnostic(conflict))
    if (savedBody === final.body) return sampleFitsPublication(spec)
      ? { ok: true, spec, body: savedBody, styleSource: final.styleSource }
      : refused(tooLargeToPublish, { key: "code.tooLargeToPublish" })
    if (again || savedBody === undefined) return cannotAdapt(["Save would change the finished text"])
    final = finish(savedBody, true)
  }
}

/** The name for a block, or why no block can have it. */
function readName(name: string): { ok: true; type: string; label: string } | Refused {
  const identity = checkBlockName(name)
  if ("reason" in identity) return refused(identity.reason, identity.reasonInfo)
  // The definition says the same, but only after a paid answer.
  if (!identity.label) return thrown("Invalid BlockSpec: label must be a non-empty string")
  if (!/^[a-z]/.test(identity.type)) return thrown("Invalid BlockSpec: type must be kebab-case")
  return { ok: true, ...identity }
}

/** What stops a block from a description before AI is paid: an unfinished change to a block, or a typed `name` that no
 * block can have. AI could repair neither. */
export function beforeDescription(name: string, root = process.cwd()): Refused | undefined {
  try {
    assertBlockWritesReady(root)
    const named = name && readName(name)
    if (named && !named.ok) return named
  } catch (error) {
    return thrown(error)
  }
}

/** Reads a paste and the name for its block. Whatever it refuses, no answer of AI can repair: ask it before a paid call.
 * `code`: the prepared paste. `lost`: what a block of this site cannot have of the paste, whatever AI answers.
 * `react`: what the reader saw when `paste` was written from React (`pastedHtml`). `css`: what `keepCss` set aside of `paste`. */
export async function readPaste(
  paste: string, name: string, root = process.cwd(), react?: FromReact, css?: PastedCss,
): Promise<{ ok: true; type: string; label: string; code: string; lost: Lost[]; list: ContentList } | Refused> {
  const identity = readName(name)
  if (!identity.ok) return identity
  if (exceedsServerActionBody([paste])) return refused(sizeWarning, { key: "code.pasteLimit" })
  try {
    const styled = withClasses(paste), inside = insideBody(styled.code)
    const { code, lost, cutOnly, moved } = takeOut(inside)
    // A wrong sign inside a part that was cut does no harm. A tag without its end does: the cut may have taken too much.
    const tree = parseBlockHtml(inside), form = formIn(code)
    const warnings = tree.warnings.filter(warning => !(form && warning.code === "form-mostly") &&
      (!isSyntaxError(warning) || warning.code === "missing-end-tag" || cutOnly[warning.range.start] === inside[warning.range.start]))
    if (warnings.some(isSyntaxError)) return refused(syntaxWarning, { key: "code.syntax" })
    // A script names a button by a class of the paste as it came.
    const read = readContentList(code, reachedButtons(paste).map(styled.at).map(start =>
      moved.reduce((at, part) => start >= part.start && start < part.end ? at + part.by : at, start)))
    const nothing = !read.ok && read.refused.code === "empty" && (["form", "table"] as const).find(cut => lost.some(({ key }) => key === cut))
    const refusal = await pasteRefusal(css?.asPasted ?? paste, { ...tree, warnings }, !!react) ?? (nothing && (nothing === "form" ? "code.mostlyForm" : "code.onlyTable"))
    if (refusal) return refused(pasteRefusals[refusal], { key: refusal })
    if (form && !form.sends.size && !isSentByEnter(inputsOfForm(form))) return refused(pasteRefusals["code.formWithoutButton"], { key: "code.formWithoutButton" })
    if (!read.ok || isReactPaste(inside)) return cannotAdapt([`the paste: ${read.ok ? "react" : read.refused.code}`])
    // The reader of React saw each `style`, so it is asked about the HTML as it was written.
    const asWritten = takeOut(insideBody(paste)).code, plain = react && readContentList(asWritten)
    const other = !react ? [] : plain?.ok ? differences(react.list, plain.list) : ["everything"]
    if (other.length) return cannotAdapt([`the HTML that was written from the React paste differs in: ${other.join(", ")}`])
    const { type } = identity
    if ((await readManifest(root)).some(entry => entry.type === type)) return thrown(`Block "${type}" is already registered.`)
    // The check of the finished block says the same, but only after a paid answer.
    assertBlockWritesReady(root)
    const drawings = read.list.items.flatMap(({ kind, drawn, place }): Lost[] => drawn === "not-kept" ? [{ key: kind === "icon" ? "icon-drawing" : "background-drawing", at: place.start }] : [])
    return await takenName(type, root) ?? { ...identity, code, lost: [...react?.lost ?? [], ...lost, ...drawings, ...(css ? [] : await undrawnNames(paste, asWritten)).map(one => ({ ...one, at: styled.at(one.at) }))], list: read.list }
  } catch (error) {
    return thrown(error)
  }
}

/** Makes the block of an AI answer for a paste. `faults`: everything that AI can repair, all at once; the differences from
 * the paste are those of the answer as AI gave it. A block can be made and still have such differences. A refusal without
 * faults is final. `notCopied`: what the block could not take over. */
export async function aiBlockFrom(paste: string, name: string, given: AiAnswer, root = process.cwd(), react?: FromReact, css?: PastedCss): Promise<
  ({ ok: true; faults: RepairFault[]; notCopied: NotCopied } & AiBlock) | Refused & { faults: RepairFault[] }
> {
  const final = (block: Refused) => ({ ...block, faults: [] })
  const read = await readPaste(paste, name, root, react, css)
  if (!read.ok) return final(read)
  const { type, label, lost, list } = read
  const unsaved = (block: Refused) => block.reason.split("\n").map(sentence =>
    repairFault(["answer", "the json block", "a definition that can be saved", sentence], sentence))
  try {
    const form = formIn(read.code), { answer, faults: ofForm } = form ? withPastedInputs(readable(given), form) : { answer: readable(given), faults: [] }
    const answered = readAnswer(answer, { type, label, description: label, icon: "Layers", group: "misc" })
    if (form && answered.spec) answered.spec = withInputs(answered.spec, form)
    const fields = answered.spec?.primary.fields ?? answer.fields
    // The product writes this itself too: before the comparison, which then finds the classes at their place.
    // An icon beside a text would take its size from the text. Here the pasted CSS gives it.
    const body = withFrames(withCaptionsInFigures(withLabelSpans(css ? answer.body.trim().replace(/ place="(?:left|right|tile)"/g, ' place="pasted"') : answer.body.trim())))
    const spacingRemStep = await siteSpacingRemStep(root)
    // A definition that cannot be read may also stop the two checks after it. Then they say nothing yet.
    const tried = <Result>(check: () => Result) => {
      try { return check() } catch (error) { if (answered.spec) throw error }
    }
    const result = tried(() => compareBlock(list, { fields, sample: form ? { ...answer.sample, ...moreTexts(form) } : answer.sample, body }))
    // Nothing was compared, so nothing may pass as right.
    if (result?.notCompared.some(({ what }) => what === tooManyCells)) return final(cannotAdapt([`the paste: ${tooManyCells}`]))
    // The product writes this itself, so AI never has to know it. The first tag stands before every link in it.
    const boxed = withButtonBoxes(body, result?.buttons, result?.ownRatios), made = form ? withInputLabels(boxed, form) : boxed
    // Before any check of the sample: a link that had no name in the paste may have none here.
    const spec = answered.spec && withPastedIcons(withUnnamedLinks(answered.spec, result?.unnamed ?? []), result?.icons)
    const finish = (body: string, again: boolean) => finalBlock({
      type, paste: list, body, firstTag: again && spec ? compared(list, spec, body).firstTag : result?.firstTag, fields, spacingRemStep,
    })
    const block = spec && await finishBlock(spec, made, root, finish).catch((error: unknown) => {
      // A file that cannot be read is no fault of the answer.
      if (error instanceof Error && "code" in error) throw error
      return { ...thrown(error), unsaved: true }
    })
    const checked = block ? !block.ok && "refusedCode" in block ? block.refusedCode : undefined : tried(() => finish(made, false))
    const code = checked && !checked.ok ? codeFaults(checked) : []
    if (block && !block.ok && !code.length && !("unsaved" in block)) return final(block)
    const ofParts = partFaults(body, root).map(({ at, what }) => repairFault(["site-part", "the jsx", "the part as in the paste", what], `${tagAt(body, at)} ${what}`))
    const differences = [...ofForm, ...ofParts, ...(result ? pasteFaults(result) : [])]
    if (block?.ok && !answered.wrong.length) return { ...block, faults: differences, notCopied: notCopied(lost, result!.allowed) }
    const texts = answered.wrong
      // The comparison names the address of a text that is drawn.
      .filter(({ path, what }) => what !== hasAddress || !result?.faults.some(fault => fault.check === "filled" && fault.path === path))
      .map(({ path, what }) => repairFault(["answer", path, "a text that can be saved as it is written", what], `${path} ${what}`))
    const refusal = answered.wrong.length ? wrongTexts(answered.wrong) : answered.spec ? block as Refused : answered.unread
    const { reason, reasonInfo, details } = refusal
    return { ok: false, reason, reasonInfo, details, faults: [
      ...(answered.spec ? block && "unsaved" in block ? unsaved(block) : [] : unsaved(answered.unread)), ...texts, ...code, ...differences] }
  } catch (error) {
    return final(thrown(error))
  }
}

/** Makes the block of an AI answer for a description or an image. Nothing is compared, so every link needs its name.
 * A refusal has every reason that can be known, for the repair. */
export async function aiBlockWithoutPaste(
  name: string, given: AiAnswer, image?: ReferenceImage, root = process.cwd(),
): Promise<({ ok: true } & AiBlock) | Refused> {
  const reasons = (block: Refused, more: string[] = []): Refused => {
    const details = [...new Set([...block.details.flatMap(detail => detail.split("\n")), ...more])]
    // The sentence of a paste says nothing here.
    return block.reason === fromCodeCannotAdapt ? refused(details.join("\n"), diagnostic(details.join("\n")), details) : { ...block, details }
  }
  try {
    const answer = readable(given)
    if (image) await admitReferenceImage(image)
    const named = (typeof answer.label === "string" && answer.label.trim()) || name.trim()
    if (!named) return thrown("Invalid BlockSpec: label must be a non-empty string")
    const identity = checkBlockName(named)
    if ("reason" in identity) return refused(identity.reason, identity.reasonInfo)
    const { type, label } = identity
    const { description = label, icon = "Layers", group = "misc" } = answer
    const answered = readAnswer(answer, { type, label, description, icon, group })
    const addresses = answered.wrong.filter(({ what }) => what === hasAddress)
    if (addresses.length) return reasons(wrongTexts(addresses))
    if (!answered.spec) return reasons(answered.unread)
    const { spec, wrong } = answered
    const taken = await takenName(type, root)
    if (taken || wrong.length) return reasons(taken ?? wrongTexts(wrong))
    const body = withTitleFont(withLabelSpans(answer.body.trim()), spec.primary.fields)
    const spacingRemStep = await siteSpacingRemStep(root)
    const block = await finishBlock(spec, body, root, body =>
      finalBlockWithoutPaste({ body, fields: spec.primary.fields, spacingRemStep, root })).catch(thrown)
    if (block.ok) return block
    // One fault hides the next: what the code may not hold, what Save refuses, and each field without content.
    const save = await previewBlockSpecPersistence(spec, { rendererBody: body, root }).then(() => [], error => thrown(error).reason.split("\n"))
    return reasons(block, [...save, ...emptySampleFields(spec)])
  } catch (error) {
    return reasons(thrown(error))
  }
}

/** The definition of a held block, or undefined when the block is not one that may be drawn. Everything is judged
 * again, because its file can be changed on disk, and drawing runs its code. */
export function heldSpec(paste: string, { spec: stored, body, styleSource }: AiBlock): BlockSpec | undefined {
  const spec = parseBlockSpecJson(JSON.stringify(stored), { newBlock: true })
  const read = readContentList(preparedPaste(paste))
  if (!read.ok || ![false, true].some(held => styleOf(spec.type, held, hasPastedCss(read.list), body) === styleSource) || aiRendererResult(body, spec.primary.fields).refused.length) return
  // The parse removes the marks of the links without a name: they come from our own comparison only.
  return withUnnamedLinks(spec, compared(read.list, spec, body).unnamed ?? [])
}

/** The same for a held block without a paste. Only the comparison is missing: all else that was checked is checked again. */
export async function heldSpecWithoutPaste({ spec: stored, body, styleSource }: AiBlock, root = process.cwd()): Promise<BlockSpec | undefined> {
  const spec = parseBlockSpecJson(JSON.stringify(stored), { newBlock: true })
  const final = finalBlockWithoutPaste({ body, fields: spec.primary.fields, spacingRemStep: await siteSpacingRemStep(root), root })
  if (styleSource || !final.ok || final.body !== body || !sampleFitsPublication(spec)) return
  // A name that was taken since then is no matter of the drawing. Save says it.
  if ((await previewBlockSpecPersistence(spec, { rendererBody: body, root })).savedBody === body) return spec
}
