import ts from "typescript"
import type { AllowedCodeResult, CompareResult } from "./check-types"
import { contentsTag } from "./compare-block"

/** One fault that AI can repair: its line, as check | place | expected | found. `same` is equal in two answers when the
 * same thing is wrong at the same place in both. Without it the line is no fault, but a wish beside one. */
export type RepairFault = { line: string; same?: string }

/** `at`: the place and what is wrong there, in a form that stays the same when the code around it changes. */
export function repairFault(columns: readonly [check: string, place: string, expected: string, found: string], at?: string): RepairFault {
  return { line: columns.map(text => text.replace(/\s+/g, " ").replace(/(?<!\S)\|(?!\S)/g, "¦").trim()).join(" | "), ...(at !== undefined && { same: `${columns[0]} ${at}` }) }
}

/** The field of the tag at an offset, or else the tags around it, each with its number among its neighbours, and the words there. */
export function tagAt(body: string, offset: number) {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let at = ""
  const visit = (node: ts.Node) => {
    if (offset < node.getStart(file) || offset >= node.end) return
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
    if (tag) {
      const path = /\bfieldPath=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(tag.getText(file))
      const beside = ts.isJsxElement(node.parent) ? node.parent.children.filter(child => !ts.isJsxText(child)) : []
      at = path?.[1] ?? path?.[2] ?? `${at}/${tag.tagName.getText(file)}${beside.indexOf(node as ts.JsxElement)}`
    } else if (ts.isJsxText(node)) at += ` ${node.text.trim()}`
    ts.forEachChild(node, visit)
  }
  visit(file)
  return at
}
const withoutOffset = (text: string) => text.replace(/ at offset \d+/g, "")

/** What the refused code of a block needs. `body`: the text that was checked, so the adapted and tidied one of `finalBlock`,
 * not the answer of the AI: its offsets are others. */
export function codeFaults({ body, faults, refused }: AllowedCodeResult & { body: string; faults: readonly string[] }): RepairFault[] {
  return [...refused.map(({ code, what, offset }) =>
    repairFault([code, `offset ${offset} of the jsx: ${body.slice(offset).replace(/\s+/g, " ").slice(0, 80)}`, "allowed code", what], `${tagAt(body, offset)} ${what}`)),
  ...faults.map(fault => repairFault(["code", "the jsx", "allowed code", fault], withoutOffset(fault)))]
}

/** The differences from the paste, and each tag that the comparison cannot decide and that could go. What is wrong is what
 * the paste asks for: another wrong answer to it is the same fault. Of a thing too many, only `found` tells which one. */
export function pasteFaults({ faults, notCompared }: CompareResult): RepairFault[] {
  return [...faults.map(({ check, place, path, expected, found }) =>
    repairFault([check, [place && `line ${place.line} of the paste`, path].filter(Boolean).join(", ") || "the block", expected, found],
      [place?.start ?? path ?? "", expected, ...(/^(?:added|class-added|typed-in-code)$/.test(check) ? [withoutOffset(found)] : [])].join(" "))),
  ...notCompared.filter(({ reason }) => reason === contentsTag).map(({ what }) =>
    repairFault(["not-compared", "the block", "the same block without this tag", what]))]
}
