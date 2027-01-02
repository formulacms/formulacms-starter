import { SPACING_SCOPES, unsafeSpacingOverride, type SpacingScreenSizes } from "./responsive-spacing"
import { findExpectedSpacingUtility, heldByCondition, isLook, isRich, operationGroup, placeBehindTheme, scopedSpacingSuffix } from "./spacing-operation"
import { createHash } from "node:crypto"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import { lintRendererSourceText } from "@/lib/blocks/authoring/renderer-source-lint"
import { BORDER_AXES, SPACING_AXES, CORNER_AXES, SITE_CORNER, TEXT_AXES, RICH_TEXT_AXES, COLOUR_AXES, LINE_AXES, THEME_AXIS, type StyleAxis } from "./map-target"
import {
  enumerateTweakLocations,
  type TweakClassLiteral,
  type TweakLocationEntry,
} from "./tweak-loc-core.cjs"

export const TWEAK_SCOPES = SPACING_SCOPES
export type TweakScope = (typeof TWEAK_SCOPES)[number]

export type ClassOperationGroup = ReturnType<typeof operationGroup>

export type ClassReplaceOperation = {
  kind: "class.replace"
  target: string
  tag: string
  scope: TweakScope
  group: ClassOperationGroup
  expected: string | null
  next: string
  sourceHash: string
  postcondition: { kind: "class-token"; value: string }
}

export type ClassRemoveOperation = {
  kind: "class.remove"
  target: string
  tag: string
  scope: TweakScope
  group: ClassOperationGroup
  expected: string
  sourceHash: string
  postcondition: { kind: "class-absent" }
}
export type ClassTweakOperation = ClassReplaceOperation | ClassRemoveOperation

export type ClassTweakDiff = {
  target: string
  tag: string
  scope: TweakScope
  group: ClassOperationGroup
  before: string
  after: string
}

export type ApplyClassOperationBatchResult =
  | {
      ok: true
      source: string
      applied: number
      diffs: ClassTweakDiff[]
    }
  | {
      ok: false
      code:
        | "invalid-operation"
        | "hash-mismatch"
        | "loc-stale"
        | "tag-mismatch"
        | "expected-mismatch"
        | "operation-conflict"
        | "overlapping-spans"
        | "renderer-lint"
        | "merge-conflict"
        | "unsafe-spacing"
        | "postcondition-mismatch"
      error: string
      targets?: string[]
    }

export function hashTweakSource(source: string): string {
  return createHash("sha256").update(source).digest("hex")
}

function operationAxis(group: string): StyleAxis | null {
  return [...SPACING_AXES, ...CORNER_AXES, SITE_CORNER, ...BORDER_AXES, ...TEXT_AXES, ...RICH_TEXT_AXES, ...COLOUR_AXES, ...LINE_AXES, THEME_AXIS, "opacity" as const].find((axis) => operationGroup(axis) === group) ?? null
}

function scopedAxisToken(token: string, scope: TweakScope, axis: StyleAxis): boolean {
  return typeof token === "string" && scopedSpacingSuffix(token, axis, scope) !== null
}

function validateOperation(
  operation: ClassTweakOperation
): ApplyClassOperationBatchResult | null {
  const axis = operationAxis(operation.group)
  if (
    !["class.replace", "class.remove"].includes(operation.kind) ||
    !axis ||
    !(TWEAK_SCOPES as readonly string[]).includes(operation.scope) ||
    // Component spellings are admitted only if source enumeration later finds
    // the exact tag at this location: a kit host, or a part (`Menu.Item`).
    !/^(?:[a-z][a-z0-9-]*|[A-Z_$][\w$]*|[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)+)$/.test(operation.tag) ||
    (isRich(axis) && operation.tag !== "RichText") ||
    (axis === "opacity" && operation.tag !== "KitImage") ||
    (axis === THEME_AXIS && !/^[a-z]/.test(operation.tag)) ||
    (operation.kind === "class.replace" &&
      !scopedAxisToken(operation.next, operation.scope, axis)) ||
    (operation.kind === "class.remove" &&
      ("next" in operation || typeof operation.expected !== "string")) ||
    (operation.expected !== null &&
      !scopedAxisToken(operation.expected, operation.scope, axis))
  ) {
    return failure(
      "invalid-operation",
      `Invalid class operation for ${operation.target}.`
    )
  }
  if (
    operation.kind === "class.replace"
      ? operation.postcondition.kind !== "class-token" ||
        operation.postcondition.value !== operation.next
      : operation.postcondition.kind !== "class-absent"
  ) {
    return failure(
      "postcondition-mismatch",
      `The postcondition does not match ${operation.kind}.`,
      [operation.target]
    )
  }
  return null
}

function failure(
  code: Extract<ApplyClassOperationBatchResult, { ok: false }>["code"],
  error: string,
  targets?: string[]
): Extract<ApplyClassOperationBatchResult, { ok: false }> {
  return { ok: false, code, error, ...(targets ? { targets } : {}) }
}

function operationKey(operation: ClassTweakOperation): string {
  return JSON.stringify([
    operation.target,
    operation.scope,
    operation.group,
    operation.kind,
    operation.kind === "class.replace" ? operation.next : null,
    operation.expected,
  ])
}

function conflictKey(operation: ClassTweakOperation): string {
  return JSON.stringify([operation.target, operation.scope, operation.group])
}

function tokens(value: string): string[] {
  return value.trim() ? value.trim().split(/\s+/) : []
}

function quoteLiteral(value: string, quote: string): string {
  const escaped = value.replaceAll("\\", "\\\\").replaceAll(quote, `\\${quote}`)
  return `${quote}${escaped}${quote}`
}

function mergedIsClean(value: string): boolean {
  return mergeTailwindClasses(value) === value
}

type SpanPlan = {
  start: number
  end: number
  replacement: string
  diffs: ClassTweakDiff[]
}

/** A font size stands before the line height of its screen: tailwind-merge
 *  takes away a `leading-` that comes before a `text-` size. */
function lineHeightAfter(value: string, operation: ClassTweakOperation): string | null {
  return operation.group === "typography:text" || operation.group === "typography:rich:text"
    ? findExpectedSpacingUtility(tokens(value), operation.group === "typography:text" ? "leading" : "rich:leading", operation.scope)
    : null
}

/** `themed`: this batch has set the theme of the tag, so the colours that come with it stand behind it. */
function patchClassValue(value: string, operation: ClassTweakOperation, themed: boolean): string {
  const next = operation.kind === "class.replace" ? operation.next : ""
  const find = (wanted: string) => [...value.matchAll(/\S+/g)].find((match) => match[0] === wanted)!
  if (operation.expected === null) {
    const lineHeight = lineHeightAfter(value, operation)
    if (lineHeight) {
      const { index } = find(lineHeight)
      return `${value.slice(0, index)}${next} ${value.slice(index)}`
    }
    const place = themed ? placeBehindTheme(tokens(value), operationAxis(operation.group)!) : undefined
    if (place) {
      const { index, 0: token } = [...value.matchAll(/\S+/g)][place - 1]
      return `${value.slice(0, index + token.length)} ${next}${value.slice(index + token.length)}`
    }
    return `${value}${/\S$/.test(value) ? " " : ""}${next}`
  }

  const token = find(operation.expected)
  const start = token.index
  const end = start + token[0].length
  if (next) return value.slice(0, start) + next + value.slice(end)

  // Consume one separator, keeping the rest of the author's formatting.
  if (/\s/.test(value[end] ?? "")) return value.slice(0, start) + value.slice(end + 1)
  if (/\s/.test(value[start - 1] ?? "")) return value.slice(0, start - 1) + value.slice(end)
  return value.slice(0, start) + value.slice(end)
}

function planLiteralSpan(
  entry: TweakLocationEntry,
  literal: TweakClassLiteral,
  operations: ClassTweakOperation[]
): SpanPlan | ApplyClassOperationBatchResult {
  let after = literal.value
  const before = literal.value
  const diffs: ClassTweakDiff[] = []
  let themed = false

  for (const operation of operations) {
    const axis = operationAxis(operation.group)!
    const matching = tokens(after).filter((token) =>
      scopedAxisToken(token, operation.scope, axis)
    )
    if (
      (operation.expected === null && matching.length !== 0) ||
      (operation.expected !== null &&
        (matching.length !== 1 || matching[0] !== operation.expected))
    ) {
      return failure(
        "expected-mismatch",
        `Expected ${operation.expected ?? "no matching utility"} at ${operation.target}.`,
        [operation.target]
      )
    }
    after = patchClassValue(after, operation, themed)
    themed ||= axis === THEME_AXIS && operation.kind === "class.replace"
    diffs.push({
      target: operation.target,
      tag: operation.tag,
      scope: operation.scope,
      group: operation.group,
      before,
      after,
    })
  }
  return { start: literal.start, end: literal.end, replacement: after, diffs }
}

function planCnSpan(
  source: string,
  entry: TweakLocationEntry,
  operations: ClassTweakOperation[]
): SpanPlan | ApplyClassOperationBatchResult {
  if (entry.className.kind !== "cn") {
    return failure(
      "loc-stale",
      `The className at ${entry.loc} is not editable.`
    )
  }
  const shape = entry.className
  const values = shape.literals.map((literal) => literal.value)
  const before = shape.literals.map((literal) => literal.value).join(" | ")
  const appended: string[] = []
  const diffs: ClassTweakDiff[] = []
  let themed = false

  for (const operation of operations) {
    const axis = operationAxis(operation.group)!
    const matches: Array<{
      literalIndex: number
      token: string
    }> = []
    values.forEach((value, literalIndex) => {
      tokens(value).forEach((token) => {
        if (scopedAxisToken(token, operation.scope, axis)) {
          matches.push({ literalIndex, token })
        }
      })
    })
    if (operation.expected === null) {
      if (matches.length !== 0) {
        return failure(
          "expected-mismatch",
          `A matching utility already exists at ${entry.loc}.`
        )
      }
      if (operation.kind !== "class.replace")
        return failure(
          "expected-mismatch",
          `Removal requires an exact existing utility at ${entry.loc}.`
        )
      const literalIndex = values.findIndex((value) => lineHeightAfter(value, operation) || (themed && placeBehindTheme(tokens(value), axis)))
      if (literalIndex < 0) appended.push(operation.next)
      else values[literalIndex] = patchClassValue(values[literalIndex], operation, themed)
    } else {
      if (matches.length !== 1 || matches[0].token !== operation.expected) {
        return failure(
          "expected-mismatch",
          `Expected ${operation.expected} at ${entry.loc}.`,
          [entry.loc]
        )
      }
      const { literalIndex } = matches[0]
      values[literalIndex] = patchClassValue(values[literalIndex], operation, themed)
    }
    themed ||= axis === THEME_AXIS && operation.kind === "class.replace"
    diffs.push({
      target: operation.target,
      tag: operation.tag,
      scope: operation.scope,
      group: operation.group,
      before,
      after: "",
    })
  }

  // Reuse only an actual final direct argument, after all operations. Moving
  // the entire append batch preserves conditional precedence and avoids empty
  // cn argument growth across multi-axis undo/redo cycles.
  const last = shape.literals.at(-1)
  if (
    appended.length &&
    last &&
    values.at(-1) === "" &&
    source.slice(last.end + 1, shape.callClose).trim() === ""
  ) {
    values[values.length - 1] = appended.join(" ")
    appended.length = 0
  }
  const combined = values.flatMap(tokens).concat(appended).join(" ")
  if (!mergedIsClean(combined)) {
    return failure(
      "merge-conflict",
      `The final cn() class list at ${entry.loc} contains conflicting utilities.`
    )
  }

  let replacement = source.slice(shape.attributeStart, shape.attributeEnd)
  // Append at the original call-close offset before replacing any existing
  // literals. Literal replacements can change length, which would otherwise
  // make the parser-derived close offset stale within this local string.
  if (appended.length > 0) {
    const close = shape.callClose - shape.attributeStart
    replacement =
      replacement.slice(0, close) +
      `${shape.needsComma ? ", " : " "}${quoteLiteral(appended.join(" "), '"')}` +
      replacement.slice(close)
  }
  const edits = shape.literals
    .map((literal, index) => ({
      start: literal.start - shape.attributeStart,
      end: literal.end - shape.attributeStart,
      value: values[index],
    }))
    .sort((a, b) => b.start - a.start)
  for (const edit of edits) {
    replacement =
      replacement.slice(0, edit.start) +
      edit.value +
      replacement.slice(edit.end)
  }
  const after = values
    .concat(appended.length > 0 ? [appended.join(" ")] : [])
    .join(" | ")
  for (const diff of diffs) diff.after = after
  return {
    start: shape.attributeStart,
    end: shape.attributeEnd,
    replacement,
    diffs,
  }
}

function planEntrySpan(
  source: string,
  entry: TweakLocationEntry,
  entryOperations: ClassTweakOperation[]
): SpanPlan | ApplyClassOperationBatchResult {
  const last = (operation: ClassTweakOperation) => Number(/^typography:.*leading$/.test(operation.group))
  const operations = entryOperations.toSorted((a, b) => last(a) - last(b))
  if (entry.className.kind === "literal") {
    return planLiteralSpan(entry, entry.className.literal, operations)
  }
  if (entry.className.kind === "cn") {
    return planCnSpan(source, entry, operations)
  }
  if (entry.className.kind === "none") {
    if (operations.some((operation) => operation.expected !== null)) {
      return failure(
        "expected-mismatch",
        `Expected a class utility at ${entry.loc}.`
      )
    }
    const className = operations
      .filter(
        (operation): operation is ClassReplaceOperation =>
          operation.kind === "class.replace"
      )
      .map((operation) => operation.next)
      .join(" ")
    if (!mergedIsClean(className)) {
      return failure(
        "merge-conflict",
        `The inserted class list at ${entry.loc} is not merge-clean.`
      )
    }
    return {
      start: entry.insertAttributeAt,
      end: entry.insertAttributeAt,
      replacement: ` ${entry.attribute}=${quoteLiteral(className, '"')}`,
      diffs: operations.map((operation) => ({
        target: operation.target,
        tag: operation.tag,
        scope: operation.scope,
        group: operation.group,
        before: "",
        after: className,
      })),
    }
  }
  return failure(
    "loc-stale",
    `The className at ${entry.loc} is not a safe literal.`
  )
}

function entryTokens(entry: TweakLocationEntry): string[] {
  if (entry.className.kind === "literal")
    return tokens(entry.className.literal.value)
  if (entry.className.kind === "cn") {
    return entry.className.literals.flatMap((literal) => tokens(literal.value))
  }
  return []
}

function validateSourceHash(source: string, operations: readonly ClassTweakOperation[]) {
  const sourceHash = hashTweakSource(source)
  if (operations.some((operation) => operation.sourceHash !== sourceHash)) {
    return failure(
      "hash-mismatch",
      "The renderer changed after this tweak was prepared."
    )
  }
}

export function applyClassOperationBatch({
  source,
  file,
  operations,
  screenSizes,
}: {
  source: string
  file: string
  operations: ClassTweakOperation[]
  screenSizes?: SpacingScreenSizes
}): ApplyClassOperationBatchResult {
  if (operations.length === 0) {
    return failure("invalid-operation", "No class operations were provided.")
  }
  for (const operation of operations) {
    const invalid = validateOperation(operation)
    if (invalid) return invalid
  }
  const invalidHash = validateSourceHash(source, operations)
  if (invalidHash) return invalidHash

  const unique = [
    ...new Map(operations.map((op) => [operationKey(op), op])).values(),
  ]
  const conflicts = new Map<string, ClassTweakOperation>()
  for (const operation of unique) {
    const key = conflictKey(operation)
    const previous = conflicts.get(key)
    if (previous && operationKey(previous) !== operationKey(operation)) {
      return failure(
        "operation-conflict",
        `Conflicting values target ${operation.group} at ${operation.target}.`,
        [previous.target, operation.target]
      )
    }
    conflicts.set(key, operation)
  }

  const entries = new Map(
    enumerateTweakLocations(source, file).map((entry) => [entry.loc, entry])
  )
  const byEntry = new Map<TweakLocationEntry, ClassTweakOperation[]>()
  for (const operation of unique) {
    const entry = entries.get(operation.target)
    if (!entry)
      return failure(
        "loc-stale",
        `No JSX host element exists at ${operation.target}.`
      )
    if (entry.tag !== operation.tag) {
      return failure(
        "tag-mismatch",
        `Expected <${operation.tag}> at ${operation.target}, found <${entry.tag}>.`,
        [operation.target]
      )
    }
    byEntry.set(entry, [...(byEntry.get(entry) ?? []), operation])
  }

  const plans: SpanPlan[] = []
  for (const [entry, entryOperations] of byEntry) {
    const replacements = entryOperations.filter((operation) => operation.kind === "class.replace")
    // What stays: the site's corner takes the place of the four saved numbers, or they take its place.
    const removed = entryOperations.flatMap((operation) => operation.kind === "class.remove" ? [operation.expected] : [])
    const existing = entryTokens(entry).filter((token) => !removed.includes(token))
    const conditional = entry.className.kind === "cn"
      ? entry.className.conditionalClassValues.flatMap(tokens)
      : []
    if (entryOperations.some((operation) =>
      heldByCondition(conditional, operationAxis(operation.group)!, operation.scope)
    )) {
      return failure("unsafe-spacing", "A conditional spacing rule prevents a safe edit.", [entry.loc])
    }
    for (const operation of replacements) {
      const axis = operationAxis(operation.group)!
      if (isLook(axis)) continue
      const incoming = replacements
        .filter((row) => row !== operation && row.scope === operation.scope)
        .map((row) => row.next)
      if (unsafeSpacingOverride([...existing, ...conditional, ...incoming], axis, operation.scope, screenSizes)) {
        return failure("unsafe-spacing", "A competing spacing rule prevents a safe edit.", [entry.loc])
      }
    }
    const plan = planEntrySpan(source, entry, entryOperations)
    if ("ok" in plan) return plan
    plans.push(plan)
  }
  const ordered = plans.sort((a, b) => b.start - a.start)
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index - 1].start < ordered[index].end) {
      return failure("overlapping-spans", "Two className output spans overlap.")
    }
  }
  let candidate = source
  for (const plan of ordered) {
    candidate =
      candidate.slice(0, plan.start) +
      plan.replacement +
      candidate.slice(plan.end)
  }

  // A class-only edit must not introduce a renderer-lint regression. Some
  // established renderers predate newer lint rules, so compare against the
  // source baseline instead of making an unrelated legacy issue block every
  // visual tweak forever.
  const beforeLint = lintRendererSourceText(source)
  const lint = lintRendererSourceText(candidate)
  const introducedFailures = lint.failures.filter(
    (message) => !beforeLint.failures.includes(message)
  )
  if (introducedFailures.length > 0) {
    return failure("renderer-lint", introducedFailures.join("\n"))
  }
  const originalEntries = [...entries.values()]
  const parsedEntries = enumerateTweakLocations(candidate, file)
  if (originalEntries.length !== parsedEntries.length)
    return failure(
      "postcondition-mismatch",
      "Class edits changed the JSX host inventory."
    )
  // Class edits preserve JSX traversal paths; columns do not survive a
  // same-line replacement. Bind postconditions by the unchanged host path.
  const reparsed = new Map(
    originalEntries.map((entry, index) => [entry.loc, parsedEntries[index]])
  )
  for (const [original, entryOperations] of byEntry) {
    const entry = reparsed.get(original.loc)
    if (!entry || entry.tag !== original.tag)
      return failure("postcondition-mismatch", "The target host changed.")
    const untouched = (token: string) =>
      !entryOperations.some((operation) =>
        scopedAxisToken(token, operation.scope, operationAxis(operation.group)!)
      )
    if (
      JSON.stringify(entryTokens(original).filter(untouched)) !==
      JSON.stringify(entryTokens(entry).filter(untouched))
    )
      return failure(
        "postcondition-mismatch",
        "Unrelated class tokens changed order.",
        [original.loc]
      )
    for (const operation of entryOperations) {
      const matching = entryTokens(entry).filter((token) =>
        scopedAxisToken(token, operation.scope, operationAxis(operation.group)!)
      )
      if (
        operation.kind === "class.remove"
          ? matching.length !== 0
          : matching.length !== 1 || matching[0] !== operation.next
      ) {
        return failure(
          "postcondition-mismatch",
          `The saved candidate does not satisfy ${operation.postcondition.kind}.`,
          [operation.target]
        )
      }
    }
  }
  return {
    ok: true,
    source: candidate,
    applied: unique.length,
    diffs: plans.flatMap((plan) => plan.diffs),
  }
}
