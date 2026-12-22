import {
  cloneElement,
  createElement,
  isValidElement,
  type ReactNode,
} from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  BlockList,
  type BlockRendererRegistry,
} from "@/components/blocks/block-list"
import { blockDefs, type Block } from "@/convex/lib/blocks"
import { isOptionalField } from "@/convex/lib/blocks/requiredFields"
import { walkDef, walkValue } from "@/convex/lib/blocks/walk"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { isPlaceholderImage } from "@/convex/lib/blocks/primitives"
import { isPlaceholderImageSource } from "@/components/block-kit"
import { readRegisteredVerificationCatalog } from "./verification-catalog"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { CONTACT_EDITABLE_DEFAULTS } from "@/lib/forms/contact"
import { contactFormPresentation } from "@/lib/forms/contact-presentation"
import type { ContactFormBlock } from "@/convex/lib/blocks/contactForm"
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
function inspectCoverageFixture(
  fixture: CoverageFixture,
  descriptor: CoverageDescriptor,
  render: (block: Block, ctx: BlockRenderContext) => ReactNode,
  isolated = false
): { defects: CoverageDefect[]; renderError?: string; provenPaths?: string[] } {
  // Expected values come from the pure engine definition, never from emitted
  // callbacks. Render the original omitted/empty fixture below unchanged.
  // Form module: its blocks render default contact copy for empty fields.
  const formBlock = descriptor.requiresModule === "form"
  const effectiveBlock = formBlock
    ? { ...fixture.block, primary: { ...(fixture.block.primary as Record<string, unknown>), ...Object.fromEntries(Object.entries(CONTACT_EDITABLE_DEFAULTS.en).map(([key, fallback]) => [key, (fixture.block.primary as Record<string, string>)[key]?.trim() || fallback])) } }
    : fixture.block
  const defects: CoverageDefect[] = []
  const fail = (path: string, problem: string) =>
    defects.push({ path, kind: kinds.get(path), problem })
  const seen = new Map<string, string[]>()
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
  if (fixture.pageHeading) kinds.set("page.heading", "richText")
  const expected = new Set(fixture.expectedPaths)
  if (formBlock && !isolated)
    for (const field of fieldCoverageInventory("contact-form", descriptor))
      if (field.kind === "text" && field.status !== "unsupported") expected.add(field.path)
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
    const value =
      path === "page.heading"
        ? fixture.pageHeading
        : coverageValueAt(effectiveBlock, path)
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
      // The host draws the stored system icon (an svg), or nothing while empty.
      const drawn = html.includes("<svg")
      if (drawn !== (typeof value === "string" && value.trim().length > 0))
        fail(path, `icon host/value association disagrees with descriptor value`)
    } else {
      const text =
        kind === "richText" ? richTextToPlainText(String(value)) : String(value)
      const actual = html.replace(/<[^>]*>/g, "")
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
  }
  try {
    const html = renderToStaticMarkup(
      render(structuredClone(fixture.block) as Block, ctx)
    )
    for (const path of expected)
      if (!seen.has(path)) fail(path, `missing emitted kit host`)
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
  return { defects, provenPaths: [...expected].filter((path) => seen.has(path) && !defects.some((defect) => defect.path === path)) }
}

/** Prove conditional slots using the same host/value stamping as block coverage. */
export function inspectConditionalContactCoverage(
  fixture: CoverageFixture,
  presentation: typeof contactFormPresentation = contactFormPresentation
): { defects: CoverageDefect[]; proofs: { path: string; reason: string }[] } {
  const defects: CoverageDefect[] = []
  const proofs: { path: string; reason: string }[] = []
  for (const { path } of blockDefs["contact-form"].coverage) {
    const key = path.slice("primary.".length) as keyof ReturnType<typeof contactFormPresentation>["slots"]
    const authored = coverageValueAt(fixture.block, path)
    let copyMatches = false
    const result = inspectCoverageFixture(
      { ...fixture, expectedPaths: [path] },
      blockDefs["contact-form"],
      (block, ctx) => {
        const view = presentation(block as ContactFormBlock, ctx)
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
  render: (block: Block, ctx: BlockRenderContext) => ReactNode
): string[] {
  const { defects, renderError } = inspectCoverageFixture(
    fixture,
    descriptor,
    render
  )
  return [
    ...defects.map(({ path, problem }) => `${path}: ${problem}`),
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
  render: (block: Block, ctx: BlockRenderContext) => ReactNode
): string[] {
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
    renderToStaticMarkup(
      render(structuredClone(block) as Block, {
        locale: "en",
        defaultLocale: "en",
        pagePaths: {},
        isPreview: true,
        previewField: record,
        previewRichText: record,
      })
    )
  } catch (error) {
    return [
      `${label}: render threw in the editor preview: ${error instanceof Error ? error.message : String(error)}`,
    ]
  }
  return [
    ...expected.hosts
      .filter((path) => !seen.has(path))
      .map((path) => `${label}: ${path}: required field host missing in the editor preview`),
    ...(expected.slots ?? [])
      .filter((path) => seen.get(path) !== true)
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
  render: (block: Block, ctx: BlockRenderContext) => ReactNode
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
      renderToStaticMarkup(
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
      render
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
  for (const presentation of presentations)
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
          renderInBlockList(catalog, options.registry)
        ).map(
          (failure) =>
            `field coverage presentation ${presentation.id}: ${failure}`
        )
      )
      if (fixture.previewPaths?.length)
        failures.push(
          ...verifyPreviewHosts(
            `field coverage presentation ${presentation.id}: ${fixture.block.type}/${fixture.id}`,
            recorded,
            { hosts: fixture.previewPaths, slots: fixture.previewPaths },
            renderInBlockList(catalog, options.registry)
          )
        )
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
    if (entry.type === "contact-form" && entry.presentation === "default") {
      const conditional = inspectConditionalContactCoverage(filled)
      inspected.defects.push(...conditional.defects)
      labProofs = conditional.proofs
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
