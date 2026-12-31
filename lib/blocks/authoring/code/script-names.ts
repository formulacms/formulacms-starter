import ts from "typescript"

/** Every name that an assignment, a count or a loop gives a value to. */
function given(node: ts.Node): ts.Identifier[] {
  if (ts.isIdentifier(node)) return [node]
  if (ts.isParenthesizedExpression(node) || ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) return given(node.expression)
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(given)
  if (ts.isObjectLiteralExpression(node)) return node.properties.flatMap(given)
  if (ts.isShorthandPropertyAssignment(node)) return [node.name]
  if (ts.isPropertyAssignment(node)) return given(node.initializer)
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? given(node.left) : []
}

/** What a script uses and does not declare: the names that it sets, such as `i` in `for (i = 0; …)`, and all that it reads. */
export function undeclared(code: string): { set: string[]; read: Set<string> } {
  const file = ts.createSourceFile("script.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const isFile = (name: string) => name === file.fileName
  const checker = ts.createProgram([file.fileName], { allowJs: true, noLib: true, noResolve: true, types: [] }, {
    getSourceFile: name => isFile(name) ? file : undefined, fileExists: isFile, readFile: () => undefined, writeFile: () => {},
    getDefaultLibFileName: () => "", getCurrentDirectory: () => "", getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n",
  }).getTypeChecker()
  const isUnknown = (name: ts.Identifier) => !(ts.isShorthandPropertyAssignment(name.parent) ? checker.getShorthandAssignmentValueSymbol(name.parent) : checker.getSymbolAtLocation(name))
  const set = new Set<string>(), read = new Set<string>()
  const look = (node: ts.Node) => {
    const kind = ts.isBinaryExpression(node) ? node.operatorToken.kind : 0
    const target = ts.isBinaryExpression(node) && kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment ? node.left
      : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && /^(?:\+\+|--)$/.test(ts.tokenToString(node.operator) ?? "") ? node.operand
        : ts.isForInStatement(node) || ts.isForOfStatement(node) ? node.initializer : undefined
    // `onscroll = …` and `location = …` are the browser's own.
    for (const name of target ? given(target) : []) if (isUnknown(name) && !/^(?:on[a-z]+|location)$/.test(name.text)) set.add(name.text)
    if (ts.isIdentifier(node) && isUnknown(node)) read.add(node.text)
    ts.forEachChild(node, look)
  }
  look(file)
  return { set: [...set], read }
}
