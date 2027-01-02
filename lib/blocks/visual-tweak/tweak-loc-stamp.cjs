/* eslint-disable @typescript-eslint/no-require-imports -- Turbopack loaders execute CommonJS. */
const { enumerateTweakLocations } = require("./tweak-loc-core.cjs")
const { createHash } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const ts = require("typescript")

const parse = (file, source) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The file of the site that an import names, or null for a package. */
function importedFile(from, importer, root) {
  const base = from.startsWith("@/") ? path.join(root, from.slice(2)) : from.startsWith(".") ? path.resolve(path.dirname(importer), from) : null
  return base && ["", ".tsx", ".ts", "/index.tsx", "/index.ts"].map((end) => base + end).find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile()) || null
}

/** Whether a declaration adds a class that it is given to its own classes. A class that
 *  would come in place of them (`className="a" {...props}`, `className ?? "a"`) would wipe its look. */
function addsClass(declaration) {
  let answer
  const names = new Set(["className"])
  ;(function visit(node) {
    if (ts.isBindingElement(node) && (node.propertyName ?? node.name).getText() === "className") {
      answer ??= !node.initializer
      names.add(node.name.getText())
    }
    ts.forEachChild(node, visit)
  })(declaration)
  if (answer === undefined) return !declaration.getText().includes("className")
  const reads = (node) => (ts.isIdentifier(node) && names.has(node.text)) || !!ts.forEachChild(node, reads)
  const isEmpty = (node) => /^(?:""|''|``|undefined|null|false)$/.test(node.getText())
  // Something that stands only while no class comes in.
  const isDefault = (node) =>
    (ts.isBinaryExpression(node) && ["??", "||", "??=", "||="].includes(node.operatorToken.getText()) && reads(node.left) && !isEmpty(node.right)) ||
    (ts.isConditionalExpression(node) && reads(node.condition) && !isEmpty(node.whenFalse) && !isEmpty(node.whenTrue)) ||
    (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && reads(node.operand)) ||
    (ts.isIfStatement(node) && reads(node.expression)) || !!ts.forEachChild(node, isDefault)
  return answer && !isDefault(declaration)
}

/** Reads the same for the part `name` of a file, through the files that only pass it on. */
function exportedPartAddsClass(file, name, root, onFile, depth = 0) {
  if (!file || depth > 4) return false
  onFile(file)
  const tree = parse(file, fs.readFileSync(file, "utf8"))
  let local = name
  for (const statement of tree.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue
    const binding = statement.exportClause.elements.find((element) => element.name.text === name)
    if (!binding) continue
    local = (binding.propertyName ?? binding.name).text
    if (statement.moduleSpecifier)
      return exportedPartAddsClass(importedFile(statement.moduleSpecifier.text, file, root), local, root, onFile, depth + 1)
  }
  for (const statement of tree.statements) {
    if (ts.isExportAssignment(statement) && name === "default") {
      if (!ts.isIdentifier(statement.expression)) return addsClass(statement.expression)
      local = statement.expression.text
    }
  }
  for (const statement of tree.statements) {
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const isDefault = statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)
      if (statement.name?.text === local || (local === "default" && isDefault)) return addsClass(statement)
    }
    if (ts.isVariableStatement(statement))
      for (const declaration of statement.declarationList.declarations)
        if (declaration.name.getText() === local) return addsClass(declaration)
  }
  return tree.statements.some((statement) => ts.isExportDeclaration(statement) && !statement.exportClause && statement.moduleSpecifier &&
    exportedPartAddsClass(importedFile(statement.moduleSpecifier.text, file, root), name, root, onFile, depth + 1))
}

/** Whether the part behind a component tag keeps its own classes when the tag gives it one. */
function partReader(source, file, root, onFile) {
  const importer = path.join(root, file)
  const imports = new Map()
  for (const statement of parse(file, source).statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue
    const { name, namedBindings } = statement.importClause
    const from = statement.moduleSpecifier.text
    if (name) imports.set(name.text, [from, "default"])
    if (!namedBindings) continue
    if (ts.isNamespaceImport(namedBindings)) imports.set(namedBindings.name.text, [from, null])
    else for (const binding of namedBindings.elements) imports.set(binding.name.text, [from, (binding.propertyName ?? binding.name).text])
  }
  return (tag) => {
    const [first, member] = tag.split(".")
    const [from, name] = imports.get(first) ?? []
    return !!from && (name ? !member : !!member) && exportedPartAddsClass(importedFile(from, importer, root), name ?? member, root, onFile)
  }
}

/** A class that changes nothing, on the tag of a part: the browser then shows which
 *  element takes the classes of that tag. `partMark` in the Block editor reads it. */
function partMarkInsertion(entry, sourceHash, addsClassTo) {
  const mark = `tweak-part-${entry.line}-${entry.column}-${sourceHash.slice(0, 8)}`
  const shape = entry.className
  if (shape.kind === "literal") return { offset: shape.literal.end, text: ` ${mark}` }
  if (shape.kind === "cn") return { offset: shape.callClose, text: `${shape.needsComma ? ", " : " "}"${mark}"` }
  return shape.kind === "none" && addsClassTo(entry.tag) ? { offset: entry.insertAttributeAt, text: ` className="${mark}"` } : null
}

function stampTweakLocations(source, file, { locations = true, root, onFile = () => {} } = {}) {
  const sourceHash = createHash("sha256").update(source).digest("hex")
  const rendererName = file
    .split("/")
    .at(-1)
    .replace(/\.tsx$/, "")
  const addsClassTo = root ? partReader(source, file, root, onFile) : () => false
  const insertions = enumerateTweakLocations(source, file)
    // A component tag gets its mark only for the Block editor: nothing more may reach a page.
    .filter((entry) => entry.attribute === "className" && (locations || !entry.component))
    .flatMap((entry) => [{
      offset: entry.insertAttributeAt,
      text: `${locations ? ` data-tweak-loc=${JSON.stringify(entry.loc)} data-tweak-source=${JSON.stringify(sourceHash)}${entry.contentPath ? ` data-tweak-path=${JSON.stringify(entry.contentPath)}` : entry.contentPathExpression ? ` data-tweak-path={${entry.contentPathExpression}}` : ""}` : ""} data-preview-renderer=${JSON.stringify(rendererName)} data-preview-revision=${JSON.stringify(sourceHash)}`,
    }, entry.component === "part" ? partMarkInsertion(entry, sourceHash, addsClassTo) : null])
    .filter(Boolean)
    .sort((a, b) => b.offset - a.offset)

  let stamped = source
  for (const insertion of insertions) {
    stamped =
      stamped.slice(0, insertion.offset) +
      insertion.text +
      stamped.slice(insertion.offset)
  }
  return stamped
}

module.exports = { stampTweakLocations }
