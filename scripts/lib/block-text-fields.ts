import {
  readBlockDefinition,
  type InstalledBlockType,
} from "@/convex/lib/blocks"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import { optionText } from "@/convex/lib/blocks/formInputs"
import { isEditorialTextPrimitive } from "@/convex/lib/blocks/primitives"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { walkValue } from "@/convex/lib/blocks/walk"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"

/**
 * Every editorial text field of the block's sample, chosen and ordered as the
 * simulator's `sampleFields` does, so field 11 here is field 11 there. The
 * descriptor says whether the block has text at all, so a block whose text
 * lost its markers still fails the check.
 */
export function sampleTextPaths(type: InstalledBlockType): string[] {
  const def = readBlockDefinition(type)
  const block = createSampleBlock(type) as { primary: unknown; items?: unknown }
  const paths: string[] = []
  const visit: Parameters<typeof walkValue>[2] = ({ def, value, path, key }) => {
    if (typeof value === "string" && key !== "icon" && isEditorialTextPrimitive(def))
      paths.push(path.replace(/\[(\d+)\]/g, ".$1"))
  }
  walkValue(def.primary, block.primary, visit, "primary")
  if (def.items) walkValue(def.items, block.items, visit, "items")
  return paths
}

/** Every option of a choice in the block's sample, with its words. */
export function sampleOptions(type: InstalledBlockType) {
  const { inputs = {} }: Pick<BlockDescriptorStructure, "inputs"> = readBlockDefinition(type)
  const { primary } = createSampleBlock(type) as { primary: Record<string, unknown> }
  return Object.entries(inputs).flatMap(([name, input]) => input.kind !== "choice" ? [] : input.options.map((value) => {
    const key = optionText(name, value)
    return { path: `primary.${key}`, name, value, words: String(primary[key] ?? "") }
  }))
}

/**
 * Executed in the browser: every field whose words are drawn in its own host.
 * The words of an input are its placeholder; those of a list are its line without a value.
 */
export function drawnTextHosts(): { path: string; input: boolean }[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-sim-field]")).flatMap((host) => {
    const input = host.matches("input,textarea,select")
    const words = !input ? host.textContent : host.matches("select") ? host.querySelector('option[value=""]')?.textContent : host.getAttribute("placeholder")
    return /\S/.test(words ?? "") ? [{ path: host.dataset.simField!, input }] : []
  })
}

/**
 * Executed in the browser: the options that the drawn list of their choice shows with exactly their words,
 * as `optionsInLists` in lib/blocks/authoring/verify-coverage.ts. An option without words has no line.
 */
export function drawnOptionPaths({ rootSelector, options }: {
  rootSelector: string; options: readonly { path: string; name: string; value: string; words: string }[]
}): string[] {
  const lists = Array.from(document.querySelector(rootSelector)?.querySelectorAll("select") ?? [])
  return options.filter(({ name, value, words }) => {
    const list = lists.find((list) => list.name === name)
    return list && (!words.trim() || Array.from(list.options).some((line) => line.value === value && line.textContent === words))
  }).map(({ path }) => path)
}

/**
 * What the check says about a block with no text fields.
 */
export function describeTextFields(
  type: string,
  paths: readonly string[]
): { note?: string; warning?: string } {
  if (!paths.length)
    return { note: `${type}: no text field to click; click checks skipped.` }
  return {}
}

/** A missing host may be excused only by the coverage check's own proof. */
export function classifyMissingTextFields(
  label: string, expected: readonly string[], actual: readonly string[],
  proofs: readonly { path: string; reason: string }[], absent: readonly string[] = []
): { notes: string[]; failures: string[] } {
  const notes: string[] = []
  const failures: string[] = []
  for (const path of expected) {
    if (actual.includes(path)) continue
    const proof = proofs.find((item) => item.path === path)
    if (proof && absent.includes(path)) notes.push(`${label} ${path}: ${proof.reason}`)
    else failures.push(`${label}: text field ${path} has no clickable text host.`)
  }
  return { notes, failures }
}

/** Only known empty samples can be excused without searching the rendered block. */
export function emptySampleTextPaths(samples: readonly { path: string; contract: string; value: string }[]): string[] {
  return samples.filter(({ contract, value }) => contract === "plain" ? !value.trim() : isRichTextEmpty(value))
    .map(({ path }) => path)
}

/**
 * Executed in the browser; return paths only, never the block's text.
 * Search is a tripwire, not coverage proof: normalized literal pieces catch
 * split nodes and substituted placeholders (including contact throttledError).
 * textContent includes CSS-hidden copy; attributes and portals outside this
 * root are not searched. Values with no searchable literal cannot be excused.
 */
export function absentSampleTextPaths(input: {
  rootSelector: string; samples: readonly { path: string; value: string }[]
}): string[] {
  const root = document.querySelector(input.rootSelector)
  if (!root) return []
  const rendered = (root.textContent ?? "").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase()
  return input.samples.filter(({ value }) => {
    const pieces = value.split(/\{[^{}]*\}/g)
      .map((piece) => piece.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase())
      .filter((piece) => piece.length > 0)
    return pieces.length > 0 && !pieces.some((piece) => rendered.includes(piece))
  }).map(({ path }) => path)
}
