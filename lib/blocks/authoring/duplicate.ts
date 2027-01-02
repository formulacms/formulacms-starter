import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { posix } from "node:path"
import ts from "typescript"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { newFormId } from "@/convex/lib/blocks/formInputs"
import { withFormTexts } from "@/convex/lib/blocks/formTexts"
import { scanCss, walkCss } from "@/lib/design-system/css-scan"
import { resolveBlockPresentation, type BlockPresentationCatalog } from "@/convex/lib/blocks/presentationResolution"
import { SITE_PRESENTATION_DEFAULTS } from "@/components/blocks/presentations/site-defaults"
import { LIBRARY_BLOCK_MANIFEST, readListFile, readListSource } from "../../site/list-source"
import { assertSiteBlockWritable, blockPaths, blockScriptPaths, pastedCssPath } from "../../site/paths"
import { isAllowedSiteImport } from "../../site/import-allowlist"
import type { Wiring } from "../../site/with-script"
import { resolveToRootModule } from "../../site/rewrite-imports"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { PLAIN_PROSE } from "./code/adapt-paste"
import { addressesIn } from "./code/css-tools"
import { cssForCopy } from "./code/keep-css"
import { isNoted } from "./code/part-mark"
import { blockDefinitionToSpec, loadCurrentBlockDefinition } from "./despec"
import { admitBlockSpec } from "./factory-policy"
import { CODE_NAME_LIMIT, rendererComponentName, toCamel, toPascal } from "./naming"
import { rootFile } from "./paths"
import { persistCreation, type BlockPersistenceStage, type CssFile } from "./persist"
import { findBlockCreationReferenceConflicts } from "./create"
import { readManifest, registrationIdentifiers } from "./registration"
import type { FieldSpec } from "./scaffold"
import { withBlockWrite } from "./write-lock"
import { isBlockNameError } from "./name-reservation"

export type DuplicateError = "nameRefusal" | "empty" | "invalid" | "taken" | "source" | "presentation" | "stale" | "failed" | "field" | "unconfirmed"
export type DuplicateResult = { reason: DuplicateError; field?: string } | { type: string }
type Checks = {
  catalog: () => Promise<BlockPresentationCatalog>
  unused: (type: string) => Promise<boolean>
  root?: string
  afterStage?: (stage: BlockPersistenceStage) => void | Promise<void>
}

class Refusal extends Error {
  constructor(readonly code: DuplicateError) { super(code) }
}
function refuse(code: DuplicateError): never { throw new Refusal(code) }

/** The Contact Form of before release 0.7: its code sends each message under the identifier "contact", so the messages of a copy would mix with its own. */
const ofModule = (def?: { requiresModule?: string; inputs?: object }) => !!def?.requiresModule && !def.inputs

async function snapshot(type: string, root: string) {
  if (typeof type !== "string" || ofModule(readBlockDefinition(type))) refuse("source")
  const paths = blockPaths(type, root)
  const source = readListSource(root)
  rootFile(root, source.blocks)
  rootFile(root, LIBRARY_BLOCK_MANIFEST)
  const entries = await readManifest(root)
  const matches = entries.filter(item => item.type === type)
  if (matches.length !== 1) refuse("source")
  const entry = matches[0]
  if (!entry || entry.selected === false) refuse("source")
  const textOf = (path: string) => { const file = rootFile(root, path); return existsSync(file) ? readFile(file, "utf8") : null }
  const [descriptor, renderer, css, pastedCss] = await Promise.all([
    readFile(rootFile(root, paths.descriptor), "utf8"),
    readFile(rootFile(root, paths.renderer), "utf8"),
    textOf(paths.style),
    textOf(pastedCssPath(type, root)),
  ])
  const [scriptSource, wiring] = await Promise.all(Object.values(blockScriptPaths(type, root)).map(textOf))
  const script = scriptSource && wiring ? { source: scriptSource, wiring: JSON.parse(wiring) as Wiring } : undefined
  const revision = createHash("sha256")
    .update(JSON.stringify([paths, { ...entry, archived: undefined }, descriptor, renderer, css, ...(script ? [scriptSource, wiring] : []), ...(pastedCss ? [pastedCss] : [])])).digest("hex")
  return { entry, entries, paths, descriptor, renderer, css, pastedCss, script, revision }
}

export async function duplicateRevision(type: string, root = process.cwd()) {
  try { return (await snapshot(type, root)).revision } catch { return null }
}

/** The files that the CSS of a block loads from its own folder, as they go beside the CSS of the copy. */
async function filesOfCss(css: string, from: string, to: string, root: string): Promise<CssFile[]> {
  // Blocks that share a folder share these files too.
  if (from === to) return []
  const names = new Set<string>()
  for (const { address: written, after } of addressesIn(css)) {
    const address = written.split(/[?#]/)[0]!
    // The build leaves these as they are: a part of the page (`#…`, empty here), an address of the site (`/…`) and one with a scheme.
    if (!/^[^/]/.test(address) || /^[a-z][a-z\d+.-]*:/i.test(address)) continue
    const name = posix.normalize(address)
    // A file outside the folder stays where it is, and the copy loads the same one.
    if (/^\.\.?(?:\/|$)/.test(name)) continue
    if (!after.startsWith("@")) names.add(name)
    // Such a file has rules for the first block, and can load files itself. A name without `./` is a package.
    else if (address.startsWith("./")) refuse("source")
  }
  return Promise.all([...names].map(async name => {
    try { return { path: posix.join(to, name), contents: await readFile(rootFile(root, posix.join(from, name))) } } catch { return refuse("source") }
  }))
}

const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g, "-")

type Edit = { start: number; end: number; value: string }
function edit(source: string, edits: Edit[]) {
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start))
    source = source.slice(0, start) + value + source.slice(end)
  return source
}

function scopedCss(css: string, from: string, to: string) {
  const scan = scanCss(css)
  if (scan.issues.length) refuse("source")
  const edits: Edit[] = []
  walkCss(scan.nodes, (node, parents) => {
    if (node.kind === "comment") return
    if (node.kind === "declaration" && parents.length === 1) return
    if (node.kind !== "rule" || parents.length) refuse("source")
    const scope = `[data-block="${from}"]`
    if (![scope, `.dark ${scope}`, `${scope}:not(:where(.dark *))`, `${scope} .prose`, `${scope} ${PLAIN_PROSE}`].includes(node.selector)) refuse("source")
    edits.push({ start: node.selectorStart, end: node.selectorEnd,
      value: node.selector.replace(scope, `[data-block="${to}"]`) })
  })
  return edit(css, edits)
}

function property(object: ts.Expression, key: string) {
  if (!ts.isObjectLiteralExpression(object)) refuse("source")
  const found = object.properties.find(p => p.name &&
    (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === key)
  if (!found || !ts.isPropertyAssignment(found)) refuse("source")
  return found.initializer
}

/** What a block outside site/ may import. A site has its own list, import-allowlist.json. */
const shared = new Set([
  "convex/values", "./primitives", "./fields", "./formInputs", "@/convex/lib/blocks/formInputs", "./identity", "@/convex/lib/blocks/identity", "../richtext/build",
  "@/convex/lib/blocks/primitives", "@/convex/lib/blocks/fields",
  "@/convex/lib/richtext/build", "@/lib/blocks/page-outline", "@/lib/blocks/links",
  "@/components/block-kit", "./render-helpers", "@/components/blocks/render-helpers",
  "@/convex/lib/blocks", "react", "lucide-react", "@/lib/utils", "@/lib/site/parts.generated",
])

/** Finds the names that the block itself has: from its definition or from the top of its own file. The same name can
 * also come from another module or stand for a property, and then it must stay. */
function ownNames(file: ts.SourceFile, isDefinition: (specifier: string) => boolean) {
  const program = ts.createProgram([file.fileName], { noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve },
    { ...ts.createCompilerHost({}), getSourceFile: (name) => name === file.fileName ? file : undefined })
  const checker = program.getTypeChecker()
  const isOwn = (node: ts.Declaration) => {
    const statement = ts.findAncestor(node, ts.isImportDeclaration)
    if (statement) return ts.isStringLiteral(statement.moduleSpecifier) && isDefinition(statement.moduleSpecifier.text)
    return (ts.isVariableDeclaration(node) ? node.parent.parent : node).parent === file
  }
  return (node: ts.Identifier) => {
    const { parent } = node
    if (ts.isImportSpecifier(parent) && parent.propertyName === node) return isOwn(parent)
    const symbol = ts.isShorthandPropertyAssignment(parent)
      ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node)
    const own = (symbol?.declarations ?? []).map(isOwn)
    // One name for two things: the file does not compile.
    if (own.includes(true) && own.includes(false)) refuse("source")
    return own.includes(true)
  }
}

// Preserve formatting, user strings, field names and every renderer expression.
// Only descriptor discriminators, display labels and module bindings move.
function prepareRebind(source: string, from: string, to: string, label: string, renderer: boolean, path: string, onlyName: (text: string) => boolean, formId = newFormId()) {
  const file = ts.createSourceFile(renderer ? "renderer.tsx" : "descriptor.ts",
    source, ts.ScriptTarget.Latest, true)
  if (Reflect.get(file, "parseDiagnostics")?.length) refuse("source")
  // The copy gets no other file of the folder, so an import from it would break or tie the copy to the first block.
  const site = path.startsWith("site/")
  // The pasted script goes with it, under the same names.
  const isScript = (specifier: string) => renderer && ["./script", "./wiring.json", `./${from}-script`, `./${from}-wiring.json`].includes(specifier)
  const mayImport = (specifier: string) => isScript(specifier) || specifier === "@/lib/site/with-script" ? true : site
    ? isAllowedSiteImport(path, specifier) &&
      !`${resolveToRootModule(path, specifier)}/`.startsWith(`@/${posix.dirname(path)}/`)
    : shared.has(specifier)
  const edits: Edit[] = []
  const replace = (node: ts.Node, value: string) =>
    edits.push({ start: node.getStart(file), end: node.end, value })
  const names = new Map([
    [toCamel(from) + "Def", toCamel(to) + "Def"],
    [toPascal(from) + "Block", toPascal(to) + "Block"],
    ...(renderer ? [[rendererComponentName(from), rendererComponentName(to)] as const]
      : [[toCamel(from) + "Block", toCamel(to) + "Block"] as const]),
  ])
  const destinationNames = new Set(names.values())
  const definitions = ["@/convex/lib/blocks/" + toCamel(from), `@/site/blocks/${from}/descriptor`, "./descriptor"]
  const isOwnName = ownNames(file, (specifier) => renderer && ["@/convex/lib/blocks", ...definitions].includes(specifier))
  let found = false
  let primary: ts.Expression | undefined
  const headingEdits: Edit[] = []
  function discriminator(node: ts.Expression | undefined) {
    if (!node || !ts.isStringLiteral(node) || node.text !== from) refuse("source")
    replace(node, JSON.stringify(to))
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      const path = node.moduleSpecifier
      if (!ts.isStringLiteral(path)) refuse("source")
      if (renderer && definitions.includes(path.text))
        replace(path, '"@/convex/lib/blocks"')
      // In this repository the parts of a pasted section are the first version of those of a site.
      else if (!mayImport(path.text) && !(renderer && path.text.startsWith("@/lib/site/templates/") && isNoted(source, node.end))) refuse("source")
      else if (path.text.startsWith(`./${from}-`)) replace(path, JSON.stringify(path.text.replace(`./${from}-`, `./${to}-`)))
    }
    if (ts.isExportDeclaration(node) || ts.isImportEqualsDeclaration(node) ||
      ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.getText(file) === "require")) refuse("source")
    // Refuse capture by another binding (including kit imports) in this module.
    if (ts.isIdentifier(node) && destinationNames.has(node.text) && !names.has(node.text)
        && !(ts.isPropertyAssignment(node.parent) || ts.isPropertyAccessExpression(node.parent)))
      refuse("invalid")
    if (ts.isIdentifier(node) && names.has(node.text) && isOwnName(node))
      replace(node, `${ts.isShorthandPropertyAssignment(node.parent) ? `${node.text}: ` : ""}${names.get(node.text)}`)
    // The legacy slot is required in the new descriptor. Preserve its entire
    // header subtree while dropping only that slot's optional rendering guard.
    if (renderer && ts.isBinaryExpression(node)
        && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        && node.left.getText(file) === "hasHeading" && ts.isParenthesizedExpression(node.right)
        && ts.isJsxElement(node.right.expression)
        && node.right.expression.openingElement.tagName.getText(file) === "header"
        && node.right.getText(file).includes('fieldPath="primary.heading"'))
      headingEdits.push({ start: node.getStart(file), end: node.right.getStart(file), value: "" })
    if (renderer && ts.isFunctionDeclaration(node) && node.name?.text === rendererComponentName(from))
      found = !!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
    if (!renderer && ts.isVariableDeclaration(node) && node.initializer) {
      const object = node.initializer
      if (node.name.getText(file) === toCamel(from) + "Def") {
        found = true
        const type = property(object, "type")
        discriminator(ts.isAsExpression(type) ? type.expression : type)
        const validator = property(object, "validator")
        if (!ts.isCallExpression(validator) || validator.expression.getText(file) !== "v.object")
          refuse("source")
        const literal = property(validator.arguments[0]!, "type")
        if (!ts.isCallExpression(literal) || literal.expression.getText(file) !== "v.literal")
          refuse("source")
        discriminator(literal.arguments[0])
        // The answers of the visitors stand under it, so two blocks never share one.
        if (ts.isObjectLiteralExpression(object) && object.properties.some(p => p.name?.getText(file) === "formId")) replace(property(object, "formId"), JSON.stringify(formId))
        if (ts.isObjectLiteralExpression(object) && object.properties.some(p =>
          p.name?.getText(file).replace(/["']/g, "") === "labels")) {
          const labels = property(object, "labels")
          if (!ts.isObjectLiteralExpression(labels)) refuse("source")
          for (const locale of labels.properties) {
            if (!ts.isPropertyAssignment(locale)) refuse("source")
            replace(property(locale.initializer, "label"), JSON.stringify(label))
            const description = property(locale.initializer, "description")
            if (ts.isStringLiteralLike(description) && onlyName(description.text)) replace(description, JSON.stringify(label))
          }
        }
      }
      if (node.name.getText(file) === "primary" && ts.isCallExpression(object))
        primary = object.arguments[0]
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (!found) refuse("source")
  // Check imports before loading the descriptor. Only its field contracts
  // determine whether the new type needs the legacy heading made required.
  return (requireHeading: boolean) => {
    if (!requireHeading) return edit(source, edits)
    if (!renderer) {
      if (!primary) refuse("source")
      const heading = property(primary, "heading")
      if (!ts.isCallExpression(heading) || !ts.isPropertyAccessExpression(heading.expression)
          || heading.expression.name.text !== "optional") refuse("source")
      replace(heading, heading.expression.expression.getText(file))
    }
    return edit(source, [...edits, ...headingEdits])
  }
}

// Inspect only the registration targets. Both local imports and public
// re-exports can collide, including type-only names erased at runtime.
function checkRegistrationNames(root: string, type: string) {
  const targets = registrationIdentifiers(type).map(([path, names]) => ({
    path: rootFile(root, path), names,
  })).filter(({ path }) => existsSync(path))
  const program = ts.createProgram(targets.map(t => t.path), {
    noResolve: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve,
  })
  const checker = program.getTypeChecker()
  for (const { path, names } of targets) {
    const file = program.getSourceFile(path)
    if (!file) refuse("failed")
    const moduleSymbol = checker.getSymbolAtLocation(file)
    const symbols = checker.getSymbolsInScope(file, ts.SymbolFlags.ModuleMember)
    if (moduleSymbol) symbols.push(...checker.getExportsOfModule(moduleSymbol))
    const occupied = new Set(symbols.map(symbol => symbol.name))
    if (names.some(name => occupied.has(name))) refuse("taken")
  }
}

/** Only the page editor fills a page field, and only the code of the site owner draws it. So the copy starts without
 * a page, and the checks of a new block count the field as one without text. The descriptor itself stays as it was. */
function emptyPageFields(field: FieldSpec, path: string, sample: unknown, chosen: string[]): string[] {
  if (field.kind === "relation") {
    const page = (sample ?? {}) as { pageId?: unknown }
    if (typeof page.pageId === "string") chosen.push(page.pageId)
    delete page.pageId
    delete field.optional
    return [path]
  }
  if (field.kind === "list")
    return [...new Set((Array.isArray(sample) ? sample : []).flatMap(row => emptyPageFields(field.item, `${path}[]`, row, chosen)))]
  if (field.kind !== "group") return []
  const values = (sample ?? {}) as Record<string, unknown>
  return Object.entries(field.fields).flatMap(([name, child]) => {
    if (child.kind === "relation") values[name] ??= {}
    return emptyPageFields(child, `${path}.${name}`, values[name], chosen)
  })
}

/** Takes the pages out of the sample values in the descriptor of the copy. A link has its type beside the page and
 * keeps it. A translated sample has only text. When the code writes a page in another way, there is no copy. */
function withoutChosenPages(source: string, chosen: string[]) {
  const file = ts.createSourceFile("descriptor.ts", source, ts.ScriptTarget.Latest, true)
  const edits: Edit[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && chosen.includes(node.text)) {
      const field = ts.findAncestor(node, ts.isPropertyAssignment)
      if (!field || field.name.getText(file).replace(/["']/g, "") !== "pageId") refuse("source")
      if (field.parent.properties.length === 1) edits.push({ start: field.parent.getStart(file), end: field.parent.end, value: "{}" })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (edits.length !== chosen.length) refuse("source")
  return edit(source, edits)
}

export async function duplicateBlock(from: string, expected: string, name: string,
  checks: Checks): Promise<DuplicateResult> {
  const root = checks.root ?? process.cwd()
  let validating = false
  try {
    if (typeof name !== "string") refuse("invalid")
    const label = name.trim()
    if (!label) refuse("empty")
    const type = label.toLowerCase().replace(/\s+/g, "-")
    if (toCamel(type).length > CODE_NAME_LIMIT || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type)
      || toCamel(type).includes("-")
      || ["constructor", "prototype", "index", "new", "create", "verify"].includes(type)) refuse("invalid")
    return await withBlockWrite(root, { block: type, source: "duplicate" }, async () => {
      const current = await snapshot(from, root)
      if (current.revision !== expected) refuse("stale")
      const cssFiles = await filesOfCss(`${current.pastedCss ?? ""}\n${current.css ?? ""}`, posix.dirname(current.paths.style), posix.dirname(blockPaths(type, root).style), root)
      async function available(latest: typeof current) {
        if (latest.revision !== expected) refuse("stale")
        const library = readListFile(root, LIBRARY_BLOCK_MANIFEST, "blocks") as typeof latest.entries
        for (const entry of [...latest.entries, ...library]) {
          const labels = readBlockDefinition(entry.type)?.labels
          if (entry.type === type || normalized(entry.label) === type ||
              (labels && labels.en.label === entry.label && normalized(labels.fr.label) === type))
            refuse("taken")
        }
        assertSiteBlockWritable(type, root, true)
        const targets = blockPaths(type, root)
        if ([...Object.values(targets), ...Object.values(blockScriptPaths(type, root)), pastedCssPath(type, root), ...cssFiles.map(({ path }) => path)].some(path => existsSync(rootFile(root, path)))) refuse("taken")
        if ((await findBlockCreationReferenceConflicts(type, root)).length) refuse("taken")
        checkRegistrationNames(root, type)
      }
      await available(current)
      const check = async () => {
        validating = false
        if (!(await checks.unused(type))) refuse("taken")
        const catalog = await checks.catalog()
        if (!catalog.installedTypes.includes(from)) refuse("unconfirmed")
        const variants = catalog.entries.filter(e => e.type === from)
        const resolution = resolveBlockPresentation(catalog, {
          type: from, presentationId: "default", intent: "new-assignment",
          expectedCatalogRevision: catalog.revision,
        })
        if (variants.length !== 1 || variants[0]?.rendererSource !== current.paths.renderer ||
            resolution.status !== "resolved" || resolution.resolvedId !== "default" ||
            Object.hasOwn(SITE_PRESENTATION_DEFAULTS, from)) refuse("presentation")
        // No backend calls between this reread and exclusive creation.
        await available(await snapshot(from, root))
      }
      // A description that a person wrote stays. One that is only the old name or type becomes the new name.
      const onlyName = (text: string) => [from, normalized(current.entry.label)].includes(normalized(text))
      const formId = newFormId()
      const bindDescriptor = prepareRebind(current.descriptor, from, type, label, false, current.paths.descriptor, onlyName, formId)
      const bindRenderer = prepareRebind(current.renderer, from, type, label, true, current.paths.renderer, onlyName)
      const styleSource = scopedCss(current.css ?? "", from, type)
      validating = true
      const def = await loadCurrentBlockDefinition(root, current.entry)
      if (ofModule(def) || !def.preview?.primary) refuse("source")
      const spec = blockDefinitionToSpec(from, def, current.entry, true)
      const original = structuredClone({ ...spec, preview: def.preview })
      const { heading, body } = spec.primary.fields
      const requireHeading = heading?.kind === "richText" && heading.optional === true
        && heading.config.contract === "title" && heading.config.heading?.role === "blockTitle"
        && body?.kind === "richText"
        && ["basic", "full"].includes(resolveFieldContract(body.config).contract)
      const rendererSource = bindRenderer(requireHeading)
      if (requireHeading) delete heading.optional
      spec.type = type
      spec.label = label
      if (spec.formId) spec.formId = formId
      if (onlyName(spec.description)) spec.description = label
      spec.preview = structuredClone(def.preview)
      // A question that a developer added to the code and not to the sample has its usual label.
      if (def.inputs) spec.preview.primary = withFormTexts(def, { ...def.preview.primary }, { ...def.preview.primary }, "en", false)
      const chosen: string[] = []
      const pageFields = [...emptyPageFields(spec.primary, "primary", spec.preview.primary, chosen),
        ...spec.items ? emptyPageFields({ kind: "list", item: spec.items.item }, "items", spec.preview.items, chosen) : []]
      const descriptorSource = withoutChosenPages(bindDescriptor(requireHeading), chosen)
      if (pageFields.length) spec.coverage = [...spec.coverage ?? [],
        ...pageFields.map(path => ({ path, status: "structural" as const, reason: "Page field" }))]
      admitBlockSpec(spec)
      await persistCreation(spec, { root, styleSource, script: current.script, cssFiles,
        ...(current.pastedCss && { pastedCss: cssForCopy(current.pastedCss, from, type) }), afterStage: async stage => {
        await checks.afterStage?.(stage)
        if (stage === "cleanup" && !(await checks.unused(type))) refuse("taken")
      } },
        { descriptorSource, rendererSource, original, check })
      return { type }
    })
  } catch (error) {
    if (isBlockNameError(error)) throw error
    if (error instanceof Refusal) return { reason: error.code }
    if (!validating) return { reason: "failed" }
    const field = error instanceof Error && error.message.match(/\b(primary(?:\.\w+|\[\])+|items)\b/)?.[1]
    return field ? { reason: "field", field } : { reason: "source" }
  }
}
