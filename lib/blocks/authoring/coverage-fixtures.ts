import type { Primitive } from "@/convex/lib/blocks/primitives"
import { isPrimitiveValueEmpty } from "@/convex/lib/blocks/primitives"
import { buildFieldDoc } from "@/convex/lib/richtext/build"
import { walkValue } from "@/convex/lib/blocks/walk"
import { SAMPLE_ICON_NAME } from "@/convex/lib/blocks/iconNames"
import { isOptionalField, isRequiredField } from "@/convex/lib/blocks/requiredFields"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import {
  coveragePattern,
  fieldCoverageInventory,
  isButtonDefinition,
  type CoverageDescriptor,
  type CoverageExclusion,
} from "./field-coverage"

export type CoverageBlock = {
  id: string
  type: string
  enabled: boolean
  primary: unknown
  items?: unknown
}
export type CoverageFixture = {
  id: string
  block: CoverageBlock
  expectedPaths: string[]
  /** Empty required text and rich text (not titles): the editor preview keeps
   * their hosts as slots; public renders hide them. */
  previewPaths?: string[]
  pageHeading?: string
}
const canonical = (path: string) => path.replace(/\[(\d+)\]/g, ".$1")
function put(
  value: unknown,
  path: string,
  replacement: unknown,
  omit = false
): void {
  const parts = canonical(path).split(".")
  let current = value as Record<string, unknown>
  for (const key of parts.slice(0, -1))
    current = current[key] as Record<string, unknown>
  if (omit) delete current[parts.at(-1)!]
  else current[parts.at(-1)!] = replacement
}
export function coverageValueAt(value: unknown, path: string): unknown {
  return canonical(path)
    .split(".")
    .reduce<unknown>(
      (current, key) =>
        current && typeof current === "object"
          ? (current as Record<string, unknown>)[key]
          : undefined,
      value
    )
}
function filled(def: Primitive, path: string, depth = 0, row = 0): unknown {
  const token = `U3 ${path.replace(/[^a-zA-Z0-9]/g, " ")}`
  if (def.kind === "group")
    return Object.fromEntries(
      Object.entries(def.config.fields as Record<string, Primitive>).map(
        ([name, child]) => [name, filled(child, `${path}.${name}`, depth, row)]
      )
    )
  if (def.kind === "list") {
    const count = Math.max(
      Number(def.config.min ?? 0),
      Math.min(depth > 0 && row === 1 ? 3 : 2, Number(def.config.max ?? 3))
    )
    return Array.from({ length: count }, (_, index) =>
      filled(
        def.config.item as Primitive,
        `${path}[${index}]`,
        depth + 1,
        index
      )
    )
  }
  if (def.kind === "text")
    return token.slice(0, Number(def.config.maxLength ?? 100))
  if (def.kind === "richText")
    return JSON.stringify(buildFieldDoc(token, def.config))
  if (def.kind === "image")
    return {
      url: `/block-placeholders/coverage-${path.replace(/[^a-zA-Z0-9]/g, "-")}.png`,
      alt: token,
      width: 800,
      height: 600,
    }
  if (def.kind === "icon") return SAMPLE_ICON_NAME
  if (def.kind === "link")
    return {
      type: "external",
      url: `https://example.com/${path.replace(/[^a-zA-Z0-9]/g, "-")}`,
    }
  if (def.kind === "boolean")
    return path.endsWith(".enabled") ? true : row % 2 === 0
  if (def.kind === "number") return row === 0 ? 0 : 7
  if (def.kind === "select")
    return (def.config.options as string[])[
      row % (def.config.options as string[]).length
    ]
  return structuredClone(def.default)
}

/** Declared finite branches: populated/empty optional values, each visible
 * field absent alone, linked/plain announcement/contact values, button icon
 * on/off and disabled/unresolved first button. No arbitrary-JS exhaustiveness. */
export function createCoverageFixtures(
  type: string,
  descriptor: CoverageDescriptor,
  exclusions?: readonly CoverageExclusion[]
): CoverageFixture[] {
  const inventory = fieldCoverageInventory(
    type,
    descriptor,
    undefined,
    exclusions
  )
  if (inventory.every((entry) => entry.status === "legacy")) return []
  const base: CoverageBlock = {
    id: `coverage-${type}`,
    type,
    enabled: true,
    primary: filled(descriptor.primary, "primary"),
    ...(descriptor.items ? { items: filled(descriptor.items, "items") } : {}),
  }
  const leaves: { path: string; def: Primitive }[] = []
  walkValue(
    descriptor.primary,
    base.primary,
    ({ path, def }) => leaves.push({ path, def }),
    "primary"
  )
  if (descriptor.items)
    walkValue(
      descriptor.items,
      base.items,
      ({ path, def }) => leaves.push({ path, def }),
      "items"
    )
  const leafDefs = new Map(
    leaves.map(({ path, def }) => [coveragePattern(path), def])
  )
  const candidates = new Map<string, CoverageBlock>([["filled", base]])
  const optional = structuredClone(base)
  const lists: string[] = []
  const optionalProperties: string[] = []
  const collectContainers = (
    def: Primitive,
    value: unknown,
    path: string,
    objectProperty: boolean,
    aggregatePresent = true
  ) => {
    const omitProperty =
      objectProperty && def.validator.isOptional === "optional"
    if (omitProperty) {
      optionalProperties.push(path)
      if (aggregatePresent) put(optional, path, undefined, true)
    }
    const childrenPresent = aggregatePresent && !omitProperty
    if (def.kind === "group")
      for (const [name, child] of Object.entries(
        def.config.fields as Record<string, Primitive>
      ))
        collectContainers(
          child,
          (value as Record<string, unknown>)?.[name],
          `${path}.${name}`,
          true,
          childrenPresent
        )
    if (def.kind === "list" && Array.isArray(value)) {
      lists.push(path)
      value.forEach((row, index) =>
        collectContainers(
          def.config.item as Primitive,
          row,
          `${path}[${index}]`,
          false,
          childrenPresent
        )
      )
    }
  }
  collectContainers(descriptor.primary, base.primary, "primary", true)
  if (descriptor.items)
    collectContainers(descriptor.items, base.items, "items", true)
  candidates.set("optional-empty", optional)
  // Storage arrays admit [] even when min is positive authoring metadata.
  // Exercise every concrete nested list while retaining populated siblings.
  for (const path of lists) {
    const block = structuredClone(base)
    put(block, path, [])
    candidates.set(`empty:${path}`, block)
  }
  for (const path of optionalProperties) {
    const block = structuredClone(base)
    put(block, path, undefined, true)
    candidates.set(`omitted:${path}`, block)
  }
  for (const { path, def } of leaves) {
    const entry = inventory.find(
      (field) => field.path === coveragePattern(path)
    )
    if (entry?.status !== "bound" && def.kind !== "link") continue
    const block = structuredClone(base)
    put(
      block,
      path,
      def.kind === "image"
        ? { url: "", alt: "" }
        : def.kind === "link"
          ? { type: "none" }
          : def.kind === "richText"
            ? JSON.stringify(buildFieldDoc("", def.config))
            : ""
    )
    candidates.set(`empty:${path}`, block)
  }
  const buttonLists: string[] = []
  const findButtons = (def: Primitive, value: unknown, path: string) => {
    if (isButtonDefinition(def)) {
      buttonLists.push(path)
      return
    }
    if (def.kind === "group")
      for (const [name, child] of Object.entries(
        def.config.fields as Record<string, Primitive>
      ))
        findButtons(
          child,
          (value as Record<string, unknown>)?.[name],
          `${path}.${name}`
        )
    if (def.kind === "list" && Array.isArray(value))
      value.forEach((item, index) =>
        findButtons(def.config.item as Primitive, item, `${path}[${index}]`)
      )
  }
  findButtons(descriptor.primary, base.primary, "primary")
  if (descriptor.items) findButtons(descriptor.items, base.items, "items")
  for (const path of buttonLists)
    for (const mode of [
      "disabled-first",
      "unresolved-first",
      "icons-off",
      "icons-left",
      "icons-right",
    ] as const) {
      const block = structuredClone(base)
      const rows = coverageValueAt(block, path) as Record<string, unknown>[]
      if (rows.length < 2 && (mode === "disabled-first" || mode === "unresolved-first")) continue
      if (mode === "disabled-first") rows[0].enabled = false
      if (mode === "unresolved-first") rows[0].link = { type: "none" }
      if (mode === "icons-off")
        rows.forEach((item) => {
          item.withIcon = false
        })
      if (mode === "icons-left" || mode === "icons-right")
        rows.forEach((item) => {
          item.withIcon = true
          item.icon = "Mail"
          item.iconPlacement = mode === "icons-left" ? "left" : "right"
        })
      candidates.set(`${mode}:${path}`, block)
    }
  return [...candidates].map(([id, block]) => {
    const expectedPaths: string[] = []
    const previewPaths: string[] = []
    const inspect = (def: Primitive, value: unknown, path: string) =>
      walkValue(
        def,
        value,
        ({ def: field, value: actual, path: at }) => {
          // Existing Buttons keeps its label span even when the required label is
          // empty. Verify that exact empty host/value while preserving link geometry.
          const buttonLabel = buttonLists.some(
            (list) => at.startsWith(`${list}[`) && at.endsWith(".label")
          )
          // A required image that is still the placeholder keeps its grey box.
          const greyBox =
            field.kind === "image" && !isOptionalField(field) && isRequiredField(descriptor, at, block)
          const empty = isPrimitiveValueEmpty(field, actual)
          // An empty required text, rich text or icon keeps its place in preview.
          const slot =
            empty &&
            !buttonLabel &&
            (field.kind === "text" ||
              field.kind === "icon" ||
              (field.kind === "richText" &&
                resolveFieldContract(field.config).contract !== "title")) &&
            !isOptionalField(field) && isRequiredField(descriptor, at, block)
          if (
            inventory.find((entry) => entry.path === coveragePattern(at))
              ?.status !== "bound" ||
            (!buttonLabel && !greyBox && !slot && empty)
          )
            return
          // A `shownWith` field renders only while each named sibling is
          // non-empty (a link of type "none" is empty).
          const parent = at.slice(0, at.lastIndexOf("."))
          const shownWith = field.config.shownWith as
            | readonly string[]
            | undefined
          if (
            shownWith?.some((sibling) => {
              const path = `${parent}.${sibling}`
              const def = leafDefs.get(coveragePattern(path))
              return !def || isPrimitiveValueEmpty(def, coverageValueAt(block, path))
            })
          )
            return
          for (const list of buttonLists)
            if (at.startsWith(`${list}[`)) {
              const row = coverageValueAt(
                block,
                at.slice(0, at.lastIndexOf("."))
              ) as Record<string, unknown>
              if (
                row.enabled === false ||
                (row.link as { type?: string })?.type === "none"
              )
                return
            }
          ;(slot ? previewPaths : expectedPaths).push(canonical(at))
        },
        path
      )
    inspect(descriptor.primary, block.primary, "primary")
    if (descriptor.items) inspect(descriptor.items, block.items, "items")
    const pageHeading = descriptor.opensPage
      ? descriptor.preview?.pageHeading?.en
      : undefined
    if (pageHeading) expectedPaths.push("page.heading")
    return {
      id,
      block,
      expectedPaths,
      previewPaths,
      ...(pageHeading ? { pageHeading } : {}),
    }
  })
}

/**
 * The hosts the editor preview must render for a block: every active required
 * text, rich text and image field the renderer binds, filled or empty. An
 * empty title is the one exception: it never keeps a slot. Used by the empty
 * looks check in verify-block.
 */
export function requiredHostPaths(
  type: string,
  descriptor: CoverageDescriptor,
  block: CoverageBlock
): string[] {
  const inventory = fieldCoverageInventory(type, descriptor)
  const paths: string[] = []
  const inspect = (def: Primitive, value: unknown, path: string) =>
    walkValue(
      def,
      value,
      ({ def: field, value: actual, path: at }) => {
        if (
          inventory.find((entry) => entry.path === coveragePattern(at))
            ?.status !== "bound" ||
          !["text", "richText", "image", "icon"].includes(field.kind) ||
          isButtonRowField(descriptor, at) ||
          isOptionalField(field) || !isRequiredField(descriptor, at, block)
        )
          return
        if (
          field.kind === "richText" &&
          resolveFieldContract(field.config).contract === "title" &&
          isPrimitiveValueEmpty(field, actual)
        )
          return
        paths.push(canonical(at))
      },
      path
    )
  inspect(descriptor.primary, block.primary, "primary")
  if (descriptor.items) inspect(descriptor.items, block.items, "items")
  return paths
}

/** A field inside a shared button row: the Buttons host owns it. */
function isButtonRowField(descriptor: CoverageDescriptor, path: string) {
  const parts = canonical(path).split(".")
  let def: Primitive | undefined =
    parts[0] === "primary" ? descriptor.primary : descriptor.items
  for (const part of parts.slice(1)) {
    if (!def) return false
    if (isButtonDefinition(def)) return true
    def =
      def.kind === "group"
        ? (def.config.fields as Record<string, Primitive>)[part]
        : def.kind === "list"
          ? (def.config.item as Primitive)
          : undefined
  }
  return false
}
