import {
  cloneElement,
  createElement,
  Fragment,
  isValidElement,
  type ReactNode,
} from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  BlockList,
  type BlockRendererRegistry,
} from "@/components/blocks/block-list"
import { blockDefs, type Block } from "@/convex/lib/blocks"
import { optionText } from "@/convex/lib/blocks/formInputs"
import { isOptionalField } from "@/convex/lib/blocks/requiredFields"
import { walkDef, walkValue } from "@/convex/lib/blocks/walk"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { isPlaceholderImage } from "@/convex/lib/blocks/primitives"
import { isPlaceholderImageSource } from "@/components/block-kit"
import { openedByVisitor } from "./code/site-parts"
import { renderSample } from "./render-sample"
import { readRegisteredVerificationCatalog } from "./verification-catalog"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { CONTACT_EDITABLE_DEFAULTS } from "@/lib/forms/contact"
import { contactFormPresentation } from "@/lib/forms/contact-presentation"
import { CONTACT_AFTER_SEND, CONTACT_TEXT_PATHS, isContactBlock, type ContactBlock } from "@/lib/forms/contact-block"
import type { BlockRenderContext } from "@/lib/blocks/links"
import type { BlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import type { CoverageOutcome } from "./coverage-report"
import {
  COVERAGE_EXCLUSIONS,
  COVERAGE_MIGRATION_PENDING,
  type CoverageExclusion,
  fieldCoverageInventory,
  type CoverageDescriptor,
} from "./field-coverage"
import {
  createCoverageFixtures,
  coverageValueAt,
  requiredHostPaths,
  type CoverageFixture,
} from "./coverage-fixtures"
import { EMPTY_LOOKS, emptyLookBlock } from "@/lib/blocks/empty-looks"

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
const canonical = (path: string) => path.replace(/\[(\d+)\]/g, ".$1")
const notDrawn = "missing emitted kit host"
/** A field that the server may leave out, such as an answer that a visitor opens (`openedByVisitor`). */
type Opened = (path: string) => boolean
const never: Opened = () => false
const publicPage = { locale: "en", defaultLocale: "en", pagePaths: {} } satisfies Partial<BlockRenderContext>

/**
 * Which of the fields that `opened` names stand in a closed part of this page, such as the second of two tabs: of the parts around the
 * field, the last one that the server reached draws nothing, or only what stands `hidden`. A part that draws a tag in sight without the
 * words of its field has lost them. The block is drawn once more, with a sign before and after each part that holds a field.
 */
function closedParts(opened: Opened, render: (ctx: Pick<BlockRenderContext, "placeBlock">) => ReactNode): Opened {
  let html: string
  const around = new Map<string, number[]>()
  let count = 0
  const Marked = ({ draw }: { draw: () => ReactNode }) => {
    const read = (node: ReactNode, parts: number[], single: boolean): ReactNode => {
      if (Array.isArray(node)) return node.map((one: ReactNode) => read(one, parts, single))
      if (!isValidElement<Record<string, unknown>>(node)) return node
      const { fieldPath, children, asChild, block, ctx } = node.props
      if (typeof fieldPath === "string") around.set(canonical(fieldPath), parts)
      // The renderer of the block is one function without state.
      if (typeof node.type === "function" && block && ctx) return read((node.type as (props: object) => ReactNode)(node.props), parts, single)
      if (children === undefined || fieldPath !== undefined) return node
      const isPart = typeof node.type !== "string" && node.type !== Fragment, id = isPart ? count++ : 0
      const inner = read(children as ReactNode, isPart ? [...parts, id] : parts, asChild === true)
      const again = cloneElement(node, undefined, ...Array.isArray(inner) ? inner as ReactNode[] : [inner])
      // A part with `asChild` takes one tag, so no sign can stand around that tag.
      return !isPart || single ? again : createElement(Fragment, { key: node.key }, createElement("template", { "data-part-from": id }), again, createElement("template", { "data-part-to": id }))
    }
    return read(draw(), [], false)
  }
  return (path) => {
    if (!opened(path)) return false
    try {
      html ??= renderSample(render({ placeBlock: (_, draw) => createElement(Marked, { draw }) }))
    } catch {
      return false
    }
    const drawn = (around.get(path) ?? []).flatMap((id) => new RegExp(`<template data-part-from="${id}"></template>(.*?)<template data-part-to="${id}"></template>`, "s").exec(html)?.[1] ?? []).at(-1)
    return drawn !== undefined && (!drawn.replace(/<template data-part-[^>]*><\/template>/g, "") || /^<[^>]*\shidden=""/.test(drawn))
  }
}

/** Concise machine-readable source inventory: exact catalog presentation,
 * source target, canonical path, field kind, reason and migration status. */
export async function readFieldCoverageInventory() {
  const catalog = await readRegisteredVerificationCatalog()
  return [
    ...catalog.entries.flatMap((presentation) =>
      fieldCoverageInventory(
        presentation.type,
        blockDefs[presentation.type as Block["type"]],
        {
          presentation: presentation.id,
          sourceTarget: presentation.rendererSource,
        }
      )
    ),
    ...COVERAGE_MIGRATION_PENDING.flatMap((pending) =>
      pending.paths.map((path) => ({
        type: pending.type,
        presentation: pending.presentation,
        sourceTarget: pending.sourceTarget,
        path,
        kind: fieldCoverageInventory(
          pending.type,
          blockDefs[pending.type]
        ).find((field) => field.path === path)!.kind,
        status: pending.status,
        reason: pending.reason,
      }))
    ),
  ]
}

/** One binding defect at a canonical field path (`items.0.title`). */
export type CoverageDefect = { path: string; kind?: string; problem: string }

/** Binding defects, kept apart from a render that could not complete: a
 * thrown render proves nothing about the bindings it did not reach. */
/** The texts of the options whose choice is drawn as a list, and whether the list has a line with their words. An option without words has no line. */
function optionsInLists(html: string, { inputs = {} }: Pick<CoverageDescriptor, "inputs">, block: unknown): Map<string, boolean> {
  return new Map(Object.entries(inputs).flatMap(([name, input]) => {
    const lines = input.kind === "choice" && new RegExp(`<select\\b[^>]*\\sname="${name}"[^>]*>(.*?)</select>`, "s").exec(html)?.[1]
    return input.kind !== "choice" || typeof lines !== "string" ? [] : input.options.map((option) => {
      const path = `primary.${optionText(name, option)}`, words = String(coverageValueAt(block, path) ?? "")
      return [path, !words.trim() || lines.includes(`<option value="${option}">${escape(words)}</option>`)] as const
    })
  }))
}

function inspectCoverageFixture(
  fixture: CoverageFixture,
  descriptor: CoverageDescriptor,
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  isolated = false
): { defects: CoverageDefect[]; renderError?: string; provenPaths?: string[]; sentTexts?: Map<string, string | undefined> } {
  // Expected values come from the pure engine definition, never from emitted
  // callbacks. Render the original omitted/empty fixture below unchanged.
  // Form module: its blocks render default contact copy for empty fields.
  const formBlock = isContactBlock(descriptor)
  const effectiveBlock = formBlock
    ? { ...fixture.block, primary: { ...(fixture.block.primary as Record<string, unknown>), ...Object.fromEntries(Object.entries(CONTACT_EDITABLE_DEFAULTS.en).map(([key, fallback]) => [key, (fixture.block.primary as Record<string, string>)[key]?.trim() || fallback])) } }
    : fixture.block
  const defects: CoverageDefect[] = []
  const fail = (path: string, problem: string) =>
    defects.push({ path, kind: kinds.get(path), problem })
  const seen = new Map<string, string[]>()
  const inLists = new Set<string>(), sentTexts = new Map<string, string | undefined>()
  const hostMarkup = new Map<string, string>()
  const kinds = new Map<string, string>()
  const inspect = (
    def: CoverageDescriptor["primary"],
    value: unknown,
    path: string
  ) =>
    walkValue(
      def,
      value,
      ({ path: at, def: field }) => kinds.set(canonical(at), field.kind),
      path
    )
  inspect(descriptor.primary, effectiveBlock.primary, "primary")
  if (descriptor.items) inspect(descriptor.items, fixture.block.items, "items")
  const expected = new Set(fixture.expectedPaths)
  if (formBlock && !isolated)
    for (const path of CONTACT_TEXT_PATHS)
      if (path !== CONTACT_AFTER_SEND) expected.add(path)
  const stamp = ({
    fieldPath,
    kind,
    rendered,
    value: suppliedValue,
  }: {
    fieldPath: string
    kind: string
    rendered: ReactNode
    value?: unknown
  }): ReactNode => {
    const path = canonical(fieldPath)
    // An input stands without its placeholder too, so that a press in the editors finds it.
    if (!expected.has(path) && isValidElement<Record<string, unknown>>(rendered) && /^(?:input|textarea|select)$/.test(String(rendered.type)) && !rendered.props.placeholder) return rendered
    const token = `host-${seen.size}-${seen.get(path)?.length ?? 0}`
    const entries = seen.get(path) ?? []
    entries.push(token)
    seen.set(path, entries)
    if (kinds.get(path) !== kind)
      fail(
        path,
        `wrong emitted kind ${kind} (expected ${kinds.get(path) ?? "known descriptor path"})`
      )
    if (!expected.has(path)) fail(path, `unexpected or empty field host`)
    if (
      !isValidElement<Record<string, unknown>>(rendered) ||
      typeof rendered.type !== "string"
    ) {
      fail(path, `binding must intercept its native host`)
      return rendered
    }
    const html = renderToStaticMarkup(rendered)
    const value = coverageValueAt(effectiveBlock, path)
    if (kind === "richText" && suppliedValue !== value)
      fail(path, `callback value disagrees with the descriptor value`)
    if (kind === "image") {
      const image = value as { alt?: string; url?: string }
      if (!html.includes(`alt="${escape(image.alt ?? "")}"`))
        fail(path, `image host/value association disagrees with descriptor alt`)
      const src = /<img\b[^>]*\bsrc="([^"]*)"/
        .exec(html)?.[1]
        ?.replace(/&amp;/g, "&")
      const url = src ? new URL(src, "https://formulacms.invalid") : undefined
      const original =
        url?.pathname === "/_next/image" ? url.searchParams.get("url") : src
      // A required image that is still the placeholder shows the grey box.
      if (
        isPlaceholderImage(image)
          ? !isPlaceholderImageSource(original)
          : original !== image.url
      )
        fail(
          path,
          `image host/value association disagrees with descriptor source URL`
        )
    } else if (kind === "icon") {
      // The host draws the stored system icon (an svg), or none while empty.
      const drawn = html.includes("<svg")
      if (drawn !== (typeof value === "string" && value.trim().length > 0))
        fail(path, `icon host/value association disagrees with descriptor value`)
    } else {
      const text =
        kind === "richText" ? richTextToPlainText(String(value)) : String(value)
      // The placeholder of an input is its own text host. That of a list is its first line.
      const actual = html.startsWith("<select") ? /<option value=""[^>]*>([^<]*)/.exec(html)?.[1] ?? "" : /^<(?:input|textarea)\b/.test(html) ? /\splaceholder="([^"]*)"/.exec(html)?.[1] ?? "" : html.replace(/<[^>]*>/g, "")
      if (
        (kind === "richText" ? actual.replace(/\s+/g, " ").trim() : actual) !==
        escape(text)
      )
        fail(path, `host/value association disagrees with descriptor value`)
    }
    const marked = cloneElement(rendered, { "data-formulacms-coverage": token })
    // React hoists image preload hints outside the native host. Compare the
    // host itself, including its children/attributes, in the final BlockList
    // output; a callback followed by replacement/transformed children refuses.
    hostMarkup.set(
      token,
      renderToStaticMarkup(marked).replace(/<link\b[^>]*\/>/g, "")
    )
    return marked
  }
  const ctx: BlockRenderContext = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
    previewField: stamp,
    previewRichText: (field) => stamp({ ...field, kind: "richText" }),
    previewSentText: (path, words) => { sentTexts.set(path, words) },
  }
  try {
    const html = renderSample(
      render(structuredClone(fixture.block) as Block, ctx)
    )
    // A list draws the words of its options as its lines.
    for (const [path, drawn] of optionsInLists(html, descriptor, effectiveBlock)) {
      if (!expected.has(path)) continue
      if (drawn) inLists.add(path)
      else fail(path, `the list does not show the words of its option`)
    }
    for (const path of expected)
      if (!seen.has(path) && !inLists.has(path) && !defects.some((defect) => defect.path === path)) fail(path, notDrawn)
    for (const [path, tokens] of seen) {
      if (tokens.length !== 1)
        fail(path, `repeated binding emitted ${tokens.length} hosts`)
      for (const token of tokens) {
        if (html.split(`data-formulacms-coverage="${token}"`).length !== 2)
          fail(
            path,
            `callback host was discarded or duplicated in emitted output`
          )
        if (!hostMarkup.get(token) || !html.includes(hostMarkup.get(token)!))
          fail(
            path,
            `final emitted host/value association differs from the verified native host`
          )
      }
    }
  } catch (error) {
    return {
      defects,
      renderError: error instanceof Error ? error.message : String(error),
    }
  }
  return { defects, sentTexts, provenPaths: [...expected].filter((path) => (seen.has(path) || inLists.has(path)) && !defects.some((defect) => defect.path === path)) }
}

/** Prove conditional slots using the same host/value stamping as block coverage. */
export function inspectConditionalContactCoverage(
  fixture: CoverageFixture,
  descriptor: CoverageDescriptor,
  presentation: typeof contactFormPresentation = contactFormPresentation
): { defects: CoverageDefect[]; proofs: { path: string; reason: string }[] } {
  const defects: CoverageDefect[] = []
  const proofs: { path: string; reason: string }[] = []
  for (const { path } of descriptor.coverage ?? []) {
    const key = path.slice("primary.".length) as keyof ReturnType<typeof contactFormPresentation>["slots"]
    const authored = coverageValueAt(fixture.block, path)
    let copyMatches = false
    const result = inspectCoverageFixture(
      { ...fixture, expectedPaths: [path] },
      descriptor,
      (block, ctx) => {
        const view = presentation(block as ContactBlock, ctx)
        copyMatches = typeof authored === "string" && authored.trim().length > 0 && (key === "submitLabel" ? view.copy.submitLabel : view.thankYouMessage) === authored
        return view.slots[key]
      },
      true
    )
    defects.push(...result.defects)
    if (result.renderError) defects.push({ path, kind: "text", problem: `slot render threw: ${result.renderError}` })
    if (!copyMatches) defects.push({ path, kind: "text", problem: "authored value did not reach presentation copy" })
    if (copyMatches && !result.renderError && !result.defects.length && result.provenPaths?.includes(path))
      proofs.push({ path, reason: "shown only after an action; coverage proves the binding" })
  }
  return { defects, proofs }
}

/** Checks emitted native hosts as well as callback execution. A helper import,
 * callback count or equal display strings cannot establish field identity. */
export function verifyCoverageFixture(
  fixture: CoverageFixture,
  descriptor: CoverageDescriptor,
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  opened: Opened = never
): string[] {
  const { defects, renderError } = inspectCoverageFixture(
    fixture,
    descriptor,
    render
  )
  const closed = closedParts(opened, (ctx) => render(structuredClone(fixture.block) as Block, { ...publicPage, ...ctx }))
  return [
    ...defects.filter(({ path, problem }) => problem !== notDrawn || !closed(path)).map(({ path, problem }) => `${path}: ${problem}`),
    ...(renderError === undefined ? [] : [`render threw: ${renderError}`]),
  ].map((failure) => `${fixture.block.type}/${fixture.id}: ${failure}`)
}

/**
 * The editor preview keeps every `expected` host: the render runs in preview
 * mode with the editor's interception and fails when it throws, when an
 * expected host is missing, or when an empty slot is not marked as one.
 * Presence only: the public pass checks values.
 */
export function verifyPreviewHosts(
  label: string,
  block: CoverageFixture["block"],
  expected: { hosts: readonly string[]; slots?: readonly string[] },
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  descriptor?: CoverageDescriptor,
  opened: Opened = never
): string[] {
  // The words of an option in a list are changed as a text of the page: nothing in the preview can be pressed for them.
  const inLists = new Set<string>()
  const seen = new Map<string, boolean>()
  const record = (field: {
    fieldPath: string
    rendered: ReactNode
    emptyRequired?: boolean
  }) => {
    seen.set(canonical(field.fieldPath), field.emptyRequired === true)
    return field.rendered
  }
  try {
    const html = renderSample(
      render(structuredClone(block) as Block, {
        locale: "en",
        defaultLocale: "en",
        pagePaths: {},
        isPreview: true,
        previewField: record,
        previewRichText: record,
      })
    )
    for (const [path, drawn] of optionsInLists(html, descriptor ?? {}, block)) if (drawn) inLists.add(path)
  } catch (error) {
    return [
      `${label}: render threw in the editor preview: ${error instanceof Error ? error.message : String(error)}`,
    ]
  }
  const closed = closedParts(opened, (ctx) => render(structuredClone(block) as Block, { ...publicPage, isPreview: true, ...ctx }))
  return [
    ...expected.hosts
      .filter((path) => !seen.has(path) && !inLists.has(path) && !closed(path))
      .map((path) => `${label}: ${path}: required field host missing in the editor preview`),
    ...(expected.slots ?? [])
      .filter((path) => seen.get(path) !== true && !inLists.has(path) && (seen.has(path) || !closed(path)))
      .map((path) => `${label}: ${path}: empty required field keeps no marked slot in the editor preview`),
  ]
}

/**
 * Both empty looks of a block (lib/blocks/empty-looks) render on the public
 * page and in the editor preview, and the preview keeps every required field's
 * host. Presence only: whether the look is good is the designer's call.
 */
export function verifyEmptyLooks(
  type: string,
  descriptor: CoverageDescriptor,
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  opened: Opened = never
): string[] {
  // Validate old metadata for round-trip integrity only. No host or sample is exempted.
  const approvals = descriptor.emptyLookApproved ?? []
  const optional = new Set<string>()
  for (const [path, root] of Object.entries({ primary: descriptor.primary, ...(descriptor.items ? { items: descriptor.items } : {}) }))
    walkDef(root, (node) => { if (isOptionalField(node.def)) optional.add(node.path) }, { path })
  const invalid = approvals.filter((path) => !optional.has(path))
  if (invalid.length) return invalid.map((path) => `empty look ${type}: ${path}: approved-empty path must be an optional field`)
  return EMPTY_LOOKS.flatMap((look) => {
    const label = `empty look ${type}/${look}`
    let block: Block
    try {
      block = emptyLookBlock(type, look)
      renderSample(
        render(structuredClone(block), {
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
        })
      )
    } catch (error) {
      return [
        `${label}: render threw: ${error instanceof Error ? error.message : String(error)}`,
      ]
    }
    const coverageBlock = block as unknown as CoverageFixture["block"]
    return verifyPreviewHosts(
      label,
      coverageBlock,
      { hosts: requiredHostPaths(type, descriptor, coverageBlock) },
      render,
      descriptor,
      opened
    )
  })
}

/** Render one block through the public BlockList, as a page renders it. */
export function renderInBlockList(
  catalog: BlockPresentationCatalog,
  registry?: BlockRendererRegistry
) {
  return function renderBlock(block: Block, ctx: BlockRenderContext) {
    return createElement(BlockList, {
      blocks: [block],
      ctx: { ...ctx, presentationCatalog: catalog },
      outline: resolvePageOutline({
        blocks: [block],
        locale: ctx.locale,
        mode: "section",
      }),
      ...(registry ? { registry } : {}),
    })
  }
}

export async function verifyFieldCoverage(
  type: Block["type"],
  descriptor: CoverageDescriptor,
  options: {
    fixtures?: CoverageFixture[]
    registry?: BlockRendererRegistry
  } = {}
): Promise<string[]> {
  const catalog = await readRegisteredVerificationCatalog()
  const presentations = catalog.entries.filter(
    (entry) =>
      entry.type === type && entry.installed && entry.state === "active"
  )
  if (!presentations.length)
    return [`field coverage ${type}: missing declared presentation`]
  const fixtures = options.fixtures ?? createCoverageFixtures(type, descriptor)
  const required = createCoverageFixtures(type, descriptor)
  const failures = required
    .filter(
      (fixture) => !fixtures.some((candidate) => candidate.id === fixture.id)
    )
    .map(
      (fixture) => `field coverage ${type}: missing branch case ${fixture.id}`
    )
  for (const presentation of presentations) {
    const opened = openedByVisitor(presentation.rendererSource)
    for (const fixture of fixtures) {
      const recorded = {
        ...fixture.block,
        presentationIdV1: presentation.id,
      } as Block
      const current = { ...fixture, block: recorded }
      failures.push(
        ...verifyCoverageFixture(
          current,
          descriptor,
          renderInBlockList(catalog, options.registry),
          opened
        ).map(
          (failure) =>
            `field coverage presentation ${presentation.id}: ${failure}`
        )
      )
      const previewPaths = fixture.previewPaths
      if (previewPaths?.length)
        failures.push(
          ...verifyPreviewHosts(
            `field coverage presentation ${presentation.id}: ${fixture.block.type}/${fixture.id}`,
            recorded,
            { hosts: previewPaths, slots: previewPaths },
            renderInBlockList(catalog, options.registry),
            descriptor,
            opened
          )
        )
    }
  }
  return failures
}

/** Build mode (ADR-0059, amendment 2026-11-21 (7)): the populated fixture of
 * one presentation. The full finite branch matrix stays in source tests and
 * `blocks:author`; passing only `filled` to {@link verifyFieldCoverage} would
 * report every omitted branch as missing. */
export function checkPresentationCoverage(
  entry: { type: string; presentation: string; rendererSource: string },
  descriptor: CoverageDescriptor | undefined,
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  exclusions: readonly CoverageExclusion[] = COVERAGE_EXCLUSIONS
): CoverageOutcome {
  const whole = exclusions.find(
    (exclusion) => exclusion.type === entry.type && exclusion.path === "*"
  )
  if (whole)
    return {
      ...entry,
      outcome: "failed",
      defects: [
        {
          path: "*",
          problem: "no block may skip field coverage as a whole",
        },
      ],
    }
  let inspected: ReturnType<typeof inspectCoverageFixture>
  let fields: number
  let labProofs: { path: string; reason: string }[] = []
  try {
    if (!descriptor)
      throw new Error(`No block descriptor is registered for ${entry.type}.`)
    const filled = createCoverageFixtures(
      entry.type,
      descriptor,
      exclusions
    ).find((fixture) => fixture.id === "filled")
    if (!filled) return { ...entry, outcome: "passed", fields: 0 }
    fields = filled.expectedPaths.length
    inspected = inspectCoverageFixture(
      {
        ...filled,
        block: {
          ...filled.block,
          presentationIdV1: entry.presentation,
        } as CoverageFixture["block"],
      },
      descriptor,
      render
    )
    const closed = closedParts(openedByVisitor(entry.rendererSource), (ctx) => render({ ...filled.block, presentationIdV1: entry.presentation } as Block, { ...publicPage, ...ctx }))
    inspected.defects = inspected.defects.filter(({ path, problem }) => problem !== notDrawn || !closed(path))
    if (isContactBlock(descriptor) && entry.presentation === "default") {
      const conditional = inspectConditionalContactCoverage(filled, descriptor)
      inspected.defects.push(...conditional.defects)
      labProofs = conditional.proofs
    } else {
      // The word of the block is no proof: its form must really get this text, to show it after sending.
      const { sentTexts } = inspected
      labProofs = (descriptor.coverage ?? []).flatMap(({ path, status, reason }) => status === "unsupported" && sentTexts?.has(path) && sentTexts.get(path) === coverageValueAt(filled.block, path) ? [{ path, reason }] : [])
    }
  } catch (error) {
    return {
      ...entry,
      outcome: "unverified",
      error: error instanceof Error ? error.message : String(error),
    }
  }
  if (inspected.renderError !== undefined)
    return { ...entry, outcome: "unverified", error: inspected.renderError }
  return inspected.defects.length
    ? { ...entry, outcome: "failed", defects: inspected.defects }
    : { ...entry, outcome: "passed", fields, labProofs }
}

/** Every installed, active presentation of the registered catalog. */
export async function checkBlockFieldCoverage(): Promise<CoverageOutcome[]> {
  const catalog = await readRegisteredVerificationCatalog()
  const render = renderInBlockList(catalog)
  return catalog.entries
    .filter((entry) => entry.installed && entry.state === "active")
    .map((entry) =>
      checkPresentationCoverage(
        {
          type: entry.type,
          presentation: entry.id,
          rendererSource: entry.rendererSource,
        },
        blockDefs[entry.type as Block["type"]],
        render
      )
    )
}
