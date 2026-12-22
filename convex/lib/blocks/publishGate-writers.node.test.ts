import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { expect, test } from "vitest"

// B311: every write of a publication candidate or a Published Snapshot runs
// the Publish gate first. A future writer that skips the gate fails here.
const gatedTables = new Set([
  "pageLocalePublicationCandidates",
  "pagePublishedSnapshots",
])
const gate = "assertLocalePublishAllowed"

// Writers whose gate runs only under one pinned condition. The frozen
// correction arm copies a snapshot that is already public, so only the draft
// arm is gated (convex/publishGate.test.ts, "the frozen correction arm still
// selects a snapshot published before the gate").
const conditionalGate: Readonly<Record<string, string>> = {
  "convex/cms/publication.ts:selectFrozenPublication":
    'input.arm === "draft"',
}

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

function writerName(node: ts.Node): string {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!ts.isFunctionLike(parent)) continue
    if (parent.name && ts.isIdentifier(parent.name)) return parent.name.text
    if (
      ts.isVariableDeclaration(parent.parent) &&
      ts.isIdentifier(parent.parent.name)
    )
      return parent.parent.name.text
    return "<anonymous>"
  }
  return "<module>"
}

function isGateCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === gate
  )
}

function isAwaitedGateStatement(statement: ts.Statement): boolean {
  return (
    ts.isExpressionStatement(statement) &&
    ts.isAwaitExpression(statement.expression) &&
    isGateCall(statement.expression.expression)
  )
}

/** Only earlier block siblings within the write's own function can gate it. */
function precedingGate(
  write: ts.Node,
  source: ts.SourceFile,
  condition: string | undefined
): "unconditional" | "conditional" | undefined {
  let child = write
  while (child.parent && !ts.isFunctionLike(child.parent)) {
    const parent = child.parent
    if (ts.isBlock(parent)) {
      for (const statement of parent.statements) {
        if (statement === child) break
        if (isAwaitedGateStatement(statement)) return "unconditional"
        if (
          condition !== undefined &&
          ts.isIfStatement(statement) &&
          statement.expression.getText(source) === condition
        ) {
          const then = statement.thenStatement
          if (
            isAwaitedGateStatement(then) ||
            (ts.isBlock(then) &&
              then.statements.length === 1 &&
              isAwaitedGateStatement(then.statements[0]!))
          )
            return "conditional"
        }
      }
    }
    child = parent
  }
  return undefined
}

function gateFindings(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const sites: string[] = []
  const ungated: string[] = []
  const usedConditions = new Set<string>()
  const visit = (node: ts.Node) => {
    const table = ts.isCallExpression(node) ? node.arguments[0] : undefined
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "insert" &&
      table &&
      ts.isStringLiteralLike(table) &&
      gatedTables.has(table.text)
    ) {
      const writer = `${file}:${writerName(node)}`
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1
      sites.push(`${writer}:${table.text}`)
      const gated = precedingGate(node, source, conditionalGate[writer])
      if (gated === "conditional") usedConditions.add(writer)
      if (!gated)
        ungated.push(`${file}:${line} insert into ${table.text} without ${gate}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { sites, ungated, usedConditions }
}

test("every candidate and Published Snapshot insert runs the Publish gate first", () => {
  const root = process.cwd()
  const sites: string[] = []
  const ungated: string[] = []
  const used = new Set<string>()
  for (const file of productionFiles(path.join(root, "convex"))) {
    const relative = path.relative(root, file).split(path.sep).join("/")
    const found = gateFindings(relative, readFileSync(file, "utf8"))
    sites.push(...found.sites)
    ungated.push(...found.ungated)
    for (const writer of found.usedConditions) used.add(writer)
  }

  expect(ungated).toEqual([])
  // The scan must see the known writers, or it proves nothing.
  expect(sites).toHaveLength(4)
  expect(sites).toEqual(
    expect.arrayContaining([
      "convex/cms/publication.ts:publishLocaleInTransaction:pageLocalePublicationCandidates",
      "convex/cms/publication.ts:publishLocaleInTransaction:pagePublishedSnapshots",
      "convex/cms/publication.ts:selectFrozenPublication:pageLocalePublicationCandidates",
      "convex/cms/publication.ts:selectFrozenPublication:pagePublishedSnapshots",
    ])
  )
  // A stale exception must be removed, not kept.
  expect([...used].sort()).toEqual(Object.keys(conditionalGate).sort())
})

test("the scan refuses an ungated writer and a gate under another condition", () => {
  const fixture = `
export async function sneakyWriter(ctx: any, page: any, payload: any) {
  if (page.ready) {
    await assertLocalePublishAllowed(ctx, page, payload)
  }
  await ctx.db.insert("pagePublishedSnapshots", {})
}
export const another = async (ctx: any) => {
  await occurrenceUsageWrites(ctx).insert(
    "pageLocalePublicationCandidates",
    {}
  )
}
export async function selectFrozenPublication(ctx: any, input: any) {
  if (input.arm !== "draft") await assertLocalePublishAllowed(ctx, input, input)
  await ctx.db.insert("pagePublishedSnapshots", {})
}
export async function gatedWriter(ctx: any, page: any, payload: any) {
  await assertLocalePublishAllowed(ctx, page, payload)
  await ctx.db.insert("pagePublishedSnapshots", {})
}
`
  const found = gateFindings("convex/cms/publication.ts", fixture)
  expect(found.ungated).toEqual([
    "convex/cms/publication.ts:6 insert into pagePublishedSnapshots without assertLocalePublishAllowed",
    "convex/cms/publication.ts:9 insert into pageLocalePublicationCandidates without assertLocalePublishAllowed",
    "convex/cms/publication.ts:16 insert into pagePublishedSnapshots without assertLocalePublishAllowed",
  ])
  expect(found.sites).toHaveLength(4)
})

const scannerCases = [
  {
    name: "awaited unconditional gate",
    before: "await assertLocalePublishAllowed(ctx, input, input)",
    gated: true,
  },
  {
    name: "awaited pinned conditional gate",
    before: 'if (input.arm === "draft") await assertLocalePublishAllowed(ctx, input, input)',
    gated: true,
  },
  {
    name: "awaited pinned conditional gate in a sole-statement block",
    before: 'if (input.arm === "draft") { await assertLocalePublishAllowed(ctx, input, input) }',
    gated: true,
  },
  {
    name: "unconditional gate without await",
    before: "assertLocalePublishAllowed(ctx, input, input)",
    gated: false,
  },
  {
    name: "conditional gate without await",
    before: 'if (input.arm === "draft") assertLocalePublishAllowed(ctx, input, input)',
    gated: false,
  },
  {
    name: "gate in the else arm",
    before: 'if (input.arm === "draft") {} else { await assertLocalePublishAllowed(ctx, input, input) }',
    gated: false,
  },
  {
    name: "gate under the wrong condition",
    before: 'if (input.arm !== "draft") await assertLocalePublishAllowed(ctx, input, input)',
    gated: false,
  },
  {
    name: "gate under an extra enclosing condition",
    before: 'if (input.ready) { if (input.arm === "draft") await assertLocalePublishAllowed(ctx, input, input) }',
    gated: false,
  },
  {
    name: "gate inside a zero-iteration loop",
    before: 'while (false) { if (input.arm === "draft") await assertLocalePublishAllowed(ctx, input, input) }',
    gated: false,
  },
  {
    name: "unconditional gate with a swallowed rejection",
    before: "await assertLocalePublishAllowed(ctx, input, input).catch(() => {})",
    gated: false,
  },
  {
    name: "conditional gate with a swallowed rejection",
    before: 'if (input.arm === "draft") await assertLocalePublishAllowed(ctx, input, input).catch(() => {})',
    gated: false,
  },
  {
    name: "gate in another function declared earlier",
    before: 'async function earlier() { if (input.arm === "draft") await assertLocalePublishAllowed(ctx, input, input) }',
    gated: false,
  },
  {
    name: "outer gate borrowed across an inner function boundary",
    before: "await innerWriter(); await assertLocalePublishAllowed(ctx, input, input); async function innerWriter() {",
    after: "}",
    gated: false,
  },
  {
    name: "gate after the insert",
    before: "",
    after: "await assertLocalePublishAllowed(ctx, input, input)",
    gated: false,
  },
]

test.each(
  [...gatedTables].flatMap((table) =>
    scannerCases.map((fixture) => ({ table, ...fixture }))
  )
)("scanner execution order: $table / $name", ({ table, before, after, gated }) => {
  const source = `
async function selectFrozenPublication(ctx: any, input: any) {
  ${before}
  await ctx.db.insert("${table}", {})
  ${after ?? ""}
}
`
  const found = gateFindings("convex/cms/publication.ts", source)
  expect(found.sites).toHaveLength(1)
  expect(found.ungated).toHaveLength(gated ? 0 : 1)
})
