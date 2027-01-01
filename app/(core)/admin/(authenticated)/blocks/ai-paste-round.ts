import "server-only"

// One round of AI for a pasted section: the first answer, or one repair. The browser starts each round with a request of
// its own, because the login lives 60 seconds and a running request cannot renew it. Between two rounds it has only an id:
// the paste, the answer, its faults and the number of rounds stay on the server.

import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { holdAnswer } from "@/app/(sim)/block-sim/from-code/held"
import { validate, type Paste } from "@/app/(sim)/block-sim/from-code/paste-input"
import { MAX_MARKUP_CHARS } from "@/convex/lib/agents/markup"
import { api } from "@/convex/_generated/api"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { fetchAuthQuery } from "@/lib/auth/server"
import { aiBlockFrom, readPaste } from "@/lib/blocks/authoring/code/answer-block"
import { formLines } from "@/lib/blocks/authoring/code/form-block"
import { cardLinkLines } from "@/lib/blocks/authoring/code/card-links"
import { checkBlockName, diagnostic, hasCodeName, noAnswer, pasteRefusals, sizeWarning, type Reason } from "@/lib/blocks/authoring/code/paste-feedback"
import { buildableScript, isInstalled, keepScript, marksWithoutPlace } from "@/lib/blocks/authoring/code/keep-script"
import { keepCss } from "@/lib/blocks/authoring/code/keep-css"
import { withLooseCss } from "@/lib/blocks/authoring/code/loose-css"
import { withoutIconShapes } from "@/lib/blocks/authoring/code/content-list"
import { notCopied, type NotCopied } from "@/lib/blocks/authoring/code/not-copied"
import { pastedHtml, type FromReact } from "@/lib/blocks/authoring/code/react-paste"
import { readAiAnswer } from "@/lib/blocks/authoring/code/read-answer"
import type { RepairFault } from "@/lib/blocks/authoring/code/repair"
import { findBlockCreationReferenceConflicts } from "@/lib/blocks/authoring/create"
import { assertNameUnused, BlockNameReservedError, isBlockNameError, type BlockNameUnverifiedError } from "@/lib/blocks/authoring/name-reservation"
import { pastePrompt } from "@/lib/blocks/authoring/paste-prompts"
import { readManifest } from "@/lib/blocks/authoring/registration"
import { requireInstallationOwner } from "@/lib/owner-server"
import { blockPaths, blockScriptPaths, isSiteBlockWritable, pastedCssPath } from "@/lib/site/paths"
import { BlockCreatorSetupError, prepareBlockCreatorRun } from "./ai-creator-run"

/** `press`: the id of one press of Preview, made by the browser. */
export type PasteRoundInput = { press: string; pasted: Paste } | { id: string }

export type PasteRound =
  /** The block that the server holds, as `previewAnswerAction` gives it, and what it could not take over.
   * `designOnly`: a part of a described section needs a script, which the block does not have. `hasScript`: the paste brought its script. */
  | { status: "held"; nonce: string; until: number; type: string; notCopied: NotCopied; designOnly?: true; hasScript?: true }
  /** The answer has faults. The id starts the repair, once. */
  | { status: "next"; id: string }
  /** `nameInfo`: the sentence of Create about this name, which the screen shows in place of `reasonInfo`. */
  | { status: "refused"; reason: string; reasonInfo: Reason; details: string[]; nameInfo?: NameInfo }
type NameInfo = { key: "nameReserved" | "nameUnverified"; name: string }

export const HOUR = 3600000
const MAX_ROUNDS = 3
/** What a next round needs. Its kind is kept with it: the id of a description starts no round of a paste, or the reverse. */
type Waiting = { answer: string; rounds: number; until: number } & (
  /** `pasted`: always HTML. `react`: what the reader saw, when it was written from a React paste. */
  | { kind: "paste"; pasted: Paste; react?: FromReact; faults: RepairFault[] }
  /** Without `faults` the answer is paid and read, and only its name is not checked yet. */
  | { kind: "description"; described: string; name: string; faults?: string[]; designOnly?: true })
const WAITING = Symbol.for("formulacms.pasteRounds")
/** On `globalThis`, because `next dev` loses the state of a module when it compiles again. */
export function waiting(): Map<string, Waiting> {
  const scope = globalThis as typeof globalThis & { [WAITING]?: Map<string, Waiting> }
  const all = (scope[WAITING] ??= new Map())
  for (const [id, { until }] of all) if (until < Date.now()) all.delete(id)
  return all
}
/** Uses an id up, in one step: of two tabs that send the same id, one gets the round. */
export function take<Kind extends Waiting["kind"]>(id: string, kind: Kind) {
  const found = waiting().get(id)
  if (found?.kind !== kind) return
  waiting().delete(id)
  return found as Extract<Waiting, { kind: Kind }>
}
const PRESSED = Symbol.for("formulacms.pastePresses")
/** One press of Preview pays once, also when its request arrives twice. */
export function firstTime(press: string) {
  const scope = globalThis as typeof globalThis & { [PRESSED]?: Map<string, number> }
  const all = (scope[PRESSED] ??= new Map())
  for (const [old, until] of all) if (until < Date.now()) all.delete(old)
  return !all.has(press) && !!all.set(press, Date.now() + HOUR)
}

export const refused = (reason: string, reasonInfo: Reason, details = [reason], nameInfo?: NameInfo): PasteRound => ({ status: "refused", reason, reasonInfo, details, nameInfo })
/** The sentence of Create about this name. */
export const nameRefused = ({ message, key, type }: BlockNameReservedError | BlockNameUnverifiedError) =>
  refused(message, diagnostic(message), undefined, { key, name: type })
export const notAnswered = () => refused(noAnswer, { key: "code.noAnswer" })
const tooLong = () => refused(sizeWarning, { key: "code.pasteLimit" })
/** The text of the error stays in the log of the server. */
function failed(error: unknown) {
  console.error("[block-creator] no answer for a paste: " + (error instanceof Error ? error.message : String(error)))
  return notAnswered()
}

/** The name, or the name with the first number that is free: in the files, and on the pages and in their history.
 * A name that no block can have comes back as it is: the check of the block says why. */
export async function freeName(label: string, root = process.cwd()) {
  const registered = new Set((await readManifest(root)).map(({ type }) => type))
  for (let n = 1; ; n++) {
    const name = n === 1 ? label.trim() : `${label.trim()} ${n}`
    const checked = checkBlockName(name)
    if (!name || "reason" in checked || !/^[a-z]/.test(checked.type)) return label
    const { type } = checked
    const { descriptor, renderer, style } = blockPaths(type, root)
    if ([descriptor, renderer, style, ...Object.values(blockScriptPaths(type, root)), pastedCssPath(type, root)].some(path => existsSync(join(root, path)))) continue
    if (registered.has(type) || !isSiteBlockWritable(type, root, true) || (await findBlockCreationReferenceConflicts(type, root)).length) continue
    try {
      await assertNameUnused(type, type => fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type }))
      return name
    } catch (error) {
      if (!(error instanceof BlockNameReservedError)) throw error
    }
  }
}

/** The script of the block, and what its site owner must know about it beside what the block could not take over. */
function scriptOf({ script, lost }: ReturnType<typeof keepScript>, { body, notCopied: before }: { body: string; notCopied: NotCopied }) {
  const missing = script ? buildableScript(script, isInstalled).missing.map(value => ({ key: "script-package" as const, value, at: Infinity })) : []
  return { script, notCopied: [...before, ...notCopied([...lost, ...(script ? marksWithoutPlace(script, body) : []), ...missing], [])] }
}

/** Throws the reason of `signal` when it is cancelled: then nothing is held and no other round can start. */
export async function runPasteRound(input: PasteRoundInput, signal: AbortSignal): Promise<PasteRound> {
  assertLocalDevelopment("Block authoring in the admin")
  await requireInstallationOwner("Only the installation owner can author blocks.")
  const last = "id" in input ? take(input.id, "paste") : undefined
  if ("id" in input && !last) return notAnswered()
  const pasted = "id" in input ? last!.pasted : input.pasted
  validate(pasted)
  if ("press" in input && !firstTime(input.press)) return notAnswered()
  const [field, , from] = pasted
  let [, name] = pasted
  if (field.trim().length > MAX_MARKUP_CHARS) return tooLong()
  // From here a React paste is an HTML paste: for AI, the repair, the held block and its other versions.
  const given = last ? { ok: true as const, html: field, react: last.react } : pastedHtml(withLooseCss(field))
  if (!given.ok) return refused(given.reason, given.reasonInfo, given.details)
  const { html: code, react } = given
  let kept: ReturnType<typeof keepScript>, look: Awaited<ReturnType<typeof keepCss>>, read: Awaited<ReturnType<typeof readPaste>>
  try {
    // All such names have one code name, so another name does not help the site owner. A number does.
    if (!last && !hasCodeName(name)) name = await freeName(name)
    // Trimmed once, for AI and for the comparison: the faults name lines of the text that AI got.
    // AI never sees the script and the own CSS of the paste. They go into files of their own when the block is created.
    const { type = "" } = checkBlockName(name) as { type?: string }
    look = react ? { paste: code.trim(), lost: [] } : await keepCss(code.trim(), type)
    kept = react ? { paste: look.paste, lost: [] } : keepScript(look.paste, look.css)
    if (kept.paste.length > MAX_MARKUP_CHARS) return tooLong()
    read = await readPaste(kept.paste, name, undefined, react, look.css)
    if (!read.ok) return refused(read.reason, read.reasonInfo, read.details)
    // A name that Create would refuse pays for nothing. Create asks again: the answer can change.
    if (!last) await assertNameUnused(read.type, type => fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type }))
  } catch (error) {
    if (!isBlockNameError(error)) throw error
    return nameRefused(error)
  }

  const { paste } = kept, { css } = look
  let run: Awaited<ReturnType<typeof prepareBlockCreatorRun>>
  try {
    run = await prepareBlockCreatorRun("renderer-jsx")
  } catch (error) {
    // AI is off or its connection is gone. The sentence is that of the Prompt tab.
    if (error instanceof BlockCreatorSetupError) return refused(error.message, diagnostic(error.message))
    return failed(error)
  }
  signal.throwIfAborted()
  let text: string
  try {
    ({ text } = await run({
      // The text was proven as one prompt. Codex and the Anthropic API refuse an empty system text.
      systemPrompt: "Answer the request.",
      prompt: pastePrompt(read.code, last && { answer: last.answer, faults: last.faults.map(({ line }) => line) },
        read.list.leftOut.filter(({ code }) => code === "hidden-part"), cardLinkLines(read.list), !!css, withoutIconShapes(read.code, read.list), formLines(read.code)),
      images: [], signal,
    }))
  } catch (error) {
    signal.throwIfAborted()
    return failed(error)
  }

  let faults: RepairFault[]
  const answer = readAiAnswer(text)
  if (answer.ok) {
    const block = await aiBlockFrom(paste, name, answer.answer, undefined, react, css)
    signal.throwIfAborted()
    faults = block.faults
    // A line without `same` is a wish: it goes with the faults, and starts no round alone.
    if (!faults.some(({ same }) => same !== undefined)) return block.ok
      ? { status: "held", ...holdAnswer([kept.script || look.paste !== code.trim() ? paste : code, name.trim(), from], answer.answer,
        { ...block, ...scriptOf({ ...kept, lost: [...look.lost, ...kept.lost] }, block), css: css && { source: css.source, fonts: css.fonts } }) }
      : refused(block.reason, block.reasonInfo, block.details)
  } else faults = answer.faults
  signal.throwIfAborted()
  const rounds = (last?.rounds ?? 0) + 1
  const again = last?.faults.some(({ same }) => same !== undefined && faults.some(fault => fault.same === same))
  if (rounds === MAX_ROUNDS || again) return refused(pasteRefusals["code.noTailwind"], { key: "code.noTailwind" })
  const id = randomUUID()
  waiting().set(id, { kind: "paste", pasted: [code, name, from], react, answer: text, faults, rounds, until: Date.now() + HOUR })
  return { status: "next", id }
}
