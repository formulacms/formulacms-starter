import { existsSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { posix, relative } from "node:path"
import { englishBlockWrite } from "../../place"
import {
  blockModulePaths, LIBRARY_BLOCK_MANIFEST,
  pastedCssBeside, readListFile, readListSource, SITE_BLOCK_MANIFEST, type ListSource,
} from "../../site/list-source"
import { renderSiteChrome, renderSiteFonts, renderSiteParts, renderSiteScripts, renderSiteStyles, renderSiteText } from "../../site/generated-outputs"
import { removedTableNotes, renderSiteTables } from "../../site/own-tables"

/**
 * Block-registration emitter (ADR-0021). `lib/blocks/blocks.manifest.json` is
 * the single source of truth for the registered block set + picker metadata;
 * the export/import/validator-union/`blockDefs` blocks in
 * `convex/lib/blocks/index.ts`, the lucide import + `BLOCK_METADATA` in
 * `lib/blocks/builder.ts`, and the renderer imports + `BLOCK_COMPONENTS` in
 * `components/blocks/block-registry.tsx`, the query-scoped simulator
 * registry, and its ambient module declarations are *projected* from it.
 *
 * Registering a block = append a manifest entry + regenerate. Deleting =
 * drop the entry + regenerate. Updating metadata = edit the entry + regenerate.
 * This replaces the per-arm regex surgery (and its inverse removers) that the
 * persist path used to apply to those three files: each generated region is now
 * rebuilt wholesale from a pure render function, so there is no whitespace- or
 * quote-sensitive marker to miss and no remove-then-re-add dance.
 *
 * The output deliberately reproduces the prior patch-writer's style (trailing
 * commas in the `v.union(...)` arms, 2-space indent, no semicolons). It does NOT
 * run Prettier: the union's trailing comma is not `es5`-Prettier output, so a
 * format pass would fight the committed shape and the round-trip tests.
 */

import { rendererComponentName, toCamel, toPascal } from "./naming"
import { assertAuthoringPath, projectRoot, rootFile } from "./paths"
import {
  assertBlockWritesReady,
  writeBlockFileAtomically,
  withBlockWrite,
} from "./write-lock"

export const BLOCK_ADMISSION_RULES = [
  "top-level-items", "heading-as", "title-contract", "heading-floor-parent", "heading-outline",
] as const
export type BlockAdmissionRule = (typeof BLOCK_ADMISSION_RULES)[number]
export const BLOCK_RECORDABLE_EXEMPTIONS: readonly BlockAdmissionRule[] = ["top-level-items"]

/** Mirrors the `BlockOrigin` union in lib/blocks/builder.ts. */
export type BlockOrigin = "system" | "user"

export type BlockManifestEntry = {
  type: string
  label: string
  description: string
  icon: string
  group: string
  /** Explicit provenance: shipped reference block or block authored on this site. */
  origin: BlockOrigin
  admission: { exempt: readonly BlockAdmissionRule[] }
  /** False keeps the descriptor readable but removes it from authoring. */
  selected?: boolean
  /** True stops new use. The code stays installed, so pages keep the block. */
  archived?: boolean
}

export type BlockRegistration = BlockManifestEntry & {
  /** Resolved installed-code selection; absent in the manifest means true. */
  selected: boolean
  /** camelCase descriptor name, e.g. "heroAgency" (and its file stem). */
  camel: string
  /** PascalCase, e.g. "HeroAgency" (renderer export + `*Block` type prefix). */
  pascal: string
  /** index.ts descriptor module specifier (camelCase file). */
  descriptorPath: string
  rendererPath: string
  /** The block's own style file, loaded in layer `site-blocks`. May not exist. */
  stylePath: string
  descriptorModule: string
  /** block-list renderer module specifier (kebab-case file). */
  rendererModule: string
  /** Exported renderer component name. */
  componentName: string
  /** The name a generated registry imports the renderer under, unique per
   *  type: `rich-text` and `rich-text-section` both export `RichTextSection`. */
  rendererAlias: string
}

export type RegistrationFile =
  | "index" | "builder" | "blockRegistry" | "blockSim" | "tweakLocTypes"
  | "blockStyles" | SiteFile

/** The files that take what the site owner has in `site/`. They depend on that folder, not on the block list. */
const SITE_FILES = {
  siteParts: { path: "lib/site/parts.generated.tsx", render: renderSiteParts },
  siteStyles: { path: "app/site-styles.generated.css", render: renderSiteStyles },
  siteChrome: { path: "lib/site/chrome.generated.tsx", render: renderSiteChrome },
  siteFonts: { path: "lib/site/fonts.generated.ts", render: renderSiteFonts },
  siteScripts: { path: "lib/site/scripts.generated.ts", render: renderSiteScripts },
  siteText: { path: "lib/site/text.generated.ts", render: renderSiteText },
  siteTables: { path: "convex/lib/siteTables.generated.ts", render: renderSiteTables },
}
type SiteFile = keyof typeof SITE_FILES
const isSiteFile = (file: RegistrationFile): file is SiteFile => file in SITE_FILES
export const SITE_FILE_PATHS = Object.values(SITE_FILES).map(({ path }) => path)

export const MANIFEST_PATH = "lib/blocks/blocks.manifest.json"
const INDEX_PATH = "convex/lib/blocks/index.ts"
const BUILDER_PATH = "lib/blocks/builder.ts"
const BLOCK_REGISTRY_PATH = "components/blocks/block-registry.tsx"
const BLOCK_SIM_PATH = "components/blocks/block-sim-registry.tsx"
const TWEAK_LOC_TYPES_PATH = "components/blocks/tweak-loc-modules.d.ts"
/** The one CSS file the three block layouts load after app/globals.css. */
export const BLOCK_STYLES_PATH = "components/blocks/block-styles.css"
const GLOBALS_CSS_PATH = "app/globals.css"

const FILE_PATHS: Record<Exclude<RegistrationFile, SiteFile>, string> = {
  index: INDEX_PATH,
  builder: BUILDER_PATH,
  blockRegistry: BLOCK_REGISTRY_PATH,
  blockSim: BLOCK_SIM_PATH,
  tweakLocTypes: TWEAK_LOC_TYPES_PATH,
  blockStyles: BLOCK_STYLES_PATH,
}
const filePath = (file: RegistrationFile) => isSiteFile(file) ? SITE_FILES[file].path : FILE_PATHS[file]
export const BLOCK_REGISTRATION_PATHS = [...Object.values(FILE_PATHS), ...SITE_FILE_PATHS]

const ALL_FILES: RegistrationFile[] = [
  "index",
  "builder",
  "blockRegistry",
  "blockSim",
  "tweakLocTypes",
  "blockStyles",
  "siteParts",
  "siteStyles",
  "siteChrome",
  "siteFonts",
  "siteScripts",
  "siteText",
  "siteTables",
]

export function toRegistration(entry: BlockManifestEntry, source?: ListSource): BlockRegistration {
  assertManifestOrigin(entry)
  const camel = toCamel(entry.type)
  const pascal = toPascal(entry.type)
  const paths = blockModulePaths(entry.type, source)
  return {
    ...entry,
    selected: entry.selected !== false,
    camel,
    pascal,
    descriptorPath: paths.descriptor,
    rendererPath: paths.renderer,
    stylePath: paths.style,
    descriptorModule: paths.descriptor.startsWith("site/") ? `../../../${paths.descriptor.slice(0, -3)}` : `./${camel}`,
    rendererModule: paths.renderer.startsWith("site/") ? `../../${paths.renderer.slice(0, -4)}` : `./${entry.type}`,
    componentName: rendererComponentName(entry.type),
    rendererAlias: rendererAlias(pascal),
  }
}

export function manifestToRegistrations(
  entries: readonly BlockManifestEntry[],
  source?: ListSource
): BlockRegistration[] {
  return entries.map((entry) => toRegistration(entry, source))
}

export type BlockCodeProfile = {
  /** Every descriptor still known to the readable storage/public profile. */
  registered: BlockRegistration[]
  /** The statically installed authoring/simulator profile. */
  installed: BlockRegistration[]
  /** Registered descriptors intentionally disabled from authoring. */
  disabled: BlockRegistration[]
}

/**
 * Compose the one static block profile used by generation and release
 * projections. `selected` on a manifest entry is the default installed set;
 * a release may pass an explicit list to project a smaller starter without
 * mutating the source manifest. There is deliberately no module-state read
 * or runtime registry mutation here.
 */
export function composeBlockProfile(
  entries: readonly BlockManifestEntry[],
  installedTypes?: readonly string[]
): BlockCodeProfile {
  const registered = manifestToRegistrations(entries)
  const registeredByType = new Map(
    registered.map((entry) => [entry.type, entry])
  )
  if (registeredByType.size !== registered.length) {
    throw new Error("Block manifest contains duplicate types.")
  }

  const installed = installedTypes
    ? installedTypes.map((type) => {
        const entry = registeredByType.get(type)
        if (!entry)
          throw new Error(`Installed block is not registered: ${type}`)
        return { ...entry, selected: true }
      })
    : registered.filter((entry) => entry.selected)
  const installedTypesSet = new Set(installed.map((entry) => entry.type))
  if (installedTypesSet.size !== installed.length) {
    throw new Error("Block profile contains duplicate installed types.")
  }
  return {
    registered,
    installed,
    disabled: registered.filter((entry) => !installedTypesSet.has(entry.type)),
  }
}

// ── manifest IO ─────────────────────────────────────────────────────────────

/**
 * The single authority on what a manifest entry is. Exported because the
 * starter release path reads the same file from two roots synchronously and
 * cannot go through `readManifest` (async, one fixed path) — see
 * `blockCandidateTypes` in scripts/starter/release-lib.ts.
 */
export function isManifestEntry(value: unknown): value is BlockManifestEntry {
  return !!value && typeof value === "object" && !wrongKey(value as Record<string, unknown>)
}

const isText = (value: unknown) => typeof value === "string"
const isChoice = (value: unknown) => value === undefined || typeof value === "boolean"
const ENTRY_KEYS: Record<keyof BlockManifestEntry, (value: unknown) => boolean> = {
  type: isText,
  label: isText,
  description: isText,
  icon: isText,
  group: isText,
  origin: (value) => value === "system" || value === "user",
  admission: (value) => {
    const exempt = (value as { exempt?: unknown } | null | undefined)?.exempt
    return Array.isArray(exempt) &&
      exempt.every((rule) => (BLOCK_RECORDABLE_EXEMPTIONS as readonly unknown[]).includes(rule))
  },
  selected: isChoice,
  archived: isChoice,
}
const wrongKey = (entry: Record<string, unknown>) =>
  Object.entries(ENTRY_KEYS).find(([key, isRight]) => !isRight(entry[key]))?.[0]

/** What is wrong with the first refused entry, in one sentence. */
function entryFault(entries: unknown[]): string {
  const index = entries.findIndex((entry) => !isManifestEntry(entry))
  const entry = entries[index]
  if (!entry || typeof entry !== "object") return `entry ${index + 1} is not an object`
  const keys = entry as Record<string, unknown>
  const key = wrongKey(keys)!
  const unknown = Object.keys(keys).filter((name) => !(name in ENTRY_KEYS)).map((name) => `"${name}"`)
  return `the entry ${isText(keys.type) ? `"${keys.type}"` : index + 1} ` +
    (key in keys ? `has a wrong value for the key "${key}"` : `has no key "${key}"`) +
    (unknown.length ? ` and has the unknown key ${unknown.join(", ")}` : "")
}

/** Approved developer-facing refusal, shared by async and release readers. */
export function manifestOriginMessage(block: string, file: string): string {
  return englishBlockWrite("write.origin", { block, file })
}

export class BlockManifestOriginError extends Error {
  readonly code = "BLOCK_MANIFEST_ORIGIN_REQUIRED"
  constructor(
    readonly block: string,
    readonly file: string
  ) {
    super(manifestOriginMessage(block, file))
    this.name = "BlockManifestOriginError"
  }
}

/** Module namespaces may have different Error constructors; keep finite data. */
export function asManifestOriginError(
  error: unknown
): BlockManifestOriginError | null {
  if (!error || typeof error !== "object") return null
  const value = error as { code?: unknown; block?: unknown; file?: unknown }
  return value.code === "BLOCK_MANIFEST_ORIGIN_REQUIRED" &&
    typeof value.block === "string" &&
    typeof value.file === "string"
    ? new BlockManifestOriginError(value.block, value.file)
    : null
}

function assertManifestOrigin(
  entry: Pick<BlockManifestEntry, "type" | "origin">,
  file = MANIFEST_PATH
): void {
  if (entry.origin !== "system" && entry.origin !== "user") {
    throw new BlockManifestOriginError(entry.type, file)
  }
}

/** Validate every reader against the same metadata and origin contract. */
export function validateManifestEntries(
  parsed: unknown,
  file = MANIFEST_PATH
): BlockManifestEntry[] {
  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof entry.type === "string"
      ) {
        assertManifestOrigin(entry, file)
        assertRecordableExemptions(entry, file)
      }
    }
    if (parsed.every(isManifestEntry)) return parsed
    throw new Error(`${file} is not a valid block manifest: ${entryFault(parsed)}.`)
  }
  throw new Error(`${file} is not a valid block manifest.`)
}

function assertRecordableExemptions(entry: unknown, file = MANIFEST_PATH): void {
  if (!entry || typeof entry !== "object") return
  const admission = (entry as { admission?: { exempt?: unknown } }).admission
  if (!admission || !Array.isArray(admission.exempt)) return
  for (const rule of admission.exempt) {
    if (typeof rule === "string" &&
      (BLOCK_ADMISSION_RULES as readonly string[]).includes(rule) &&
      !(BLOCK_RECORDABLE_EXEMPTIONS as readonly string[]).includes(rule)) {
      throw new Error(`${file}: admission rule "${rule}" is not exemptable.`)
    }
  }
}

/** Keep persisted key order stable so re-serialization is diff-free. */
function normalizeEntry(e: BlockManifestEntry): BlockManifestEntry {
  assertManifestOrigin(e)
  assertRecordableExemptions(e)
  if (!isManifestEntry(e)) throw new Error(`${MANIFEST_PATH} is not a valid block manifest.`)
  return {
    type: e.type,
    label: e.label,
    description: e.description,
    icon: e.icon,
    group: e.group,
    origin: e.origin,
    admission: { exempt: [...e.admission.exempt] },
    // Only carry the opt-out; the default installed profile stays diff-free.
    ...(e.selected === false ? { selected: false } : {}),
    ...(e.archived ? { archived: true } : {}),
  }
}

export function resolveBlockManifest(source: ListSource, parsed: unknown): BlockManifestEntry[] {
  return validateManifestEntries(parsed, source.blocks).map(normalizeEntry)
}

export function readManifestSync(root = projectRoot()): BlockManifestEntry[] {
  const source = readListSource(root)
  return resolveBlockManifest(source, readListFile(root, source.blocks, "blocks"))
}

export async function readManifest(root = projectRoot()): Promise<BlockManifestEntry[]> {
  return readManifestSync(root)
}

function serializeManifest(entries: BlockManifestEntry[]): string {
  return `${JSON.stringify(entries.map(normalizeEntry), null, 2)}\n`
}

async function writeIfChanged(
  root: string,
  path: string,
  next: string
): Promise<boolean> {
  let current: string | undefined
  try {
    current = await readFile(path, "utf8")
  } catch {
    current = undefined
  }
  if (current === next) return false
  assertAuthoringPath(root, path)
  writeBlockFileAtomically(root, relative(root, path), next)
  return true
}

/** Returns true when the manifest file's content actually changed. */
export async function writeManifest(
  root: string,
  entries: BlockManifestEntry[]
): Promise<boolean> {
  return withBlockWrite(
    root,
    { block: entries[0]?.type ?? "blocks", source: "writeManifest" },
    () => {
      const source = readListSource(root)
      const site = source.blocks === SITE_BLOCK_MANIFEST
      const next = site
        ? `${JSON.stringify({ $format: 1, blocks: entries.map(normalizeEntry) }, null, 2)}\n`
        : serializeManifest(entries)
      return writeIfChanged(root, rootFile(root, source.blocks), next)
    }
  )
}

// ── region renderers (pure) ─────────────────────────────────────────────────

function rendererAlias(pascal: string) {
  return `${pascal}Renderer`
}

function descriptorNames({ camel, pascal }: Pick<BlockRegistration, "camel" | "pascal">) {
  return [`${camel}Def`, `${camel}Block`, `${pascal}Block`] as const
}

export function registrationIdentifiers(type: string) {
  const pascal = toPascal(type)
  const renderer = [rendererAlias(pascal)]
  return [
    [INDEX_PATH, descriptorNames({ camel: toCamel(type), pascal })],
    [BLOCK_REGISTRY_PATH, renderer],
    [BLOCK_SIM_PATH, renderer],
  ] as const
}

export function renderBlockExports(regs: BlockRegistration[]): string {
  return regs
    .map((r) => {
      const [def, validator, block] = descriptorNames(r)
      return `export { ${def}, ${validator} } from "${r.descriptorModule}"\n` +
        `export type { ${block} } from "${r.descriptorModule}"`
    })
    .join("\n\n")
}

export function renderBlockImports(regs: BlockRegistration[]): string {
  return [
    'import { withBlockOccurrencePresentation } from "./occurrencePresentation"',
    ...regs.map((r) => `import { ${r.camel}Def } from "${r.descriptorModule}"`),
  ].join("\n")
}

export function renderBlockValidator(regs: BlockRegistration[]): string {
  const arms = regs
    .map((r) => `  withBlockOccurrencePresentation(${r.camel}Def.validator),`)
    .join("\n")
  return `export const blockValidator = v.union(\n${arms}\n)`
}

export function renderInstalledBlockValidator(
  regs: BlockRegistration[]
): string {
  const selected = regs.filter((r) => r.selected)
  const arms = selected
    .map((r) => `  withBlockOccurrencePresentation(${r.camel}Def.validator),`)
    .join("\n")
  return `export const installedBlockValidator = v.union(\n${arms}\n)`
}

export function renderBlockDefs(regs: BlockRegistration[]): string {
  const entries = regs.map((r) => `  "${r.type}": ${r.camel}Def,`).join("\n")
  const paths = regs.map((r) => `  "${r.type}": { descriptor: "${r.descriptorPath}", renderer: "${r.rendererPath}" },`).join("\n")
  return `export const blockDefs = {\n${entries}\n} as const\n\nexport const BLOCK_SOURCE_PATHS = {\n${paths}\n} as const`
}

export function renderInstalledBlockDefs(regs: BlockRegistration[]): string {
  const entries = regs
    .filter((r) => r.selected)
    .map((r) => `  "${r.type}": ${r.camel}Def,`)
    .join("\n")
  return `export const installedBlockDefs = {\n${entries}\n} as const`
}

/** The whole archive list, in the one order that every reader compares. */
export function archivedBlockTypes(
  entries: readonly Pick<BlockManifestEntry, "type" | "archived">[]
): string[] {
  return entries.filter((entry) => entry.archived).map((entry) => entry.type).sort()
}

export function renderArchivedBlockTypes(regs: BlockRegistration[]): string {
  return `export const ARCHIVED_BLOCK_TYPES: readonly string[] = ${JSON.stringify(archivedBlockTypes(regs))}`
}

export function renderLucideImport(regs: BlockRegistration[]): string {
  const icons = [...new Set(regs.map((r) => r.icon))].sort()
  const lines = icons.map((icon) => `  ${icon},`).join("\n")
  return `import {\n${lines}\n  type LucideIcon,\n} from "lucide-react"`
}

export function renderBlockMetadata(regs: BlockRegistration[]): string {
  regs.forEach((entry) => assertManifestOrigin(entry))
  const entries = regs
    .map(
      (r) =>
        `  "${r.type}": {\n` +
        `    label: ${JSON.stringify(r.label)},\n` +
        `    description: ${JSON.stringify(r.description)},\n` +
        `    icon: ${r.icon},\n` +
        `    group: ${JSON.stringify(r.group)},\n` +
        `    origin: ${JSON.stringify(r.origin)},\n` +
        `  },`
    )
    .join("\n")
  return (
    "export const BLOCK_METADATA: Partial<Record<RegisteredBlockType, BlockMetadata>> &\n" +
    "  Record<BlockType, BlockMetadata> = {\n" +
    `${entries}\n}`
  )
}

export function renderRendererImports(regs: BlockRegistration[]): string {
  return regs
    .map(
      (r) =>
        `import { ${r.componentName} as ${r.rendererAlias} } from "${r.rendererModule}"`
    )
    .join("\n")
}

export function renderSimulatorRendererImports(
  regs: BlockRegistration[]
): string {
  return regs
    .filter((r) => r.selected)
    .map(
      (r) =>
        `import { ${r.componentName} as ${r.rendererAlias} } from "@/${r.rendererPath.slice(0, -4)}?tweak-loc"`
    )
    .join("\n")
}

export function renderBlockComponents(regs: BlockRegistration[]): string {
  const entries = regs
    .map(
      (r) =>
        `  "${r.type}": (block, ctx) => <${r.rendererAlias} block={block} ctx={ctx} />,`
    )
    .join("\n")
  return (
    `export const BLOCK_COMPONENTS = {\n${entries}\n} satisfies {\n` +
    `  [T in Block["type"]]: (\n` +
    `    block: Extract<Block, { type: T }>,\n` +
    `    ctx: BlockRenderContext\n` +
    `  ) => React.ReactNode\n}`
  )
}

export function renderSimulatorBlockComponents(
  regs: BlockRegistration[]
): string {
  return renderBlockComponents(regs.filter((r) => r.selected))
    .replace(
      "export const BLOCK_COMPONENTS",
      "export const BLOCK_SIM_COMPONENTS"
    )
    .replaceAll('Block["type"]', 'InstalledBlock["type"]')
    .replaceAll("Extract<Block,", "Extract<InstalledBlock,")
}

export function renderTweakLocModuleDeclarations(
  regs: BlockRegistration[]
): string {
  return regs
    .filter((r) => r.selected)
    .map(
      (r) =>
        `declare module "@/${r.rendererPath.slice(0, -4)}?tweak-loc" {\n` +
        `  export { ${r.componentName} } from "@/${r.rendererPath.slice(0, -4)}"\n` +
        `}`
    )
    .join("\n")
}

const REGION_RENDERERS: Record<
  Exclude<RegistrationFile, "blockStyles" | SiteFile>,
  Array<[string, (regs: BlockRegistration[]) => string]>
> = {
  index: [
    ["block-exports", renderBlockExports],
    ["block-imports", renderBlockImports],
    ["block-validator", renderBlockValidator],
    ["block-defs", renderBlockDefs],
    ["block-installed-validator", renderInstalledBlockValidator],
    ["block-installed-defs", renderInstalledBlockDefs],
    ["block-archived", renderArchivedBlockTypes],
  ],
  builder: [
    [
      "block-icons",
      (regs) => renderLucideImport(regs.filter((r) => r.selected)),
    ],
    [
      "block-metadata",
      (regs) => renderBlockMetadata(regs.filter((r) => r.selected)),
    ],
  ],
  blockRegistry: [
    ["block-renderer-imports", renderRendererImports],
    ["block-components", renderBlockComponents],
  ],
  blockSim: [
    [
      "block-sim-renderer-imports",
      (regs) => renderSimulatorRendererImports(regs.filter((r) => r.selected)),
    ],
    [
      "block-sim-components",
      (regs) => renderSimulatorBlockComponents(regs.filter((r) => r.selected)),
    ],
  ],
  tweakLocTypes: [
    [
      "tweak-loc-modules",
      (regs) =>
        renderTweakLocModuleDeclarations(regs.filter((r) => r.selected)),
    ],
  ],
}

// ── region replacement ───────────────────────────────────────────────────────

/** Replace the body between the `// @block-codegen:<name>:start` and `:end`
 *  marker lines with `body`. The markers are matched literally — one substring
 *  search each, no whitespace-sensitive regex. */
function replaceRegion(source: string, name: string, body: string): string {
  const start = `// @block-codegen:${name}:start`
  const end = `// @block-codegen:${name}:end`
  const startIdx = source.indexOf(start)
  const endIdx = source.indexOf(end)
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing @block-codegen region "${name}".`)
  }
  const before = source.slice(0, startIdx + start.length)
  const after = source.slice(endIdx)
  return `${before}\n${body}\n${after}`
}

/**
 * The block style index (CSS cannot hold the `//` region markers, so the whole
 * file is generated). Line 1 repeats the cascade-layer order of
 * app/globals.css: layer order is set by first appearance, so the index must
 * declare it identically even if a bundler places it first. Each block that has
 * a style file on disk is imported into layer
 * `site-blocks`. The CSS of a pasted section (`pasted.css`) names its layers itself, below the
 * classes of the Block editor. A missing file is never listed: one bad `@import` breaks the
 * CSS of every surface. `app/globals-layer-order.node.test.ts` guards the shape.
 */
export function renderBlockStyleIndex(
  regs: BlockRegistration[],
  layerOrderLine: string,
  exists: (stylePath: string) => boolean
): string {
  const imports = regs
    .flatMap((r) => [[pastedCssBeside(r.stylePath), ""], [r.stylePath, " layer(site-blocks)"]] as const)
    .filter(([path]) => exists(path))
    .map(([path, layer]) => {
      const href = posix.relative(posix.dirname(BLOCK_STYLES_PATH), path)
      return `@import "${href.startsWith(".") ? href : `./${href}`}"${layer};`
    })
  return [
    layerOrderLine,
    "",
    "/* Generated by `pnpm blocks:sync` from the block list. Do not edit by hand:",
    " * write a block's CSS in its own style file. */",
    ...imports,
    "",
  ].join("\n")
}

/** Line 1 of app/globals.css, or the index's own current line 1 when absent. */
function globalsLayerLine(root: string, current: string): string {
  try {
    return readFileSync(rootFile(root, GLOBALS_CSS_PATH), "utf8").split("\n", 1)[0]!
  } catch {
    return current.split("\n", 1)[0]!
  }
}

export function renderRegistrationFile(
  file: RegistrationFile,
  current: string,
  regs: BlockRegistration[],
  root = projectRoot(),
  assumeStyleFiles: readonly string[] = []
): string {
  if (file === "blockStyles")
    return renderBlockStyleIndex(
      regs,
      globalsLayerLine(root, current),
      (stylePath) =>
        assumeStyleFiles.includes(stylePath) || existsSync(rootFile(root, stylePath))
    )
  if (isSiteFile(file)) return SITE_FILES[file].render(root)
  let next = current
  for (const [name, render] of REGION_RENDERERS[file]) {
    next = replaceRegion(next, name, render(regs))
  }
  return next
}

/**
 * Regenerate the generated regions of the registration projection files from `regs`.
 * Writes (and reports) only the files whose content actually changed, so a
 * metadata-only edit touches `builder.ts` alone. Returns changed paths in the
 * canonical index → builder → block-list order.
 */
export async function syncRegistration(
  regs: BlockRegistration[],
  opts: {
    root?: string
    only?: RegistrationFile[]
    dryRun?: boolean
    /** Style files a dry run treats as present, because the real run writes them first. */
    assumeStyleFiles?: readonly string[]
    afterWrite?: (file: RegistrationFile, path: string) => void | Promise<void>
  } = {}
): Promise<{ files: string[] }> {
  const root = opts.root ?? projectRoot()
  regs = manifestToRegistrations(regs, readListSource(root))
  const run = async (): Promise<{ files: string[] }> => {
    const targets = opts.only ?? ALL_FILES
    const targetSet = new Set(targets)
    const changed: string[] = []
    // The three registration files share no data, so read them together. The
    // write pass below stays sequential and ordered — `afterWrite` reports
    // persistence stages in the canonical index → builder → block-list order.
    const sources = new Map(
      (
        await Promise.all(
          ALL_FILES.filter((file) => targetSet.has(file)).map(async (file) => {
            try {
              return [
                file,
                await readFile(rootFile(root, filePath(file)), "utf8"),
              ] as const
            } catch (error) {
              // Tools-absent created applications intentionally omit the simulator
              // projections. Older narrow fixtures also predate these files.
              // Regenerate them only where the selected application retains them.
              if (
                (file === "blockSim" || file === "tweakLocTypes" || file === "blockStyles" || isSiteFile(file)) &&
                (error as NodeJS.ErrnoException).code === "ENOENT"
              ) {
                return null
              }
              throw error
            }
          })
        )
      ).filter(
        (entry): entry is readonly [RegistrationFile, string] => entry !== null
      )
    )
    for (const file of ALL_FILES) {
      if (!targetSet.has(file)) continue
      if (!sources.has(file)) continue
      const relPath = filePath(file)
      const absPath = rootFile(root, relPath)
      const current = sources.get(file)!
      const next = renderRegistrationFile(file, current, regs, root, opts.assumeStyleFiles)
      if (next !== current) {
        if (!opts.dryRun) {
          assertAuthoringPath(root, absPath)
          writeBlockFileAtomically(root, relPath, next)
          if (file === "siteTables") for (const note of removedTableNotes(root, current, next)) console.warn(note)
          await opts.afterWrite?.(file, relPath)
        }
        changed.push(relPath)
      }
    }
    return { files: changed }
  }
  if (opts.dryRun) {
    assertBlockWritesReady(root)
    return run()
  }
  return withBlockWrite(
    root,
    { block: regs[0]?.type ?? "blocks", source: "syncRegistration" },
    run
  )
}
