import * as LucideIcons from "lucide-react"
import ts from "typescript"
import { BLOCK_GROUPS } from "@/lib/blocks/builder"
import { promptRefusals, type PromptRefusal } from "../paste-prompts"
import type { AiAnswer } from "./answer-block"
import { repairFault, tagAt, type RepairFault } from "./repair"

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

type Read = { ok: true; answer: AiAnswer } | { ok: false; faults: RepairFault[] }

/** Reads what AI sent: exactly one json block, then one jsx block. Words around them say nothing. Each fault says what cannot be read. */
export const readAiAnswer = (text: string): Read => readBlocks(text).read

/** `definition`: what the json block holds, also when the answer has a fault. */
function readBlocks(text: string): { read: Read; definition?: unknown } {
  const faults: RepairFault[] = []
  const wrong = (place: string, expected: string, found: string, at = `${place} ${found}`) => { faults.push(repairFault(["answer", place, expected, found], at)) }
  const blocks: { name: string; lines: string[] }[] = []
  let open: (typeof blocks)[number] | undefined
  for (const line of text.split(/\r?\n/)) {
    const name = /^\s*```(\S*)\s*$/.exec(line)?.[1]
    if (open && name === "") open = undefined
    else if (open) open.lines.push(line)
    else if (name !== undefined) blocks.push(open = { name, lines: [] })
  }
  // Each name by itself: one block can have the name "json,jsx".
  if (open || blocks.length !== 2 || blocks[0]!.name !== "json" || blocks[1]!.name !== "jsx")
    wrong("the answer", "one json block, then one jsx block", [
      blocks.length ? `the blocks: ${blocks.map(({ name }) => name || "one without a name").join(", ")}` : "no block",
      ...open ? ["the last block has no end"] : []].join("; "))
  const [json, jsx] = ["json", "jsx"].map(name => {
    const [one, ...more] = blocks.filter(block => block.name === name)
    return more.length ? undefined : one?.lines.join("\n").trim()
  })

  let definition: unknown
  if (json !== undefined) try {
    definition = JSON.parse(json)
    if (!isObject(definition) || !isObject(definition.fields) || !isObject(definition.sample))
      wrong("the json block", 'an object with the objects "fields" and "sample"', "another value")
  } catch (error) {
    const { message } = error as Error
    // The place in a form that stays: the last name before it.
    const [counted, position] = / in JSON at position (\d+).*$/.exec(message) ?? []
    const name = counted && [...json.slice(0, Number(position)).matchAll(/"([^"]*)"\s*:/g)].at(-1)?.[1]
    wrong("the json block", "json that can be read", message, `the json block ${name ?? ""} ${message.replace(counted ?? "", "")}`)
  }
  if (jsx !== undefined) {
    const file = ts.createSourceFile("block.tsx", jsx, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const [first] = (file as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics
    const message = first && ts.flattenDiagnosticMessageText(first.messageText, " ")
    if (message) wrong(`the jsx block: ${jsx.slice(first.start).slice(0, 80)}`, "jsx that can be read", message, `the jsx block ${tagAt(jsx, first.start)} ${message}`)
    else if (!jsx) wrong("the jsx block", "one <section>", "an empty block")
  }
  if (faults.length) return { read: { ok: false, faults }, definition }
  const { fields, sample } = definition as Pick<AiAnswer, "fields" | "sample">
  return { read: { ok: true, answer: { fields, sample, body: jsx!, ...beside(definition as Record<string, unknown>) } }, definition }
}

/** What the picker shows of a block. An unknown icon or group is left out, not repaired: the block gets the usual one. */
function beside({ label, description, icon, group }: Record<string, unknown>): Partial<AiAnswer> {
  return {
    ...typeof label === "string" && { label }, ...typeof description === "string" && description.trim() && { description },
    ...typeof icon === "string" && /^[A-Z]/.test(icon) && icon in LucideIcons && { icon },
    ...BLOCK_GROUPS.some(({ id }) => id === group) && { group: group as string },
  }
}

/** Reads the answer to a description: a block, or one json object that refuses with a code of our list.
 * `designOnly`: AI says that a part of the section needs a script. It stands beside the faults too, for the repair. */
export function readPromptAnswer(text: string): Read & { designOnly?: true } | { ok: false; refused: PromptRefusal } {
  const only = /^\s*(?:```(?:json)?\s*\n)?(\{[^]*\})\s*(?:```\s*)?$/.exec(text)?.[1]
  let refused: unknown
  try { refused = only && JSON.parse(only).refused } catch { /* Not one json object. */ }
  if (refused === undefined || !only) {
    const { read, definition } = readBlocks(text)
    const designOnly = isObject(definition) ? definition.designOnly : undefined
    if (designOnly === undefined) return read
    if (designOnly === true) return { ...read, designOnly }
    return { ok: false, faults: [...read.ok ? [] : read.faults, repairFault(["answer", '"designOnly"', "true, or left out", JSON.stringify(designOnly)])] }
  }
  if (typeof refused === "string" && Object.hasOwn(promptRefusals, refused)) return { ok: false, refused: refused as PromptRefusal }
  return { ok: false, faults: [repairFault(["answer", '"refused"', `one of ${Object.keys(promptRefusals).join(", ")}, or a block`, JSON.stringify(refused)])] }
}
