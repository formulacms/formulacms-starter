// @vitest-environment node
// Prior art: pageAddressWriterInventory.node.test.ts (AST discovery and call graph).
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, test } from "vitest"
import ts from "typescript"
import { buildInitialLocalizedContent } from "./lib/contentTypes/writeShapes"
import { contentTypeDefs } from "./lib/contentTypes"
import { pageHeadingFields } from "./lib/contentTypes/perLanguageFields"
import { writePageHeading, readPageHeading } from "./lib/contentTypes/pageHeading"
import { buildPMDocForContract } from "./lib/richtext/build"
import { writeLocalizedFields } from "./lib/richtext/write"

const publication = "convex/cms/publication.ts"
const guards = new Set(["convex/lib/contentTypes/pageHeading.ts:writePageHeading"])
const barriers = new Set(["convex/lib/publishing/snapshots.ts:assertLegacyPublicationWriterBlocked"])
// These copy trusted content without authoring Heading/title (no conversion).
const copyOnly = new Set([
  `${publication}:transitionLifecycle`, // verified frozen snapshot -> restored draft
  "convex/lib/publishing/perLanguageBackfill.ts:ensurePageBackfilled", // SEO/card fields only
  "convex/cms/removedFields.ts:clean", // takes removed block fields out; the page title and every other value stay
])
const guarded = new Set([
  "convex/cms/pages.ts:create",
  ...["createPageIdentity", "initializeSuccessorPage", "initializeSuccessorPageLocale", "duplicatePage",
    "restoreSnapshotAsDraft", "saveLocaleDraft", "saveEditorDraft", "publishLocaleInTransaction",
    "createTransitionTargetDraft", "publishPreparedTargetLocale"].map(name => `${publication}:${name}`),
])
const contentTables = new Set(["pages", "pageStaging", "pageLocaleDrafts"])
const contentFields = new Set(["content"])
type Facts = {
  id: string
  source: ts.SourceFile
  root: ts.Node
  writes: boolean
  rawTitle: boolean
  calls: Set<string>
  resolveCall: (expression: ts.Expression) => string | undefined
}
function filename(file: string) {
  return path
    .relative(process.cwd(), path.resolve(file))
    .split(path.sep)
    .join("/")
}
// Same recursive production-file discovery as occurrenceUsage-writers.node.test.
function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : productionFiles(file)
    return entry.name.endsWith(".ts") &&
      !entry.name.includes(".test.") &&
      !entry.name.includes(".testFixtures.")
      ? [file]
      : []
  })
}
function inventory(source: ts.SourceFile, checker?: ts.TypeChecker): Facts[] {
  const file = filename(source.fileName)
  const imports = new Map<string, string>()
  const namespaces = new Map<string, string>()
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue
    const specifier = statement.moduleSpecifier.text
    if (!specifier.startsWith(".")) continue
    const target = filename(
      path.resolve(path.dirname(source.fileName), `${specifier}.ts`)
    )
    const bindings = statement.importClause?.namedBindings
    if (bindings && ts.isNamedImports(bindings))
      for (const binding of bindings.elements)
        imports.set(
          binding.name.text,
          `${target}:${binding.propertyName?.text ?? binding.name.text}`
        )
    else if (bindings && ts.isNamespaceImport(bindings))
      namespaces.set(bindings.name.text, target)
  }
  const roots = source.statements.flatMap((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name
      ? [{ name: statement.name.text, node: statement as ts.Node }]
      : ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((declaration) =>
            ts.isIdentifier(declaration.name) && declaration.initializer
              ? [
                  {
                    name: declaration.name.text,
                    node: declaration.initializer as ts.Node,
                  },
                ]
              : []
          )
        : []
  )
  const locals = new Set(roots.map((root) => root.name))
  function resolveCall(expression: ts.Expression): string | undefined {
    if (ts.isIdentifier(expression))
      return locals.has(expression.text)
        ? `${file}:${expression.text}`
        : (imports.get(expression.text) ?? `${file}:${expression.text}`)
    if (
      ts.isPropertyAccessExpression(expression) &&
      ts.isIdentifier(expression.expression)
    ) {
      const namespace = namespaces.get(expression.expression.text)
      if (namespace) return `${namespace}:${expression.name.text}`
    }
  }
  return roots.map((root) => {
    const bindings = new Map<string, ts.Expression>()
    function bind(node: ts.Node) {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer
      )
        bindings.set(node.name.text, node.initializer)
      ts.forEachChild(node, bind)
    }
    bind(root.node)
    function ownsContent(
      node: ts.Expression,
      seen = new Set<string>()
    ): boolean {
      if (
        ts.isAsExpression(node) ||
        ts.isParenthesizedExpression(node) ||
        ts.isSatisfiesExpression(node)
      )
        return ownsContent(node.expression, seen)
      if (ts.isIdentifier(node)) {
        if (seen.has(node.text)) return false
        seen.add(node.text)
        const binding = bindings.get(node.text)
        return binding ? ownsContent(binding, seen) : false
      }
      if (!ts.isObjectLiteralExpression(node)) return ts.isCallExpression(node) ? false : true
      return node.properties.some((property) =>
        ts.isSpreadAssignment(property)
          ? ownsContent(property.expression, new Set(seen))
          : property.name &&
            contentFields.has(
              property.name
                .getText(source)
                .replaceAll('"', "")
                .replaceAll("'", "")
            )
      )
    }
    function mayWriteContentTable(
      node: ts.CallExpression,
      method: string
    ): boolean {
      const first = node.arguments[0]
      if (!first) return true
      // insert(table, value), patch/replace(table, id, value).
      if (method === "insert" || node.arguments.length === 3)
        return !ts.isStringLiteral(first) || contentTables.has(first.text)
      // ID-only patch/replace: reuse the occurrence writer's typed-ID provenance.
      const type = checker?.getTypeAtLocation(first)
      const text =
        type &&
        checker!.typeToString(type, first, ts.TypeFormatFlags.NoTruncation)
      const tables =
        text && (text.includes("Id<") || text.includes("__tableName"))
          ? [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1])
          : []
      return (
        tables.length === 0 || tables.some((table) => contentTables.has(table))
      )
    }
    function hasLiteralTitle(node: ts.Node, inContent = false, seen = new Set<string>()): boolean {
      if (ts.isIdentifier(node)) {
        if (seen.has(node.text)) return false
        const binding = bindings.get(node.text)
        if (!binding) return false
        return hasLiteralTitle(binding, inContent, new Set([...seen, node.text]))
      }
      if (ts.isCallExpression(node)) return false // converted content crosses a call boundary
      if (ts.isPropertyAssignment(node) && node.name) {
        const name = node.name.getText(source).replaceAll('"', '').replaceAll("'", '')
        if (inContent && (name === "title" || name === "heading")) return true
        return hasLiteralTitle(node.initializer, inContent || name === "content", seen)
      }
      return ts.forEachChild(node, child => hasLiteralTitle(child, inContent, new Set(seen)) || undefined) === true
    }
    const item: Facts = {
      id: `${file}:${root.name}`,
      source,
      root: root.node,
      writes: false,
      rawTitle: false,
      calls: new Set(),
      resolveCall,
    }
    function isDatabaseWriter(receiver: ts.Expression, seen = new Set<string>()): boolean {
      if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "db") return true
      if (ts.isCallExpression(receiver)) return resolveCall(receiver.expression)?.endsWith(":occurrenceUsageWrites") === true
      if (ts.isIdentifier(receiver) && !seen.has(receiver.text)) {
        const binding = bindings.get(receiver.text)
        return binding ? isDatabaseWriter(binding, new Set([...seen, receiver.text])) : false
      }
      return false
    }
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const call = resolveCall(node.expression)
        if (call) item.calls.add(call)
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          ["insert", "patch", "replace"].includes(node.expression.name.text) &&
          isDatabaseWriter(node.expression.expression) &&
          mayWriteContentTable(node, node.expression.name.text)
        ) {
          const value = node.arguments.at(-1)
          if (value && ownsContent(value)) {
            item.writes = true
            item.rawTitle ||= hasLiteralTitle(value)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(root.node)
    return item
  })
}
function reaches(
  all: ReadonlyMap<string, Facts>,
  id: string,
  terminals: ReadonlySet<string>,
  seen = new Set<string>()
): boolean {
  if (terminals.has(id)) return true
  if (seen.has(id)) return false
  seen.add(id)
  return [...(all.get(id)?.calls ?? [])].some((call) =>
    reaches(all, call, terminals, new Set(seen))
  )
}
function violations(
  all: readonly Facts[],
  declared: ReadonlySet<string> = new Set()
) {
  const byId = new Map(all.map((facts) => [facts.id, facts]))
  const failed = new Set(
    [...declared].filter((id) => !byId.has(id) || !reaches(byId, id, guards))
  )
  for (const facts of all)
    if (
      facts.writes &&
      (facts.rawTitle || (!copyOnly.has(facts.id) &&
      !reaches(byId, facts.id, guards) &&
      !reaches(byId, facts.id, barriers)))
    )
      failed.add(facts.id)
  return [...failed].sort()
}
function parse(file: string, source: string) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
}
function planted(source: string, file = "convex/headingControl.ts") {
  return inventory(parse(file, source))
}
function removeHeadingGuards(facts: Facts, all: readonly Facts[]): Facts {
  const byId = new Map(all.map((item) => [item.id, item]))
  const edits: { start: number; end: number }[] = []
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const id = facts.resolveCall(node.expression)
      if (id && reaches(byId, id, guards))
        edits.push({
          start: node.expression.getStart(facts.source),
          end: node.expression.end,
        })
    }
    ts.forEachChild(node, visit)
  }
  visit(facts.root)
  expect(edits.length).toBeGreaterThan(0)
  let text = facts.source.text
  for (const edit of edits.sort((a, b) => b.start - a.start))
    text =
      text.slice(0, edit.start) + "omittedHeadingWriter" + text.slice(edit.end)
  return inventory(parse(facts.source.fileName, text)).find(
    (item) => item.id === facts.id
  )!
}

describe("page Heading writer inventory", () => {
  let all: Facts[]
  beforeAll(() => {
    all = productionFiles("convex").flatMap(file => inventory(parse(file, readFileSync(file, "utf8"))))
  })
  test("every content writer reaches Heading synchronization or a documented copy/barrier", () => {
    expect(violations(all, guarded)).toEqual([])
  })
  test.each([...guarded])("removing synchronization rejects %s", id => {
    const original = all.find(item => item.id === id)!
    const removed = removeHeadingGuards(original, all)
    expect(violations(all.map(item => item.id === id ? removed : item), guarded)).toContain(id)
  })
  test.each([
    'ctx.db.insert("pages", {content: {en: {title: "bypass"}}})',
    'ctx.db.patch("pageLocaleDrafts", id, {content: {title: "bypass"}})',
    'ctx.db.replace("pageStaging", id, {content})',
    'const fields = {content}; ctx.db.patch("pageLocaleDrafts", id, {...fields})',
    'ctx.db.patch(id, {content})',
  ])("detects a new unprotected writer: %s", statement => {
    expect(violations(planted(`export function bypass(ctx, id, content) { ${statement} }`)))
      .toEqual(["convex/headingControl.ts:bypass"])
  })
  test("a helper call elsewhere cannot excuse raw title literals in a content write", () => {
    const facts = planted('import {writePageHeading} from "./lib/contentTypes/pageHeading"; export function bypass(ctx) { writePageHeading(descriptor, input); ctx.db.patch("pageLocaleDrafts", id, {content: {title: "unsafe"}}) }')
    expect(violations(facts)).toEqual(["convex/headingControl.ts:bypass"])
  })
  test("helper aliases are resolved and allowlist names are scoped by file", () => {
    const facts = [
      ...planted('import {writePageHeading as heading} from "./lib/contentTypes/pageHeading"; export function safe(ctx, descriptor, content) { const next = heading(descriptor, content); ctx.db.patch("pages", id, {content: next}) }'),
      ...planted('export function transitionLifecycle(ctx, content) { ctx.db.patch("pages", id, {content}) }'),
    ]
    expect(violations(facts)).toEqual(["convex/headingControl.ts:transitionLifecycle"])
  })
  test("string replacement is not a database writer", () => {
    expect(violations(planted('export function clean(value) { return value.replace(/x/g, "") }'))).toEqual([])
  })
  test("job metadata and title-only projection bags are not page content writers", () => {
    expect(violations(planted('export function metadata(ctx, content) { ctx.db.patch("aiPageJobs", id, {content}); ctx.db.patch("pageSearch", id, {title: "display"}) }'))).toEqual([])
  })
})

describe("the one Heading writer", () => {
  // A site owner's own type with a page Heading.
  const page = contentTypeDefs.page
  const descriptor = {...page, type: "article", localizedFields: {...pageHeadingFields, ...page.localizedFields}, capabilities: {...page.capabilities, pageHeading: true}}
  test.each(["Hello", "Bonjour", "<em>literal</em>", '{"type":"doc"}', "one\ntwo", ""])("upgrades plain title %s and keeps it synchronized", title => {
    const value = writePageHeading(descriptor, {title})
    expect(readPageHeading(value)).toBe(value.title)
    expect(value.title).toBe(title.replace(/\n/g, " "))
    expect(writePageHeading(descriptor, value)).toEqual(value)
  })
  test("create shaping retains a rich Heading instead of replacing it with plain title", () => {
    const heading = JSON.stringify(buildPMDocForContract("Bonjour", {contract:"title"}, {emphasis:true}))
    const initial = buildInitialLocalizedContent(descriptor, {fr:{heading, title:"stale", blocks:[]}}, "fr", "stale")
    expect(writeLocalizedFields(descriptor, initial.fr)).toMatchObject({heading, title:"Bonjour"})
  })
  test("Heading wins, preserving title marks including strike", () => {
    const doc = buildPMDocForContract("Bonjour", {contract: "title"})
    const heading = JSON.stringify({...doc, content: [{type: "heading", attrs: {level: 2}, content: [{type: "text", text: "Bonjour", marks: [{type:"bold"}, {type:"italic"}, {type:"strike"}]}]}]})
    expect(writePageHeading(descriptor, {heading, title: "stale"})).toEqual({heading, title: "Bonjour"})
    expect(writeLocalizedFields(descriptor, {heading, title: "stale"})).toEqual({heading, title: "Bonjour"})
  })
  test("copying keeps a valid Heading document byte-for-byte", () => {
    const heading = '{ "type": "doc", "content": [{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"Same","marks":[{"type":"strike"}]}]}] }'
    expect(writeLocalizedFields(descriptor, {heading, title:"Same"}, {duplicate:true})).toEqual({heading, title:"Same"})
  })
  test.each([null, 42, "not a document", JSON.stringify({type:"doc", content:[{type:"paragraph"}]})])("rejects invalid Heading %s", heading => {
    expect(() => writePageHeading(descriptor, {title:"Valid", heading})).toThrow()
  })
  test("does not synthesize Heading for the page type, or on read", () => {
    expect(writePageHeading(page, {title:"Name"})).toEqual({title:"Name"})
    expect(readPageHeading({title:"legacy"} as {heading?: string})).toBe("")
  })
})
