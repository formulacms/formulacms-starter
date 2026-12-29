import { readdirSync } from "node:fs"
import path from "node:path"
import { beforeAll, expect, test } from "vitest"
import ts from "typescript"

// Prior art: pageAddressWriterInventory.node.test.ts. This is a source guard,
// not a substitute for the build step's per-family runtime summary invariants.
// String only: the helper deliberately does not exist at base 30209bf91.
const helper = "convex/lib/publishing/localeStateSummary.ts:refreshLocaleStateSummary"
type Family = "create" | "draft save" | "AI draft write" | "publish" | "withdraw" |
  "discard" | "restore" | "lifecycle" | "language add/remove" | "transition" |
  "per-language backfill" | "bootstrap"
type Entry = { families: Family[]; mode?: "delete-only" | "summary" | "blocks-only" }
const publication = "convex/cms/publication.ts"
// Keep entries file-qualified. Later builds may extend this named inventory;
// the detector/assertions must remain unchanged when production turns green.
const writerInventory: Record<string, Entry> = {
  [helper]: { families: ["draft save"], mode: "summary" },
  [`${publication}:initializeSuccessorPageLocale`]: { families: ["create", "language add/remove", "bootstrap"] },
  [`${publication}:saveLocaleDraft`]: { families: ["draft save"] },
  [`${publication}:writeEditorDraft`]: { families: ["draft save", "AI draft write"] },
  [`${publication}:selectFrozenPublication`]: { families: ["publish", "transition"] },
  [`${publication}:writeChildMoveState`]: { families: ["publish"] },
  [`${publication}:publishLocaleInTransaction`]: { families: ["publish", "bootstrap"] },
  [`${publication}:withdrawLocale`]: { families: ["withdraw"] },
  [`${publication}:discardLocaleDraft`]: { families: ["discard"] },
  [`${publication}:restoreSnapshotAsDraft`]: { families: ["restore"] },
  [`${publication}:transitionLifecycle`]: { families: ["lifecycle"] },
  [`${publication}:deleteLocaleContent`]: { families: ["language add/remove"] },
  [`${publication}:publishPreparedTargetLocale`]: { families: ["transition"] },
  [`${publication}:withdrawPreparedTargetLocale`]: { families: ["transition"] },
  [`${publication}:createTransitionTargetDraft`]: { families: ["transition"] },
  [`${publication}:deleteTransitionTargetDraft`]: { families: ["transition"] },
  [`${publication}:deleteCancelledRetainedTargetDraft`]: { families: ["transition"] },
  [`${publication}:backfillCurrentSnapshotIndexRow`]: { families: ["per-language backfill"] },
  "convex/lib/publishing/perLanguageBackfill.ts:ensurePageBackfilled": { families: ["per-language backfill"] },
  "convex/lib/publishing/pagePurge.ts:deleteSource": { families: ["lifecycle"], mode: "delete-only" },
  "convex/lib/publishing/pagePurge.ts:runPhase": { families: ["lifecycle"], mode: "delete-only" },
  // Takes removed fields out of the blocks: title, address and time of the draft stay, and the summary holds nothing else.
  "convex/cms/removedFields.ts:clean": { families: ["draft save"], mode: "blocks-only" },
}
// Only these named wrappers can satisfy a caller's refresh obligation. The
// wrapper must itself resolve to the real helper, after its own last write.
const summaryWrappers = new Set<string>([
  `${publication}:selectFrozenPublication`,])
const tables = new Set(["pageLocalePublicationStates", "pageLocaleDrafts"])
const fields = new Set(["draftGeneration", "currentSnapshotId", "draftBaseSnapshotId"])
type Call = { id: string; node: ts.CallExpression }
type Facts = { id: string; root: ts.Node; writes: ts.CallExpression[]; deletes: ts.CallExpression[]; calls: Call[] }

function filename(file: string) {
  return path.relative(process.cwd(), path.resolve(file)).split(path.sep).join("/")
}
function productionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return ["_generated", "spikes"].includes(entry.name) ? [] : productionFiles(file)
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.(?:test|spec|testFixtures)\./.test(entry.name) ? [file] : []
  })
}
function unwrap(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)
    ? unwrap(node.expression) : node
}
function inventory(source: ts.SourceFile, checker?: ts.TypeChecker): Facts[] {
  const file = filename(source.fileName)
  const imports = new Map<string, string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const specifier = statement.moduleSpecifier.text
    if (!specifier.startsWith(".")) continue
    const target = filename(path.resolve(path.dirname(source.fileName), `${specifier.replace(/\.js$/, "")}.ts`))
    const bindings = statement.importClause?.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const binding of bindings.elements) imports.set(binding.name.text, `${target}:${binding.propertyName?.text ?? binding.name.text}`)
    } else if (bindings && ts.isNamespaceImport(bindings)) imports.set(`${bindings.name.text}.*`, target)
  }
  const roots: { name: string; node: ts.Node }[] = []
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) roots.push({ name: statement.name.text, node: statement })
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) roots.push({ name: declaration.name.text, node: declaration.initializer })
      }
    }
  }
  // Named nested functions own their writes; anonymous mutation handlers and
  // iteration callbacks are attributed to their enclosing named operation.
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]!
    const nested = (node: ts.Node) => {
      if (node !== root.node && ts.isFunctionDeclaration(node) && node.name) {
        roots.push({ name: `${root.name}.${node.name.text}`, node })
        return
      }
      ts.forEachChild(node, nested)
    }
    nested(root.node)
  }
  const locals = new Set(roots.map((root) => root.name))
  return roots.map((root) => {
    const facts: Facts = { id: `${file}:${root.name}`, root: root.node, writes: [], deletes: [], calls: [] }
    const bindings = new Map<string, ts.Expression>()
    function bind(node: ts.Node) {
      if (node !== root.node && ts.isFunctionDeclaration(node)) return
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) bindings.set(node.name.text, node.initializer)
      ts.forEachChild(node, bind)
    }
    bind(root.node)
    function hasField(raw: ts.Expression, seen = new Set<string>()): boolean {
      const node = unwrap(raw)
      if (ts.isIdentifier(node)) {
        if (seen.has(node.text)) return false
        seen.add(node.text)
        const bound = bindings.get(node.text)
        return bound ? hasField(bound, seen) : false
      }
      return ts.isObjectLiteralExpression(node) && node.properties.some((property) =>
        ts.isSpreadAssignment(property) ? hasField(property.expression, new Set(seen))
          : property.name && fields.has(property.name.getText(source).replaceAll(/['"]/g, ""))
      )
    }
    function targetsTable(call: ts.CallExpression, method: string) {
      const raw = call.arguments[0]
      if (!raw) return false
      const first = unwrap(raw)
      const explicitTable = method === "insert" || call.arguments.length === (method === "delete" ? 2 : 3)
      if (explicitTable && ts.isStringLiteral(first)) return tables.has(first.text)
      // Support both typed ID-only db.patch(id, ...) and table-union writers.
      const type = checker?.getTypeAtLocation(first)
      const text = type && checker!.typeToString(type, first, ts.TypeFormatFlags.NoTruncation)
      const names = text ? [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]!) : []
      return names.length ? names.some((name) => tables.has(name)) : undefined
    }
    function visit(node: ts.Node) {
      if (node !== root.node && ts.isFunctionDeclaration(node)) return
      if (ts.isCallExpression(node)) {
        const expression = node.expression
        if (ts.isIdentifier(expression)) {
          const local = locals.has(`${root.name}.${expression.text}`) ? `${root.name}.${expression.text}` : expression.text
          facts.calls.push({ id: imports.get(expression.text) ?? `${file}:${local}`, node })
        } else if (ts.isPropertyAccessExpression(expression)) {
          if (ts.isIdentifier(expression.expression)) {
            const namespace = imports.get(`${expression.expression.text}.*`)
            if (namespace) facts.calls.push({ id: `${namespace}:${expression.name.text}`, node })
          }
          const method = expression.name.text
          if (["insert", "patch", "replace"].includes(method)) {
            const value = node.arguments.at(-1)
            const target = targetsTable(node, method)
            // An unrelated, known table may also have a draftGeneration
            // field (AI job bookkeeping); it owns no locale-state summary.
            if (target === true || (target === undefined && value && hasField(value))) facts.writes.push(node)
          } else if (method === "delete" && targetsTable(node, method)) facts.deletes.push(node)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(root.node)
    return facts
  })
}

// A guard in a sibling branch or an uncalled callback cannot discharge a
// write. Require an awaited standalone call later in the write's block or an
// enclosing block; reject possible successful returns before the refresh.
function canReturn(node: ts.Node): boolean {
  if (ts.isReturnStatement(node)) return true
  if (ts.isFunctionLike(node)) return false
  return ts.forEachChild(node, (child) => canReturn(child) || undefined) ?? false
}
function follows(write: ts.Node, call: ts.CallExpression) {
  if (!ts.isAwaitExpression(call.parent)) return false
  const statement = call.parent.parent
  if (!ts.isExpressionStatement(statement) && !ts.isReturnStatement(statement)) return false
  const block = statement.parent
  if (!ts.isBlock(block)) return false
  let child = write
  while (child.parent && child.parent !== block) {
    if (ts.isReturnStatement(child.parent)) return false
    if (ts.isFunctionLike(child.parent)) return false
    if (ts.isBlock(child.parent)) {
      const index = child.parent.statements.indexOf(child as ts.Statement)
      if (child.parent.statements.slice(index + 1).some(canReturn)) return false
    }
    child = child.parent
  }
  if (child.parent !== block || child.end > statement.pos) return false
  const before = block.statements.indexOf(child as ts.Statement)
  const after = block.statements.indexOf(statement)
  return !block.statements.slice(before + 1, after).some(canReturn)
}
function violations(all: Facts[], declared = writerInventory, wrappers = summaryWrappers): string[] {
  const byId = new Map(all.map((facts) => [facts.id, facts]))
  function refreshes(id: string, seen = new Set<string>()): boolean {
    if (id === helper) return true
    if (!wrappers.has(id) || seen.has(id)) return false
    seen.add(id)
    const facts = byId.get(id)
    if (!facts) return false
    if (!ts.isFunctionDeclaration(facts.root) && !ts.isFunctionExpression(facts.root) && !ts.isArrowFunction(facts.root)) return false
    const body = facts.root.body
    if (!body || !ts.isBlock(body)) return false
    const guards = facts.calls.filter((call) => refreshes(call.id, new Set(seen)))
    return guards.some((call) => {
      if (!ts.isAwaitExpression(call.node.parent)) return false
      const statement = call.node.parent.parent
      return statement.parent === body &&
        !body.statements.slice(0, body.statements.indexOf(statement as ts.Statement)).some(canReturn)
    }) &&
      facts.writes.every((write) => guards.some((call) => follows(write, call.node)))
  }
  const failures: string[] = []
  for (const facts of all) {
    if (!facts.writes.length && !facts.deletes.length) continue
    const entry = declared[facts.id]
    if (!entry) { failures.push(`unknown writer ${facts.id}`); continue }
    if (!entry.families.length) failures.push(`missing family ${facts.id}`)
    if (!facts.writes.length && entry.mode === "delete-only") continue
    if (entry.mode === "delete-only") { failures.push(`delete-only writer now writes ${facts.id}`); continue }
    if (facts.id === helper && entry.mode === "summary") continue
    if (entry.mode === "blocks-only") continue
    const guards = facts.calls.filter((call) => refreshes(call.id))
    if (![...facts.writes, ...facts.deletes].every((write) => guards.some((call) => follows(write, call.node)))) {
      failures.push(`refreshLocaleStateSummary missing after last write ${facts.id} [${entry.families.join(", ")}]`)
    }
  }
  for (const id of Object.keys(declared)) {
    const facts = byId.get(id)
    if (!facts || (!facts.writes.length && !facts.deletes.length)) failures.push(`stale inventory ${id}`)
  }
  return failures.sort()
}
const parse = (file: string, source: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
const planted = (body: string) => inventory(parse("convex/control.ts", body))

let all: Facts[]
beforeAll(() => {
  const root = process.cwd()
  const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
  const files = productionFiles(path.join(root, "convex"))
  const program = ts.createProgram(files, { ...parsed.options, noEmit: true, incremental: false })
  const checker = program.getTypeChecker()
  all = files.flatMap((file) => inventory(program.getSourceFile(file)!, checker))
}, 60_000)

test("every locale-state/draft writer is inventoried and refreshes its summary after the last write", () => {
  const failed = violations(all)
  expect(failed, `locale summary writer obligations (file:function):\n${failed.join("\n")}`).toEqual([])
})

test("the inventory detects unknown, aliased, spread and registered writers", () => {
  const bodies = [
    'export async function bypass(ctx) { await ctx.db.insert("pageLocalePublicationStates", {}) }',
    'export async function bypass(ctx) { await ctx.db.replace("pageLocaleDrafts", id, {}) }',
    'export const bypass = mutation({ handler: async ctx => { const fields = {draftGeneration: 2}; await ctx.db.patch(id, {...fields}) } })',
  ]
  for (const body of bodies) expect(violations(planted(body), {})).toEqual(["unknown writer convex/control.ts:bypass"])
})

test("only a refresh after writes in the same execution block satisfies a named writer", () => {
  const entry: Record<string, Entry> = { "convex/control.ts:write": { families: ["draft save"] } }
  const imported = 'import {refreshLocaleStateSummary as refresh} from "./lib/publishing/localeStateSummary";'
  const write = 'await ctx.db.patch("pageLocaleDrafts", id, {})'
  for (const body of [
    `${write}; await refresh(ctx, id)`,
    `if (changed) { ${write}; await refresh(ctx, id) }`,
  ]) expect(violations(planted(`${imported} export async function write(ctx) { ${body} }`), entry)).toEqual([])
  for (const body of [
    `await refresh(ctx, id); ${write}`,
    `${write}; refresh(ctx, id)`,
    `if (changed) { ${write} } else { await refresh(ctx, id) }`,
    `${write}; return; await refresh(ctx, id)`,
    `${write}; if (skip) return; await refresh(ctx, id)`,
    `if (changed) { ${write}; return } await refresh(ctx, id)`,
    `${write}; const deferred = async () => { await refresh(ctx, id) }`,
    `${write}; await refresh(ctx, id); ${write}`,
  ]) expect(violations(planted(`${imported} export async function write(ctx) { ${body} }`), entry)).toHaveLength(1)
})

test("typed ID-only writes are detected while another table's generation is unrelated", () => {
  const file = "convex/control.ts"
  const source = parse(file, `
    type Id<T extends string> = string & {__tableName: T};
    declare const ctx: {db: {patch(id: unknown, fields: unknown): Promise<void>}};
    declare const id: Id<"pageLocaleDrafts">;
    export async function bypass() { await ctx.db.patch(id as never, {content: {}}) }
  `)
  const host = ts.createCompilerHost({ noLib: true })
  host.getSourceFile = (name) => name === file ? source : undefined
  const checker = ts.createProgram([file], { noLib: true }, host).getTypeChecker()
  expect(violations(inventory(source, checker), {})).toEqual(["unknown writer convex/control.ts:bypass"])
  expect(violations(planted('export async function job(ctx) { await ctx.db.patch("aiPageJobs", id, {draftGeneration: 0}) }'), {}))
    .toEqual([])
})

test("a named wrapper must reach the helper and delete-only exemptions cannot hide writes", () => {
  const imported = 'import {refreshLocaleStateSummary} from "./lib/publishing/localeStateSummary";'
  const entry: Record<string, Entry> = { "convex/control.ts:write": { families: ["draft save"] } }
  const body = `${imported} async function wrap(ctx,id) { await refreshLocaleStateSummary(ctx,id) }
    export async function write(ctx) { await ctx.db.patch("pageLocaleDrafts", id, {}); await wrap(ctx,id) }`
  expect(violations(planted(body), entry, new Set(["convex/control.ts:wrap"]))).toEqual([])
  expect(violations(planted(body.replace("await refreshLocaleStateSummary(ctx,id)", "const deferred = async () => { await refreshLocaleStateSummary(ctx,id) }")), entry, new Set(["convex/control.ts:wrap"]))).toHaveLength(1)
  expect(violations(planted(body), entry)).toHaveLength(1)
  const deletion: Record<string, Entry> = { "convex/control.ts:remove": { families: ["lifecycle"], mode: "delete-only" } }
  expect(violations(planted('export async function remove(ctx) { await ctx.db.delete("pageLocalePublicationStates", id) }'), deletion)).toEqual([])
  expect(violations(planted('export async function remove(ctx) { await ctx.db.patch("pageLocalePublicationStates", id, {}) }'), deletion))
    .toEqual(["delete-only writer now writes convex/control.ts:remove"])
})

test("draft deletion is a writer and cannot bypass refresh", () => {
  const entry: Record<string, Entry> = { "convex/control.ts:write": { families: ["discard"] } }
  const body = 'await ctx.db.delete("pageLocaleDrafts", id)'
  expect(violations(planted(`export async function write(ctx) { ${body} }`), entry)).toHaveLength(1)
  const imported = 'import {refreshLocaleStateSummary as refresh} from "./lib/publishing/localeStateSummary";'
  expect(violations(planted(`${imported} export async function write(ctx) { ${body}; await refresh(ctx,id) }`), entry)).toEqual([])
})

test("the summary helper always records adminSource, including none and duplicate drafts", () => {
  const facts = all.find(entry => entry.id === helper)!
  expect(facts.writes).toHaveLength(1)
  expect(facts.root.getText().replace(/\s+/g, " ")).toContain('adminSource: source.kind === "duplicate_drafts" ? undefined : source.kind')
})
