import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { ContentTypeManifestEntry } from "./manifest"
import { contentTypeDescriptorModule, listEntries, readListSource, SITE_CONTENT_TYPE_MANIFEST, type ListSource } from "../../site/list-source"

export const CONTENT_TYPE_MANIFEST_PATH =
  "convex/lib/contentTypes/content-types.manifest.json"

export type RegistrationFile =
  | "index"
  | "pageTypes"
  | "schema"
  | "inputShapes"
  | "selection"
  | "renderers"

export const CONTENT_TYPE_REGISTRATION_FILES: Record<RegistrationFile, string> = {
  index: "convex/lib/contentTypes/registry.generated.ts",
  pageTypes: "convex/lib/pages/pageTypes.generated.ts",
  schema: "convex/lib/contentTypes/schemaArms.generated.ts",
  inputShapes: "convex/lib/contentTypes/inputShapes.generated.ts",
  selection: "convex/lib/contentTypes/starterSelection.generated.ts",
  renderers: "components/content-types/renderers.generated.ts",
}

const ALL_FILES = Object.keys(CONTENT_TYPE_REGISTRATION_FILES) as RegistrationFile[]

function generatedFile(source: ListSource | undefined, ...sections: string[]): string {
  return [
    `// Generated from ${source?.contentTypes ?? CONTENT_TYPE_MANIFEST_PATH}. Do not edit; run pnpm content-types:sync.`,
    ...sections.filter(Boolean),
  ].join("\n\n") + "\n"
}

function objectKey(value: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value)
    ? value
    : JSON.stringify(value)
}

function literalUnion(types: string[]): string {
  return types.map((type) => JSON.stringify(type)).join(" | ")
}

function validatorArms(entries: ContentTypeManifestEntry[]): string {
  return entries
    .map((entry) => `  v.literal(${JSON.stringify(entry.type)})`)
    .join(",\n")
}

export function renderRegistryFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
) {
  const imports = entries
    .map(
      (entry) =>
        `import { ${entry.exportName} } from "${contentTypeDescriptorModule(entry.type, entry.module, source)}"`
    )
    .join("\n")
  const definitions = [
    "export const contentTypeDefs = {",
    ...entries.map(
      (entry) =>
        `  ${objectKey(entry.type)}: ${entry.exportName},`
    ),
    "} as const satisfies Record<string, ContentTypeDescriptor>",
  ].join("\n")
  const validator = [
    "export const contentTypeValidator = v.union(",
    validatorArms(entries),
    ")",
  ].join("\n")
  const union = literalUnion(entries.map((entry) => entry.type))
  const guard = [
    `type _RegisteredContentType = ${union}`,
    "type _RegistryMatchesValidator = keyof typeof contentTypeDefs extends",
    "  _RegisteredContentType",
    "  ? _RegisteredContentType extends keyof typeof contentTypeDefs",
    "    ? true",
    "    : never",
    "  : never",
    "const _registryValidatorGuard: _RegistryMatchesValidator = true",
    "void _registryValidatorGuard",
  ].join("\n")
  return generatedFile(source,
    'import { v } from "convex/values"',
    'import type { ContentTypeDescriptor } from "./types"',
    imports, definitions, validator, guard,
    source?.contentTypes === SITE_CONTENT_TYPE_MANIFEST
      ? `export const siteContentTypeLabels = ${JSON.stringify(Object.fromEntries(entries.map((entry) => [entry.type, entry.labels])), null, 2)} as const`
      : ""
  )
}

export function renderPageTypesFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
) {
  const values = entries
    .map((entry) => `  ${JSON.stringify(entry.type)},`)
    .join("\n")
  const sections = {
    pageTypes: `export const PAGE_TYPES = [\n${values}\n] as const`,
    validator: [
      "export const pageTypeValidator = v.union(",
      validatorArms(entries),
      ")",
    ].join("\n"),
  }
  return generatedFile(source, 'import { v } from "convex/values"', ...Object.values(sections))
}

function localizedValidator(
  entry: ContentTypeManifestEntry
): string {
  return entry.blockBody
    ? `armLocalizedContentValidator(${entry.exportName})`
    : `armLocalizedContentValidatorNoBlocks(${entry.exportName})`
}

function armName(entry: ContentTypeManifestEntry): string {
  return `${entry.module}ArmFields`
}

function stagingArmName(entry: ContentTypeManifestEntry): string {
  return `${entry.module}StagingArmFields`
}

function renderLiveArm(entry: ContentTypeManifestEntry): string {
  return [
    `export const ${armName(entry)} = {`,
    "  ...systemPageFields,",
    `  ...${entry.exportName}.sharedValidator.fields,`,
    `  pageType: v.literal(${JSON.stringify(entry.type)}),`,
    "  content: v.optional(",
    `    v.record(v.string(), ${localizedValidator(entry)})`,
    "  ),",
    "} as const",
  ].join("\n")
}

function renderStagingArm(entry: ContentTypeManifestEntry): string {
  return [
    `export const ${stagingArmName(entry)} = {`,
    "  ...stagingBookkeepingFields,",
    "  ...stagingSystemFields,",
    `  ...optionalizeSharedFieldsForStaging(${entry.exportName}.sharedValidator.fields),`,
    `  pageType: v.literal(${JSON.stringify(entry.type)}),`,
    "  content: v.optional(",
    `    v.record(v.string(), ${localizedValidator(entry)})`,
    "  ),",
    "} as const",
  ].join("\n")
}

function renderSimpleUnion(
  name: string,
  entries: ContentTypeManifestEntry[],
  arm: (entry: ContentTypeManifestEntry) => string
): string {
  return [
    `export const ${name} = v.union(`,
    entries.map((entry) => `  v.object(${arm(entry)})`).join(",\n"),
    ")",
  ].join("\n")
}

function renderDocumentUnion(
  name: string,
  table: "pages" | "pageStaging",
  entries: ContentTypeManifestEntry[],
  arm: (entry: ContentTypeManifestEntry) => string
): string {
  return [
    `export const ${name} = v.union(`,
    entries
      .map(
        (entry) =>
          [
            "  v.object({",
            `    _id: v.id(${JSON.stringify(table)}),`,
            "    _creationTime: v.number(),",
            `    ...${arm(entry)},`,
            "  })",
          ].join("\n")
      )
      .join(",\n"),
    ")",
  ].join("\n")
}

export function renderSchemaArmsFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
) {
  const sections = {
    imports: entries
      .map(
        (entry) =>
          `import { ${entry.exportName} } from "${contentTypeDescriptorModule(entry.type, entry.module, source)}"`
      )
      .join("\n"),
    liveArms: entries.map(renderLiveArm).join("\n\n"),
    pagesTableValidator: renderSimpleUnion(
      "pagesTableValidator",
      entries,
      armName
    ),
    stagingArms: entries.map(renderStagingArm).join("\n\n"),
    pageStagingTableValidator: renderSimpleUnion(
      "pageStagingTableValidator",
      entries,
      stagingArmName
    ),
    pageStagingDocValidator: renderDocumentUnion(
      "pageStagingDocValidator",
      "pageStaging",
      entries,
      stagingArmName
    ),
    pageDocValidator: renderDocumentUnion(
      "pageDocValidator",
      "pages",
      entries,
      armName
    ),
    pageWithStagedOverlayValidator: [
      "export const pageWithStagedOverlayValidator = v.union(",
      entries
        .map(
          (entry) =>
            [
              "  v.object({",
              '    _id: v.id("pages"),',
              "    _creationTime: v.number(),",
              `    ...${armName(entry)},`,
              "    ...stagedOverlayExtras,",
              "  })",
            ].join("\n")
        )
        .join(",\n"),
      ")",
    ].join("\n"),
  }
  return generatedFile(source,
    'import { v } from "convex/values"',
    'import { systemPageFields, stagingBookkeepingFields, stagingSystemFields } from "../pages/storageFields"',
    'import { armLocalizedContentValidator, armLocalizedContentValidatorNoBlocks, optionalizeSharedFieldsForStaging, stagedOverlayExtras } from "./schemaShapes"',
    ...Object.values(sections)
  )
}

function draftInputName(entry: ContentTypeManifestEntry): string {
  return `${entry.module}DraftInput`
}

function renderDraftInput(entry: ContentTypeManifestEntry): string {
  return [
    `const ${draftInputName(entry)} = v.object({`,
    `  pageType: v.literal(${JSON.stringify(entry.type)}),`,
    `  localized: ${entry.exportName}.localizedValidator,`,
    ...(entry.blockBody ? ["  blocks: v.array(storedBlockValidator),"] : []),
    "  ...perLanguageInput,",
    "})",
  ].join("\n")
}

export function renderInputShapesFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
) {
  const union = literalUnion(entries.map((entry) => entry.type))
  const sections = {
    imports: entries
      .map(
        (entry) =>
          `import { ${entry.exportName} } from "${contentTypeDescriptorModule(entry.type, entry.module, source)}"`
      )
      .join("\n"),
    arms: entries.map(renderDraftInput).join("\n\n"),
    validator: [
      "export const contentDraftInputValidator = v.union(",
      entries
        .map((entry) => `  ${draftInputName(entry)}`)
        .join(",\n"),
      ")",
    ].join("\n"),
    guard: [
      `type _EnumeratedDraftArms = ${union}`,
      "",
      "type _DraftArmsMatchRegistry = _EnumeratedDraftArms extends ContentType",
      "  ? ContentType extends _EnumeratedDraftArms",
      "    ? true",
      "    : never",
      "  : never",
      "",
      "const _draftArmsGuard: _DraftArmsMatchRegistry = true",
      "void _draftArmsGuard",
    ].join("\n"),
  }
  return generatedFile(source,
    'import { v } from "convex/values"',
    'import { storedBlockValidator } from "../blocks"',
    'import type { ContentType } from "./index"',
    'import { perLanguageDraftValidatorFields as perLanguageInput } from "./perLanguageFields"',
    ...Object.values(sections)
  )
}

export function renderSelectionFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
): string {
  const values = entries
    .filter((entry) => entry.selected)
    .map((entry) => `  ${JSON.stringify(entry.type)},`)
    .join("\n")
  return generatedFile(source, `export const STARTER_CONTENT_TYPES = [\n${values}\n] as const`)
}

function rendererDetails(entry: ContentTypeManifestEntry, source?: ListSource): {
  kind: "blockBody" | "pureForm"
  module: string
  component: string
} | null {
  if (!entry.selected || entry.renderer === "none") return null
  if (entry.renderer === "default-block-body") {
    return {
      kind: "blockBody",
      module: "@/components/blocks/_shared/default-block-body",
      component: "DefaultBlockBodyRenderer",
    }
  }
  if (!entry.rendererModule || !entry.rendererExport) {
    throw new Error(
      `Content type "${entry.type}" needs rendererModule and rendererExport.`
    )
  }
  return {
    kind:
      entry.renderer === "custom-pure-form"
        ? "pureForm"
        : "blockBody",
    module: source?.contentTypes === SITE_CONTENT_TYPE_MANIFEST ? `../../site/content-types/${entry.type}/renderer` : entry.rendererModule,
    component: entry.rendererExport,
  }
}

export function renderRenderersFile(
  entries: ContentTypeManifestEntry[],
  source?: ListSource
) {
  const details = entries.flatMap((entry) => {
    const renderer = rendererDetails(entry, source)
    return renderer ? [{ entry, renderer }] : []
  })
  const imports = [
    ...new Map(
      details.map(({ renderer }) => [
        `${renderer.module}:${renderer.component}`,
        `import { ${renderer.component} } from ${JSON.stringify(
          renderer.module
        )}`,
      ])
    ).values(),
  ].join("\n")
  const registry = [
    "export const contentTypeRenderers: Partial<",
    "  Record<ContentType, ContentTypeRenderer>",
    "> = {",
    ...details.map(
      ({ entry, renderer }) =>
        `  ${objectKey(entry.type)}: { kind: ${JSON.stringify(
          renderer.kind
        )}, Component: ${renderer.component} },`
    ),
    "}",
  ].join("\n")
  return generatedFile(source,
    'import type { ContentType } from "@/convex/lib/contentTypes"',
    'import type { ContentTypeRenderer } from "./types"',
    imports, registry
  )
}

const FILE_RENDERERS: Record<
  RegistrationFile,
  (entries: ContentTypeManifestEntry[], source?: ListSource) => string
> = {
  index: renderRegistryFile,
  pageTypes: renderPageTypesFile,
  schema: renderSchemaArmsFile,
  inputShapes: renderInputShapesFile,
  selection: renderSelectionFile,
  renderers: renderRenderersFile,
}

export function renderContentTypeRegistrationFile(
  file: RegistrationFile,
  entries: ContentTypeManifestEntry[],
  source?: ListSource
): string {
  return FILE_RENDERERS[file](entries, source)
}

function isManifestEntry(
  value: unknown
): value is ContentTypeManifestEntry {
  if (!value || typeof value !== "object") return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.type === "string" &&
    typeof entry.module === "string" &&
    typeof entry.exportName === "string" &&
    typeof entry.labels === "object" &&
    typeof entry.selected === "boolean" &&
    typeof entry.blockBody === "boolean" &&
    (entry.pathPrefix === undefined ||
      typeof entry.pathPrefix === "string") &&
    (entry.renderer === "default-block-body" ||
      entry.renderer === "custom-block-body" ||
      entry.renderer === "custom-pure-form" ||
      entry.renderer === "none") &&
    Array.isArray(entry.sharedFieldKeys) &&
    Array.isArray(entry.localizedFieldKeys)
  )
}

export async function readContentTypeManifest(
  root = process.cwd()
): Promise<ContentTypeManifestEntry[]> {
  const path = readListSource(root).contentTypes
  const source = await readFile(
    join(root, path),
    "utf8"
  )
  const parsed: unknown = JSON.parse(source)
  const value = path === SITE_CONTENT_TYPE_MANIFEST ? listEntries(parsed, "contentTypes") : parsed
  if (!Array.isArray(value) || !value.every(isManifestEntry)) {
    throw new Error(
      `${path} is not a valid content-type manifest.`
    )
  }
  if (path === SITE_CONTENT_TYPE_MANIFEST && !value.some((entry) => entry.type === "page")) {
    throw new Error(
      "site/content-types.manifest.json has no Page content type (`page`). Every site needs it. Put back its entry in that file and the folder site/content-types/page, for example from a Git commit that still has them."
    )
  }
  return value
}

export function serializeContentTypeManifest(
  entries: ContentTypeManifestEntry[],
  root = process.cwd()
): string {
  const value = readListSource(root).contentTypes === SITE_CONTENT_TYPE_MANIFEST
    ? { $format: 1, contentTypes: entries }
    : entries
  return `${JSON.stringify(value, null, 2)}\n`
}

export async function planContentTypeRegistration(
  entries: ContentTypeManifestEntry[],
  root = process.cwd()
): Promise<Array<{ path: string; content: string }>> {
  const source = readListSource(root)
  return ALL_FILES.map((file) => ({
    path: CONTENT_TYPE_REGISTRATION_FILES[file],
    content: renderContentTypeRegistrationFile(file, entries, source),
  }))
}

export async function syncContentTypeRegistration(
  entries: ContentTypeManifestEntry[],
  options: { root?: string; dryRun?: boolean } = {}
): Promise<{ files: string[] }> {
  const root = options.root ?? process.cwd()
  const planned = await planContentTypeRegistration(entries, root)
  const changed: string[] = []
  for (const file of planned) {
    const current = await readFile(join(root, file.path), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null
      throw error
    })
    if (current === file.content) continue
    changed.push(file.path)
    if (!options.dryRun) {
      await mkdir(dirname(join(root, file.path)), { recursive: true })
      await writeFile(join(root, file.path), file.content)
    }
  }
  return { files: changed }
}
