/* eslint-disable @typescript-eslint/no-require-imports -- Turbopack loaders execute CommonJS. */
const ts = require("typescript")

function normalizeFile(file) {
  return file.replaceAll("\\", "/")
}

function intrinsicTagName(tagName) {
  if (!ts.isIdentifier(tagName)) return null
  const tag = tagName.text
  return /^[a-z][a-z0-9-]*$/.test(tag) ? tag : null
}

// Bind only a direct rendered primary leaf, never guards, derived values or
// list positions. Resolve the canonical const alias in its lexical scope so a
// nested callback's `primary` parameter cannot impersonate block content.
function directContentPath(node) {
  if (!ts.isJsxOpeningElement(node)) return undefined
  const children = node.parent.children.filter(
    (child) => !ts.isJsxText(child) || child.text.trim()
  )
  if (children.length !== 1 || !ts.isJsxExpression(children[0]))
    return undefined
  const expression = children[0].expression
  if (
    !expression ||
    !ts.isPropertyAccessExpression(expression) ||
    !ts.isIdentifier(expression.expression) ||
    expression.expression.text !== "primary"
  )
    return undefined

  function declaresName(name, identifier) {
    if (ts.isIdentifier(name)) return name.text === identifier
    return ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)
      ? name.elements.some(
          (element) =>
            ts.isBindingElement(element) &&
            declaresName(element.name, identifier)
        )
      : false
  }

  function isBlockParameter(declaration) {
    for (let scope = declaration.parent; scope; scope = scope.parent) {
      if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
        for (const statement of scope.statements) {
          if (
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some((local) =>
              declaresName(local.name, "block")
            )
          )
            return false
        }
      }
      if (ts.isFunctionLike(scope)) {
        return scope.parameters.some((parameter) => {
          if (ts.isIdentifier(parameter.name))
            return parameter.name.text === "block"
          return (
            ts.isObjectBindingPattern(parameter.name) &&
            parameter.name.elements.some(
              (element) =>
                ts.isIdentifier(element.name) &&
                element.name.text === "block" &&
                !element.dotDotDotToken &&
                (!element.propertyName ||
                  element.propertyName.getText() === "block")
            )
          )
        })
      }
    }
    return false
  }

  for (let scope = node.parent; scope; scope = scope.parent) {
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements) {
        if (
          (ts.isFunctionDeclaration(statement) ||
            ts.isClassDeclaration(statement)) &&
          statement.name?.text === "primary"
        )
          return undefined
        if (!ts.isVariableStatement(statement)) continue
        for (const declaration of statement.declarationList.declarations) {
          if (!declaresName(declaration.name, "primary")) continue
          const binding = ts.isObjectBindingPattern(declaration.name)
            ? declaration.name.elements.find(
                (element) =>
                  ts.isIdentifier(element.name) &&
                  element.name.text === "primary" &&
                  !element.dotDotDotToken &&
                  !element.initializer &&
                  (!element.propertyName ||
                    element.propertyName.getText() === "primary")
              )
            : undefined
          return binding &&
            statement.declarationList.flags & ts.NodeFlags.Const &&
            declaration.initializer &&
            ts.isIdentifier(declaration.initializer) &&
            declaration.initializer.text === "block" &&
            isBlockParameter(declaration)
            ? `primary.${expression.name.text}`
            : undefined
        }
      }
    }
    if (ts.isFunctionLike(scope)) {
      if (
        scope.parameters.some((parameter) =>
          declaresName(parameter.name, "primary")
        )
      )
        return undefined
    }
    if (
      ts.isCatchClause(scope) &&
      scope.variableDeclaration &&
      declaresName(scope.variableDeclaration.name, "primary")
    )
      return undefined
    if (
      (ts.isForStatement(scope) ||
        ts.isForOfStatement(scope) ||
        ts.isForInStatement(scope)) &&
      scope.initializer &&
      ts.isVariableDeclarationList(scope.initializer) &&
      scope.initializer.declarations.some((declaration) =>
        declaresName(declaration.name, "primary")
      )
    )
      return undefined
  }
  return undefined
}

// One qualified renderer pattern: the sole legacy RichTextContent or kit
// RichText child explicitly carries the actual index of block.items.map(...).
function repeatedContentPathExpression(node, sourceFile, ownHost = false) {
  if (!ownHost && !ts.isJsxOpeningElement(node)) return undefined
  const children = ownHost
    ? [node]
    : node.parent.children.filter(
        (child) => !ts.isJsxText(child) || child.text.trim()
      )
  if (children.length !== 1) return undefined
  const child = children[0]
  const opening = ts.isJsxSelfClosingElement(child)
    ? child
    : ts.isJsxElement(child)
      ? child.openingElement
      : undefined
  if (!opening || !ts.isIdentifier(opening.tagName)) return undefined
  const kitRichText = opening.tagName.text === "RichText"
  if (!kitRichText && opening.tagName.text !== "RichTextContent")
    return undefined
  const attribute = (name) =>
    opening.attributes.properties.find(
      (entry) =>
        ts.isJsxAttribute(entry) && entry.name.getText(sourceFile) === name
    )?.initializer
  const path = attribute("fieldPath")
  const value = attribute("value")
  if (
    !path ||
    !ts.isJsxExpression(path) ||
    !path.expression ||
    !ts.isTemplateExpression(path.expression) ||
    path.expression.head.text !== "items[" ||
    path.expression.templateSpans.length !== 1
  )
    return undefined
  const span = path.expression.templateSpans[0]
  const field = /^\]\.([A-Za-z_$][\w$]*)$/.exec(span.literal.text)?.[1]
  if (!ts.isIdentifier(span.expression) || !field) return undefined
  if (kitRichText) {
    const fields = attribute("fields")
    if (
      !fields ||
      !ts.isJsxExpression(fields) ||
      !ts.isIdentifier(fields.expression) ||
      fields.expression.text !== "fields"
    )
      return undefined
  } else if (
    !value ||
    !ts.isJsxExpression(value) ||
    !value.expression ||
    !ts.isPropertyAccessExpression(value.expression) ||
    !ts.isIdentifier(value.expression.expression) ||
    value.expression.name.text !== field
  ) {
    return undefined
  }
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (!ts.isFunctionLike(scope)) continue
    // Reject a nested/shadowing function; do not infer aliases or filtered lists.
    if (
      !ts.isArrowFunction(scope) ||
      scope.parameters.length !== 2 ||
      !ts.isIdentifier(scope.parameters[0].name) ||
      !ts.isIdentifier(scope.parameters[1].name) ||
      scope.parameters[1].name.text !== span.expression.text ||
      !ts.isCallExpression(scope.parent) ||
      scope.parent.arguments[0] !== scope
    )
      return undefined
    const call = scope.parent.expression
    if (
      !ts.isPropertyAccessExpression(call) ||
      call.name.text !== "map" ||
      !ts.isPropertyAccessExpression(call.expression) ||
      call.expression.name.text !== "items" ||
      !ts.isIdentifier(call.expression.expression) ||
      call.expression.expression.text !== "block"
    )
      return undefined
    if (
      !kitRichText &&
      scope.parameters[0].name.text !== value.expression.expression.text
    )
      return undefined
    return path.expression.getText(sourceFile)
  }
  return undefined
}

function classNameShape(node, sourceFile, source, name = "className") {
  const attribute = node.attributes.properties.find(
    (property) =>
      ts.isJsxAttribute(property) &&
      property.name.getText(sourceFile) === name
  )
  if (!attribute) return { kind: "none" }
  if (!ts.isJsxAttribute(attribute) || !attribute.initializer) {
    return {
      kind: "unsupported",
      attributeStart: attribute.getStart(sourceFile),
      attributeEnd: attribute.getEnd(),
    }
  }

  const initializer = attribute.initializer
  if (ts.isStringLiteral(initializer)) {
    return classLiteralShape(attribute, initializer, sourceFile, source)
  }
  if (!ts.isJsxExpression(initializer) || !initializer.expression) {
    return {
      kind: "unsupported",
      attributeStart: attribute.getStart(sourceFile),
      attributeEnd: attribute.getEnd(),
    }
  }
  const expression = initializer.expression
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return classLiteralShape(attribute, expression, sourceFile, source)
  }
  if (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "cn"
  ) {
    const conditionalClassValues = []
    const isClassLiteral = (node) =>
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    function collectConditionalValues(node) {
      if (isClassLiteral(node)) {
        conditionalClassValues.push(node.text)
        return
      }
      ts.forEachChild(node, collectConditionalValues)
    }
    for (const argument of expression.arguments) {
      if (!isClassLiteral(argument)) collectConditionalValues(argument)
    }
    const literals = expression.arguments
      .filter(isClassLiteral)
      .map((literal) => literalTokenShape(literal, sourceFile, source))
    return {
      kind: "cn",
      attributeStart: attribute.getStart(sourceFile),
      attributeEnd: attribute.getEnd(),
      callClose: expression.getEnd() - 1,
      needsComma: expression.arguments.length > 0 && !expression.arguments.hasTrailingComma,
      conditionalClassValues,
      literals,
    }
  }
  return {
    kind: "unsupported",
    attributeStart: attribute.getStart(sourceFile),
    attributeEnd: attribute.getEnd(),
  }
}

function classLiteralShape(attribute, literal, sourceFile, source) {
  return {
    kind: "literal",
    attributeStart: attribute.getStart(sourceFile),
    attributeEnd: attribute.getEnd(),
    literal: literalTokenShape(literal, sourceFile, source),
  }
}

function literalTokenShape(literal, sourceFile, source) {
  const start = literal.getStart(sourceFile)
  const end = literal.getEnd()
  return {
    start: start + 1,
    end: end - 1,
    value: source.slice(start + 1, end - 1),
    quote: source[start],
  }
}

/** What a component tag needs to get a mark: "link" for `next/link`, "part" for any
 *  other component, null for one that draws nothing of its own (a fragment, a
 *  context) or that this file declares itself: its own tags have marks. */
function componentReader(sourceFile) {
  const kinds = new Map()
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = statement.moduleSpecifier.text
      const { name, namedBindings } = statement.importClause ?? {}
      if (name) kinds.set(name.text, from === "react" ? null : from === "next/link" ? "link" : "part")
      if (from !== "react" || !namedBindings) continue
      for (const binding of ts.isNamedImports(namedBindings) ? namedBindings.elements : [namedBindings]) kinds.set(binding.name.text, null)
    }
  }
  const drawsTags = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node) || !!ts.forEachChild(node, drawsTags)
  function declared(node) {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node)) &&
      node.name && ts.isIdentifier(node.name) && drawsTags(node)) kinds.set(node.name.text, null)
    ts.forEachChild(node, declared)
  }
  declared(sourceFile)
  return (tagName) => {
    const name = tagName.getText(sourceFile)
    if (!/^[A-Z]|\./.test(name) || /(?:Context|Provider|Consumer)$/.test(name)) return null
    const kind = kinds.get(name.split(".")[0])
    return kind === undefined ? "part" : kind
  }
}

function enumerateTweakLocations(source, file) {
  const normalizedFile = normalizeFile(file)
  const sourceFile = ts.createSourceFile(
    normalizedFile,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const entries = []
  const kitHosts = new Set()
  let buttonsHost
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue
    const importSource = statement.moduleSpecifier.text
    if (
      ![
        "@/components/block-kit",
        "@/components/block-kit/heading-slot",
      ].includes(importSource)
    )
      continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const binding of bindings.elements) {
      if (
        [
          "RichText",
          "Text",
          "HeadingSlot",
          "Buttons",
          "KitImage",
          "KitIcon",
          "KitForm",
          "KitInput",
        ].includes(binding.propertyName?.text ?? binding.name.text)
      )
        kitHosts.add(binding.name.text)
      if ((binding.propertyName?.text ?? binding.name.text) === "Buttons") buttonsHost = binding.name.text
    }
  }

  const componentKind = componentReader(sourceFile)

  function visit(node, mapDepth) {
    const inMap =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "map"
    const nextMapDepth = mapDepth + (inMap ? 1 : 0)

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag =
        intrinsicTagName(node.tagName) ??
        (ts.isIdentifier(node.tagName) && kitHosts.has(node.tagName.text)
          ? node.tagName.text
          : null)
      const component = tag ? null : componentKind(node.tagName)
      if (tag || component) {
        const boundPath = kitHosts.has(tag)
          ? node.attributes.properties.find(
              (entry) =>
                ts.isJsxAttribute(entry) &&
                entry.name.getText(sourceFile) === "fieldPath"
            )?.initializer
          : undefined
        const start = node.getStart(sourceFile)
        const position = sourceFile.getLineAndCharacterOfPosition(start)
        const entry = {
          loc: `${normalizedFile}:${position.line + 1}:${position.character + 1}`,
          file: normalizedFile,
          line: position.line + 1,
          column: position.character + 1,
          tag: tag ?? (component === "link" ? "a" : node.tagName.getText(sourceFile)),
          ...(component ? { component } : {}),
          start,
          end: node.getEnd(),
          insertAttributeAt: node.typeArguments
            ? source.indexOf(">", node.typeArguments.end) + 1
            : node.tagName.getEnd(),
          templateWide: nextMapDepth > 0,
          contentPath:
            boundPath && ts.isStringLiteral(boundPath)
              ? boundPath.text.replace(/\[(\d+)\]/g, ".$1")
              : directContentPath(node),
          contentPathExpression: repeatedContentPathExpression(
            node,
            sourceFile,
            kitHosts.has(tag) && tag !== "HeadingSlot"
          ),
          attribute: "className",
          // A part of the site keeps its look: nobody reads or writes its classes here.
          className: component === "part"
            ? { kind: "unsupported", attributeStart: node.getEnd(), attributeEnd: node.getEnd() }
            : classNameShape(node, sourceFile, source),
        }
        entries.push(entry)
        // The kit draws the button tags of a `Buttons` host and puts this loc on
        // them; their classes stand in a second attribute of the same tag.
        if (tag === buttonsHost)
          entries.push({
            ...entry,
            loc: `${entry.loc}:button`,
            tag: "Button",
            templateWide: true,
            contentPath: undefined,
            attribute: "buttonClassName",
            className: classNameShape(node, sourceFile, source, "buttonClassName"),
          })
      }
    }
    ts.forEachChild(node, (child) => visit(child, nextMapDepth))
  }

  visit(sourceFile, 0)
  return entries
}

module.exports = { enumerateTweakLocations }
