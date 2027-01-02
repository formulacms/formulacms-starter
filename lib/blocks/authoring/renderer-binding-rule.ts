import { posix } from "node:path"
import ts from "typescript"
import { CONTACT_TEXT_PATHS, isContactBlock } from "@/lib/forms/contact-block"
import { isTick, optionsOf, optionText } from "@/convex/lib/blocks/formInputs"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { isSentByEnter } from "@/convex/lib/blocks/formInputs"
import { isOptionalField, isRequiredField } from "@/convex/lib/blocks/requiredFields"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { drawingAttribute, shapes } from "./code/drawing"
import { containers, linkWrappers, wrapperAttribute } from "./code/tree"
import {
  COVERAGE_MIGRATION_PENDING,
  coveragePattern,
  fieldCoverageInventory,
  isButtonDefinition,
  type CoverageDescriptor,
} from "./field-coverage"
import { isAllowedSiteImport } from "../../site/import-allowlist"
import { toCamel } from "./naming"
import { isNoted, isTagAttribute, partMark } from "./code/part-mark"
import { aiRendererResult, fromCodeRowKey, jsxProps, losesLinkName, losesNameMessage, partForm, type FromCodeFields } from "./renderer-expression-rule"
import { withoutScriptStep } from "./script-files"
import { isEditorClass } from "../visual-tweak/spacing-operation"

const listTags = new Set(["ul", "ol", "li"])

/** A component that the renderer of a site imports. This rule does not know its props. */
const SITE_COMPONENT = "@site"
/** The two places from which a site imports its own button. */
const SITE_BUTTONS = ["site/parts/ui/button", "lib/site/parts.generated"]
const KIT = new Map([
  ["Text", "text"],
  ["RichText", "richText"],
  ["KitImage", "image"],
  ["KitIcon", "icon"],
  ["Buttons", "list"],
])
function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    node = node.expression
  return node
}
function literalExpression(expression: ts.Expression): boolean {
  const node = unwrap(expression)
  return (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    [
      ts.SyntaxKind.TrueKeyword,
      ts.SyntaxKind.FalseKeyword,
      ts.SyntaxKind.NullKeyword,
    ].includes(node.kind) ||
    (ts.isPrefixUnaryExpression(node) &&
      [ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken].includes(
        node.operator
      ) &&
      ts.isNumericLiteral(unwrap(node.operand)))
  )
}
function containsJsx(node: ts.Node): boolean {
  if (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node)
  )
    return true
  return ts.forEachChild(node, containsJsx) === true
}

type SourceEdit = { start: number; end: number; text: string }

/** Normalize only redundant required-slot guards, using the rule's own path
 * and map-index recognition. Callers must validate the resulting source. */
export function normalizeRequiredFieldGuards(
  source: string,
  type: string,
  descriptor: CoverageDescriptor
): string {
  const edits: SourceEdit[] = []
  analyzeRendererBindings(source, type, descriptor, true, undefined, edits)
  for (const edit of edits.sort((a, b) => b.start - a.start))
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end)
  return source
}

export function validateRendererBindings(
  source: string,
  type: string,
  descriptor: CoverageDescriptor,
  factory = false,
  sourceTarget?: string
): string[] {
  return analyzeRendererBindings(source, type, descriptor, factory, sourceTarget)
}

/** Finite source recognition, not JavaScript dataflow analysis. Imports, simple
 * const aliases/destructuring, and direct array.map row/index aliases are the
 * supported authoring seam. Unknown binding origins refuse before writes. */
function analyzeRendererBindings(
  source: string,
  type: string,
  descriptor: CoverageDescriptor,
  factory = false,
  sourceTarget?: string,
  edits?: SourceEdit[]
): string[] {
  const file = ts.createSourceFile(
    "renderer.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const inventory = fieldCoverageInventory(type, descriptor)
  if (!factory && inventory.every((field) => field.status === "legacy"))
    return []
  const failures = new Set<string>()
  const fail = (text: string) => failures.add(`field coverage ${type}: ${text}`)
  type MapBinding = { list: string; callback: ts.Node }
  type Binding = {
    origin?: string
    kit?: string
    index?: MapBinding
    derived?: string[]
    // Syntax references only: never infer field provenance from these.
    initializer?: ts.Expression
    component?: string
    siteButton?: boolean
    /** A component from `site/parts/`, except the button. */
    sitePart?: boolean
    /** A part of the site that came with a pasted section: its plain props are those of the paste. */
    pastedPart?: boolean
    engine?: "contact-presentation"
  }
  type Environment = { parent?: Environment; bindings: Map<string, Binding> }
  const root: Environment = { bindings: new Map() }
  const environments = new WeakMap<ts.Node, Environment>()
  const maps = new Map<ts.Node, MapBinding>()
  const importedNames = new Set<string>()
  const declarations: { name: string; environment: Environment }[] = []
  const bound = new Set<string>()
  // List patterns a real Buttons host renders.
  const buttonHosts = new Set<string>()
  const forms: ts.Node[] = []
  const drawnInputs = new Map<string, ts.Node>()
  const drawnTexts = new Map<string, ts.Node>()
  /** The buttons of each choice, by the option of each one. */
  const drawnOptions = new Map<string, Map<string, ts.Node>>()
  const sendButtons: ts.Node[] = []
  const descriptorName = `${toCamel(type)}Def`
  const formBlock = isContactBlock(descriptor)
  const visit = (node: ts.Node, cb: (node: ts.Node) => void) => {
    cb(node)
    ts.forEachChild(node, (child) => visit(child, cb))
  }
  const scope = (node: ts.Node): Environment => environments.get(node) ?? root
  const declare = (name: ts.BindingName, environment: Environment) => {
    if (ts.isIdentifier(name)) {
      environment.bindings.set(name.text, {})
      declarations.push({ name: name.text, environment })
    } else
      for (const element of name.elements)
        if (ts.isBindingElement(element)) declare(element.name, environment)
  }
  const assignScopes = (node: ts.Node, inherited: Environment) => {
    const environment =
      ts.isFunctionLike(node) || ts.isBlock(node)
        ? { parent: inherited, bindings: new Map<string, Binding>() }
        : inherited
    environments.set(node, environment)
    if (ts.isVariableDeclaration(node) || ts.isParameter(node))
      declare(node.name, environment)
    // A named function or class declaration binds its name in the enclosing
    // scope (a named function expression only inside itself).
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name)
      declare(node.name, inherited)
    if (ts.isFunctionExpression(node) && node.name) declare(node.name, environment)
    ts.forEachChild(node, (child) => assignScopes(child, environment))
  }
  assignScopes(file, root)
  visit(file, (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.flags & ts.NodeFlags.Const
    )
      scope(node).bindings.get(node.name.text)!.initializer = node.initializer
  })
  const lookup = (name: string, node: ts.Node): Binding | undefined => {
    let environment: Environment | undefined = scope(node)
    while (environment) {
      // An unknown local masks inherited provenance, including index/derived data.
      if (environment.bindings.has(name)) return environment.bindings.get(name)
      environment = environment.parent
    }
    return undefined
  }
  const local = (name: string, node: ts.Node): Binding =>
    scope(node).bindings.get(name)!
  const isAncestor = (ancestor: ts.Node, node: ts.Node): boolean => {
    let current: ts.Node | undefined = node
    while (current && current !== ancestor) current = current.parent
    return current === ancestor
  }
  visit(file, (node) => {
    if (
      ts.isFunctionDeclaration(node) &&
      node.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
      )
    ) {
      const parameter = node.parameters[0]?.name
      if (parameter && ts.isObjectBindingPattern(parameter))
        for (const element of parameter.elements) {
          const key =
            element.propertyName?.getText(file) ?? element.name.getText(file)
          if (
            ts.isIdentifier(element.name) &&
            (key === "block" || key === "ctx")
          )
            local(element.name.text, node).origin =
              key === "block" ? "" : "@context"
        }
    }
    if (
      !ts.isImportDeclaration(node) ||
      !ts.isStringLiteral(node.moduleSpecifier)
    )
      return
    const from = node.moduleSpecifier.text
    const bindings = node.importClause?.namedBindings
    const recognize = (name: string, component: string) => {
      root.bindings.set(name, { ...root.bindings.get(name), component })
      importedNames.add(name)
    }
    if (from === "next/link" && node.importClause?.name)
      recognize(node.importClause.name.text, "Link")
    if (bindings && ts.isNamedImports(bindings))
      for (const entry of bindings.elements) {
        const imported = entry.propertyName?.text ?? entry.name.text
        // Form module: its blocks may bind the module's contact presentation.
        if (formBlock && from === "@/lib/forms/contact-presentation" && imported === "contactFormPresentation") {
          root.bindings.set(entry.name.text, { engine: "contact-presentation" })
          importedNames.add(entry.name.text)
        }
        if (from === "@/components/block-kit") {
          root.bindings.set(entry.name.text, { kit: imported })
          importedNames.add(entry.name.text)
        }
        if (
          [
            "./render-helpers",
            "../render-helpers",
            "@/components/blocks/render-helpers",
          ].includes(from) &&
          [
            "RichTextContent",
            "BlockImage",
            "BlockButtons",
            "BlockIcon",
            "blockLinkAttrs",
          ].includes(imported)
        )
          recognize(entry.name.text, imported)
        if (
          from === "lucide-react" &&
          ["ArrowRight", "Check"].includes(imported)
        )
          recognize(entry.name.text, "Decoration")
        if (
          formBlock &&
          ["./contact-form-client", "@/components/blocks/contact-form-client"].includes(from) &&
          imported === "ContactFormClient"
        )
          recognize(entry.name.text, imported)
        if (
          (from === "@/convex/lib/blocks" ||
            from === `@/convex/lib/blocks/${toCamel(type)}` ||
            from === `@/site/blocks/${type}/descriptor` ||
            (from === "./descriptor" && sourceTarget === `site/blocks/${type}/renderer.tsx`)) &&
          imported === descriptorName
        ) {
          root.bindings.set(entry.name.text, { origin: "@descriptor" })
          importedNames.add(entry.name.text)
        }
      }
    if (
      bindings &&
      ts.isNamespaceImport(bindings) &&
      from === "@/components/block-kit"
    ) {
      root.bindings.set(bindings.name.text, { kit: "@kit" })
      importedNames.add(bindings.name.text)
    }
    // What the renderer of a site may import, it may also draw: its own parts and packages.
    const pastedPart = isNoted(source, node.end) && /^@\/(?:site\/parts|lib\/site\/templates)\//.test(from)
    if (pastedPart || from === "@/lib/site/parts.generated" || (sourceTarget?.startsWith("site/") && isAllowedSiteImport(sourceTarget, from))) {
      const names = [node.importClause?.name, ...(bindings ? ts.isNamedImports(bindings) ? bindings.elements.map((entry) => entry.name) : [bindings.name] : [])]
      const place = from.startsWith(".") ? posix.join(posix.dirname(sourceTarget!), from) : from.startsWith("@/") ? from.slice(2) : ""
      const isButton = (name: ts.Identifier) => SITE_BUTTONS.includes(place) && ts.isImportSpecifier(name.parent) &&
        (name.parent.propertyName ?? name).text === "Button"
      for (const name of names)
        if (name && !root.bindings.has(name.text)) root.bindings.set(name.text, { component: SITE_COMPONENT, siteButton: isButton(name), sitePart: place.startsWith("site/parts/") && !isButton(name), pastedPart })
    }
  })
  for (const { name } of declarations)
    if (importedNames.has(name)) fail(`shadowed kit/descriptor import ${name}`)
  const kitName = (node: ts.Node): string | undefined => {
    if (ts.isIdentifier(node)) return lookup(node.text, node)?.kit
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      lookup(node.expression.text, node)?.kit === "@kit"
    )
      return node.name.text
    return undefined
  }
  const origin = (
    expression: ts.Expression | undefined
  ): string | undefined => {
    if (!expression) return
    const node = unwrap(expression)
    if (ts.isIdentifier(node)) return lookup(node.text, node)?.origin
    if (ts.isPropertyAccessExpression(node)) {
      const base = origin(node.expression)
      if (base === "@contact-presentation") return `${base}.${node.name.text}`
      if (base !== undefined && !base.startsWith("@"))
        return base ? `${base}.${node.name.text}` : node.name.text
    }
    if (ts.isElementAccessExpression(node)) {
      const base = origin(node.expression)
      const key = node.argumentExpression
      if (base !== undefined && key) {
        if (ts.isNumericLiteral(key)) return `${base}[${key.text}]`
        if (ts.isStringLiteral(key)) return `${base}.${key.text}`
        if (ts.isIdentifier(key)) {
          const index = lookup(key.text, key)?.index
          if (
            index &&
            coveragePattern(base) === index.list &&
            isAncestor(index.callback, node)
          )
            return `${base}[]`
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      lookup(node.expression.text, node)?.engine === "contact-presentation"
    ) {
      return node.arguments.length === 2 && origin(node.arguments[0]) === "" && origin(node.arguments[1]) === "@context"
        ? "@contact-presentation" : "@wrong-contact-presentation"
    }
    if (
      ts.isCallExpression(node) &&
      kitName(node.expression) === "bindBlockFields"
    ) {
      return origin(node.arguments[0]) === "@descriptor" &&
        origin(node.arguments[1]) === ""
        ? "@fields"
        : "@wrong-fields"
    }
    return undefined
  }
  // Bounded inference uses the environment of each declaration/use. Sibling
  // callbacks never share mutable name records, even when scaffold names repeat.
  for (let pass = 0; pass < 4; pass++) {
    maps.clear()
    visit(file, (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        const base = origin(node.initializer)
        if (ts.isIdentifier(node.name))
          local(node.name.text, node).origin = base
        if (ts.isObjectBindingPattern(node.name) && base !== undefined)
          for (const element of node.name.elements) {
            if (!ts.isIdentifier(element.name) || element.dotDotDotToken)
              continue
            const key =
              element.propertyName?.getText(file).replace(/["']/g, "") ??
              element.name.text
            local(element.name.text, node).origin = base
              ? `${base}.${key}`
              : key
          }
      }
      if (
        !ts.isCallExpression(node) ||
        !ts.isPropertyAccessExpression(node.expression) ||
        node.expression.name.text !== "map"
      )
        return
      // Resolve the receiver in its parent scope before introducing callback parameters.
      const list = origin(node.expression.expression)
      const callback = node.arguments[0]
      if (
        !list ||
        list.startsWith("@") ||
        !callback ||
        (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
      )
        return
      const record = { list: coveragePattern(list), callback }
      maps.set(callback, record)
      const row = callback.parameters[0]?.name
      const index = callback.parameters[1]?.name
      if (row && ts.isIdentifier(row))
        local(row.text, callback).origin = `${record.list}[]`
      if (index && ts.isIdentifier(index))
        local(index.text, callback).index = record
    })
  }
  const provenance = (node: ts.Expression): string[] => {
    const direct = origin(node)
    if (direct !== undefined && !direct.startsWith("@")) return [direct]
    if (ts.isIdentifier(node)) return lookup(node.text, node)?.derived ?? []
    const paths: string[] = []
    ts.forEachChild(node, (child) => {
      if (ts.isExpression(child)) paths.push(...provenance(child))
    })
    return paths
  }
  // Output positions follow the existing heading rule's precedence. A JSX
  // fallback does not make a sibling returned scalar into a bound host. Stop
  // at JSX so its props/guards remain under their own existing policies.
  const outputProvenance = (
    expression: ts.Expression,
    syntax = false,
    aliases = new Set<ts.Expression>()
  ): string[] => {
    const node = unwrap(expression)
    if (
      ts.isJsxElement(node) ||
      ts.isJsxSelfClosingElement(node) ||
      ts.isJsxFragment(node)
    )
      return []
    const output = (child: ts.Expression) =>
      outputProvenance(child, syntax, aliases)
    if (syntax && ts.isIdentifier(node)) {
      const initializer = lookup(node.text, node)?.initializer
      if (initializer && !aliases.has(initializer)) {
        const nested = new Set(aliases).add(initializer)
        outputProvenance(initializer, true, nested)
      } else if (initializer || (!origin(node) && node.text !== "undefined"))
        fail(`unsupported renderer output identifier ${node.text}`)
    }
    if (ts.isConditionalExpression(node))
      return [...output(node.whenTrue), ...output(node.whenFalse)]
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
        return output(node.right)
      if (
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
      )
        return [...output(node.left), ...output(node.right)]
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(output)
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "map"
    ) {
      const callback = node.arguments[0]
      if (
        callback &&
        (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
      ) {
        if (!ts.isBlock(callback.body)) return output(callback.body)
        const paths: string[] = []
        const returned = (child: ts.Node) => {
          // A nested helper owns its returns. Only this map callback's
          // returned expressions become children of the surrounding JSX.
          if (ts.isFunctionLike(child)) return
          if (ts.isReturnStatement(child)) {
            if (child.expression) paths.push(...output(child.expression))
            return
          }
          ts.forEachChild(child, returned)
        }
        returned(callback.body)
        return paths
      }
      if (syntax) fail("unsupported renderer output map callback")
      return []
    }
    if (
      syntax &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "previewKitBlock" &&
      origin(node.expression.expression) === "@context" &&
      node.arguments.length === 1
    )
      return output(node.arguments[0])
    if (syntax && withoutScriptStep(node) !== node) return output(withoutScriptStep(node))
    if (syntax && ts.isSpreadElement(node))
      fail("unsupported renderer output array spread")
    if (syntax && ts.isCallExpression(node))
      fail(`unsupported renderer output call ${node.expression.getText(file)}`)
    const paths = provenance(node)
    if (
      syntax &&
      !ts.isIdentifier(node) &&
      !ts.isCallExpression(node) &&
      !literalExpression(node) &&
      !(
        (ts.isPropertyAccessExpression(node) ||
          ts.isElementAccessExpression(node)) &&
        origin(node) !== undefined
      )
    )
      fail(`unsupported renderer output syntax ${ts.SyntaxKind[node.kind]}`)
    return paths
  }
  for (let pass = 0; pass < 3; pass++)
    visit(file, (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        origin(node.initializer) === undefined
      ) {
        const paths = outputProvenance(node.initializer)
        local(node.name.text, node).derived = paths.length ? paths : undefined
      }
    })
  const attribute = (
    node: ts.JsxOpeningLikeElement,
    name: string
  ): ts.JsxAttribute | undefined =>
    node.attributes.properties.find(
      (attr): attr is ts.JsxAttribute =>
        ts.isJsxAttribute(attr) && attr.name.getText(file) === name
    )
  const attrExpression = (attr: ts.JsxAttribute | undefined) =>
    attr?.initializer && ts.isJsxExpression(attr.initializer)
      ? attr.initializer.expression
      : undefined
  /** A row path whose every index is the enclosing map index of that list. */
  const templatePath = (
    expr: ts.TemplateExpression,
    node: ts.Node,
    used?: Set<ts.Node>
  ): string | undefined => {
    let path = expr.head.text
    for (const span of expr.templateSpans) {
      const key = span.expression
      const index = ts.isIdentifier(key)
        ? lookup(key.text, key)?.index
        : undefined
      if (
        !index ||
        !isAncestor(index.callback, node) ||
        coveragePattern(path.replace(/\[$/, "")) !== index.list
      )
        return
      used?.add(index.callback)
      path += `0${span.literal.text}`
    }
    return path
  }
  const pathIndexes = new WeakMap<ts.Node, Set<ts.Node>>()
  const pathAt = (node: ts.JsxOpeningLikeElement): string | undefined => {
    const used = new Set<ts.Node>()
    pathIndexes.set(node, used)
    const attr = attribute(node, "fieldPath")
    const init = attr?.initializer
    if (!init) return
    if (ts.isStringLiteral(init)) return init.text
    const expr = attrExpression(attr)
    if (!expr) return
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr))
      return expr.text
    if (!ts.isTemplateExpression(expr)) return
    return templatePath(expr, node, used)
  }
  const definitionAt = (path: string): Primitive | undefined => {
    const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".")
    let field =
      parts.shift() === "primary" ? descriptor.primary : descriptor.items
    for (const part of parts) {
      if (field?.kind === "group")
        field = (field.config.fields as Record<string, Primitive>)[part]
      else if (field?.kind === "list" && /^\d+$/.test(part))
        field = field.config.item as Primitive
      else return
    }
    return field
  }
  /** A path as written: a map row index reads `[]`, a literal index stays. */
  const writtenPath = (
    expr: ts.Expression | undefined,
    node: ts.Node
  ): { path: string; key: string } | undefined => {
    if (!expr) return
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr))
      return { path: expr.text, key: expr.text }
    if (!ts.isTemplateExpression(expr)) return
    const path = templatePath(expr, node)
    if (path === undefined) return
    const key =
      expr.head.text + expr.templateSpans.map((s) => s.literal.text).join("")
    return { path, key }
  }
  /** One declared-field emptiness check under any `!`: `fields.isEmpty(path)`
   * or a bound field read. A negated conjunction or disjunction is none. */
  const emptiness = (expression: ts.Expression) => {
    let node = unwrap(expression)
    let negations = 0
    while (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    ) {
      node = unwrap(node.operand)
      negations++
    }
    const read = origin(node)
    if (
      read !== undefined &&
      inventory.some(
        (field) =>
          field.path === coveragePattern(read) && field.status === "bound"
      )
    )
      return { key: read, negations, isEmpty: false }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "isEmpty" &&
      origin(node.expression.expression) === "@fields" &&
      node.arguments.length === 1
    ) {
      const written = writtenPath(node.arguments[0], node)
      const field = written && definitionAt(written.path)
      if (field && field.kind !== "group")
        return { key: written.key, negations, isEmpty: true }
    }
    return undefined
  }
  const conjuncts = (expression: ts.Expression): ts.Expression[] => {
    const node = unwrap(expression)
    return ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ? [...conjuncts(node.left), ...conjuncts(node.right)]
      : [node]
  }
  /** The kit hosts a guard output renders, by written fieldPath, also
   * through a const alias (`const copy = <Text .../>`). */
  const hostsIn = (output: ts.Node) => {
    const hosts: { path: string; key: string }[] = []
    const seen = new Set<ts.Node>()
    const collect = (child: ts.Node) => {
      if (
        ts.isIdentifier(child) &&
        !ts.isJsxAttribute(child.parent) &&
        !(ts.isPropertyAccessExpression(child.parent) && child.parent.name === child)
      ) {
        const alias = lookup(child.text, child)?.initializer
        if (alias && !seen.has(alias)) {
          seen.add(alias)
          visit(alias, collect)
        }
      }
      if (
        (!ts.isJsxSelfClosingElement(child) &&
          !ts.isJsxOpeningElement(child)) ||
        !KIT.has(kitName(child.tagName) ?? "")
      )
        return
      const attr = attribute(child, "fieldPath")
      const init = attr?.initializer
      const host =
        init && ts.isStringLiteral(init)
          ? { path: init.text, key: init.text }
          : writtenPath(attrExpression(attr), child)
      if (host) hosts.push(host)
    }
    visit(output, collect)
    return hosts
  }
  /** A guard may hide a field only on that field's own emptiness (or a list
   * holding it), or on exactly its declared `shownWith` siblings, each one a
   * `!fields.isEmpty(<sibling>)` operand of a conjunction that shows it. */
  const declaredGuard = (
    condition: ts.Expression,
    outputs: ts.Node[],
    shown: ts.Node | undefined
  ): boolean => {
    const checks = conjuncts(condition).map(emptiness)
    if (checks.some((check) => !check)) return false
    for (const output of outputs)
      for (const host of hostsIn(output)) {
        const siblings = checks.filter(
          (check) =>
            check!.key !== host.key &&
            !host.key.startsWith(`${check!.key}.`) &&
            !host.key.startsWith(`${check!.key}[`)
        )
        if (!siblings.length) continue
        const parent = host.key.slice(0, host.key.lastIndexOf("."))
        const field = definitionAt(host.path)
        const declared = new Set(
          ((field?.config as { shownWith?: readonly string[] } | undefined)
            ?.shownWith ?? []
          ).map((sibling) => `${parent}.${sibling}`)
        )
        if (
          output !== shown ||
          siblings.length !== declared.size ||
          new Set(siblings.map((check) => check!.key)).size !==
            siblings.length ||
          siblings.some(
            (check) =>
              !check!.isEmpty ||
              check!.negations !== 1 ||
              !declared.has(check!.key)
          )
        )
          return false
      }
    return true
  }
  /** Required fields a guard hides on their own emptiness. A required text,
   * rich text (not a title) or image keeps its place: the kit hides it on the
   * public page while empty and keeps it as a slot in the editor preview. */
  const requiredGuarded = (condition: ts.Expression, outputs: ts.Node[]) => {
    const keys = new Set(
      conjuncts(condition).flatMap((check) => {
        const found = emptiness(check)
        return found ? [found.key] : []
      })
    )
    return [
      ...new Set(
        outputs.flatMap(hostsIn).flatMap((host) => {
          const field = definitionAt(host.path)
          if (!field || !keys.has(host.key)) return []
          const slot =
            field.kind === "text" ||
            field.kind === "image" ||
            field.kind === "icon" ||
            (field.kind === "richText" &&
              resolveFieldContract(field.config).contract !== "title")
          return slot && !isOptionalField(field) && isRequiredField(descriptor, host.path)
            ? [host.path]
            : []
        })
      ),
    ]
  }
  // Match the complete JSX subtree of a link, as From code writes it. No alias inference:
  // each navigation expression has to be a direct read of the same pair.
  const navProps = ["href", "target", "rel", "download"]
  const propNames = (host: ts.JsxOpeningLikeElement) =>
    host.attributes.properties.flatMap(p => ts.isJsxAttribute(p) ? partProp(p) || p.name.getText(file) === partMark ? [] : p.name.getText(file) : "...").join(" ")
  // `open` and `name` of a native part, in their exact forms, with the index of the row around it and the block of the renderer.
  function partProp(attr: ts.JsxAttribute) {
    const form = attr.parent.parent.tagName.getText(file) === "details" ? partForm(attr.name.getText(file), attrExpression(attr)) : undefined
    const row = ts.findAncestor(attr, ts.isArrowFunction)
    return !!form && (!form.index || (!!row && lookup(form.index.text, form.index)?.index?.callback === row)) &&
      (!form.block || origin(form.block) === "")
  }
  /** The id of a chosen page is no text: a part of the site owner reads its own data with it. */
  const notPageId = (path: string) =>
    !inventory.some((field) => field.kind === "relation" && path === `${field.path}.pageId`)
  const holdsLinks = (tag: string) => containers.has(tag) || tag === "details"
  // A part of the site with only children, as in `<MoveCards><ul>…</ul></MoveCards>`: the markup in it stays
  // the markup of this renderer, so the way up to the row or the section goes through it.
  const onlyHolds = (host: ts.JsxOpeningLikeElement) =>
    (ts.isIdentifier(host.tagName) && !host.attributes.properties.length && !!lookup(host.tagName.text, host.tagName)?.sitePart) || isPastedPart(host)
  // A prop of such a part with a fixed value, or with one that counts the rows, as in value={`item-${index0 + 1}`}.
  const isFixed = (attr: ts.JsxAttribute) => {
    const value = attrExpression(attr)
    return !attr.initializer || ts.isStringLiteral(attr.initializer) || (!!value && (literalExpression(value) || (ts.isTemplateExpression(value) &&
      value.templateSpans.every(({ expression: one }) => ts.isBinaryExpression(one) && ts.isNumericLiteral(one.right) && ts.isIdentifier(one.left) && !!lookup(one.left.text, one.left)?.index))))
  }
  /** A part of the pasted section with its own plain props. What could hide or disable a link in it is none of these, and neither is `asChild`. */
  const isPastedPart = ({ tagName, attributes }: ts.JsxOpeningLikeElement, more: readonly string[] = []) => {
    const binding = ts.isIdentifier(tagName) ? lookup(tagName.text, tagName) : undefined
    return !!binding?.pastedPart && (!binding.siteButton || more.includes("href")) && attributes.properties.every((attr) => {
      if (!ts.isJsxAttribute(attr)) return false
      const name = attr.name.getText(file)
      return more.includes(name) || (name === "className" ? !!attr.initializer && ts.isStringLiteral(attr.initializer) : !isTagAttribute(name) && name !== "asChild" && isFixed(attr))
    })
  }
  const stringProp = (host: ts.JsxOpeningLikeElement, name: string) => {
    const value = attribute(host, name)?.initializer
    return value && ts.isStringLiteral(value) ? value.text : undefined
  }
  const resolvedLink = (expr: ts.Expression) => {
    if (!ts.isCallExpression(expr) || expr.questionDotToken || expr.typeArguments ||
        !ts.isIdentifier(expr.expression) || expr.expression.text !== "blockLinkAttrs" ||
        lookup(expr.expression.text, expr)?.component !== "blockLinkAttrs" ||
        expr.arguments.length !== 2) return
    const [field, ctx] = expr.arguments
    if (!ts.isIdentifier(ctx) || ctx.text !== "ctx" || origin(ctx) !== "@context" ||
        !ts.isPropertyAccessExpression(field) || field.questionDotToken ||
        !ts.isIdentifier(field.expression) || field.expression.text !== "primary" ||
        !/^link[1-9]\d*$/.test(field.name.text)) return
    const path = `primary.${field.name.text}`
    if (origin(field) === path) return path
  }
  // `own` names the field of the block, or of the row of the link, that a kit
  // host reads. A link holds its one label, and icon and text fields of its own
  // around it, each drawn once and in no other link. In a row, none sits in a list tag.
  const iconLinks = new Map<string, string>()
  const linkTexts = new Map<string, string>()
  function pairedContent(host: ts.JsxElement, link: string, own: (start: ts.JsxOpeningLikeElement) => string | undefined, row = false) {
    let labels = 0
    const icons = new Set<string>()
    function match(child: ts.JsxChild, drawing = false): boolean {
      if (!ts.isJsxElement(child) && !ts.isJsxSelfClosingElement(child)) return false
      const start = ts.isJsxElement(child) ? child.openingElement : child
      const tag = start.tagName.getText(file)
      if (!drawing && tag === "Text" && own(start) !== `${link.slice(link.lastIndexOf(".") + 1)}Label`) {
        const [name, props] = [own(start), jsxProps(start)]
        const path = `${link.slice(0, link.lastIndexOf(".") + 1)}${name}`
        const text = !!name && !!props && !/^link\d+Label$/.test(name) && ts.isJsxSelfClosingElement(child) && kitName(start.tagName) === "Text" &&
          definitionAt(path.replace(/\[\]/g, ".0"))?.kind === "text" && stringProp(start, "as") === "span" &&
          [...props].every(([prop, value]) => /^(?:as|className)$/.test(prop) ? ts.isStringLiteral(value)
            : prop === "fieldPath" || (/^(?:fields|ctx)$/.test(prop) && attrExpression(attribute(start, prop))?.getText(file) === prop))
        if (text) linkTexts.set(path, link)
        else if (factory) fail(`${link}: another text in a link must be a text field of the same ${row ? "row" : "block"} as the link, and no label`)
        return text
      }
      if (!drawing && tag === "Text") {
        labels++
        return ts.isJsxSelfClosingElement(child) && kitName(start.tagName) === "Text" &&
          // The block editor saves a size or a spacing on the label itself, and leaves an empty className
          // when it takes them away. No other class may stand there.
          propNames(start).replace(/ ?\bclassName\b/, "").trim() === "fields fieldPath ctx as" &&
          (!attribute(start, "className") || stringProp(start, "className") === "" || !!stringProp(start, "className")?.split(" ").every(isEditorClass)) &&
          own(start) === `${link.slice(link.lastIndexOf(".") + 1)}Label` &&
          stringProp(start, "as") === "span" && attrExpression(attribute(start, "fields"))?.getText(file) === "fields" &&
          attrExpression(attribute(start, "ctx"))?.getText(file) === "ctx"
      }
      if (!drawing && tag === "KitIcon") {
        const [name, props] = [own(start), jsxProps(start)]
        const path = `${link.slice(0, link.lastIndexOf(".") + 1)}${name}`
        const icon = !!name && !!props && !icons.has(name) && ts.isJsxSelfClosingElement(child) && kitName(start.tagName) === "KitIcon" &&
          definitionAt(path.replace(/\[\]/g, ".0"))?.kind === "icon" &&
          [...props].every(([prop, value]) => /^(?:place|(?:placeholderC|c)lassName)$/.test(prop) ? ts.isStringLiteral(value)
            : prop === "fieldPath" || (/^(?:fields|ctx)$/.test(prop) && attrExpression(attribute(start, prop))?.getText(file) === prop))
        if (icon) {
          icons.add(name)
          const first = iconLinks.get(path) ?? link
          iconLinks.set(path, first)
          if (factory && first !== link) fail(`${link}: ${path} is already the icon of ${first}; the icon of each link needs a field of its own`)
        } else if (factory) fail(`${link}: an icon in a link must be an icon field of the same ${row ? "row" : "block"} as the link, drawn once in it`)
        return icon
      }
      if (!drawing && isPastedPart(start)) return !ts.isJsxElement(child) || child.children.every(c => match(c))
      const svg = drawing || tag === "svg"
      if (drawing ? !shapes.has(tag) : !svg && (!linkWrappers.has(tag) || (row && listTags.has(tag)))) return false
      const seen = new Set<string>()
      for (const prop of start.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !prop.initializer || !ts.isStringLiteral(prop.initializer)) return false
        const name = prop.name.getText(file)
        if (seen.has(name) || (name !== "className" && name !== partMark &&
            !(svg ? drawingAttribute(name, prop.initializer.text) : wrapperAttribute.test(name)))) return false
        seen.add(name)
      }
      return ts.isJsxElement(child) ? child.children.length > 0 && child.children.every(c => match(c, svg))
        : tag !== "svg" && tag !== "g"
    }
    const right = host.children.every(c => match(c))
    if (factory && right && !labels && icons.size)
      fail(`${link}: a link that shows only an icon needs its label field beside the icon, in <span className="sr-only">`)
    const lost = icons.size > 0 && losesLinkName(host)
    if (factory && lost) fail(`${link}: ${losesNameMessage}`)
    return right && labels === 1 && !lost
  }
  // The four navigation reads of an anchor, `<read>?.<name>` each, with the
  // exact preview fallback on href. Returns the resolver calls in prop order.
  const navCalls = (node: ts.JsxOpeningLikeElement, fallbackRequired: boolean) => {
    if (!ts.isJsxOpeningElement(node)) return
    const style = stringProp(node, "className")
    if (node.tagName.getText(file) === "a" ? propNames(node) !== (style ? "className " : "") + navProps.join(" ") : !isPastedPart(node, navProps)) return
    const calls: ts.Expression[] = []
    for (const name of navProps) {
      let read = attrExpression(attribute(node, name))
      // Stored renderers and button switches still use the direct optional read.
      if (name === "href" && read && ts.isBinaryExpression(read)) {
        if (read.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken ||
            !ts.isParenthesizedExpression(read.right)) return
        const fallback = read.right.expression
        if (!ts.isConditionalExpression(fallback) ||
            fallback.condition.getText(file) !== "ctx.previewLinklessButtons" ||
            !ts.isStringLiteral(fallback.whenTrue) || fallback.whenTrue.text !== "#" ||
            fallback.whenFalse.getText(file) !== "void 0") return
        read = read.left
      } else if (name === "href" && fallbackRequired) return
      if (!read || !ts.isPropertyAccessExpression(read) || !read.questionDotToken || read.name.text !== name) return
      calls.push(read.expression)
    }
    return calls
  }
  const anchorLink = (node: ts.JsxOpeningLikeElement) => {
    let path: string | undefined
    for (const call of navCalls(node, false) ?? []) {
      const current = resolvedLink(call)
      if (!current || (path && path !== current)) return
      path = current
    }
    if (path && inventory.some(row => row.path === path && row.kind === "link" && row.status === "structural") &&
        definitionAt(path)?.config.pairsWith === path.slice("primary.".length) + "Label" &&
        definitionAt(path + "Label")?.kind === "text" &&
        pairedContent(node.parent as ts.JsxElement, path, start => /^primary\.([\w$]+)$/.exec(stringProp(start, "fieldPath") ?? "")?.[1]))
      return path
  }
  type RowMap = { list: string; depth: number; names: string; row?: Binding; indexes: (Binding | undefined)[] }
  // The row around `child`: literal wrappers and parts up to its `li`, and no other list tag.
  const rowAround = (child: ts.Node): RowMap | undefined => {
    let li = child.parent
    while (ts.isJsxElement(li) && li.openingElement.tagName.getText(file) !== "li" && !attribute(li.openingElement, "key")) {
      const host = li.openingElement
      const tag = host.tagName.getText(file)
      const props = stringProp(host, "className") ? ["className"] : []
      if (tag === "nav" && stringProp(host, "aria-label") !== undefined) props.push("aria-label")
      if (!onlyHolds(host) && (!holdsLinks(tag) || listTags.has(tag) || propNames(host) !== props.join(" "))) return
      li = li.parent
    }
    return rowMap(li)
  }
  // One map level. The exact guarded map of a declared list of groups, as the
  // sole expression child of an admitted ul or ol, whose callback body is this
  // keyed `li`. The list is the block's own, in the content section, or a list
  // of the row directly around it. Then the names are the scaffold's at each
  // depth, so that no name of an inner row can stand for an outer one.
  const rowMap = (li: ts.Node): RowMap | undefined => {
    if (!ts.isJsxElement(li)) return
    const host = li.openingElement
    // A part of a pasted section can be the row, or the list: then the other one is a part too, or a div.
    const partRow = isPastedPart(host, ["key"])
    if (!partRow && (!/^(?:li|div)$/.test(host.tagName.getText(file)) || propNames(host) !== (stringProp(host, "className") !== undefined ? "key className" : "key"))) return
    const body = li.parent
    const callback = body.parent
    if (!ts.isParenthesizedExpression(body) || !ts.isArrowFunction(callback) || callback.body !== body ||
        callback.modifiers || callback.typeParameters || callback.type || callback.parameters.length !== 2 ||
        callback.parameters.some(p => !ts.isIdentifier(p.name) || p.dotDotDotToken || p.questionToken ||
          p.type || p.initializer || p.modifiers)) return
    const call = callback.parent
    if (!ts.isCallExpression(call) || call.questionDotToken || call.typeArguments || call.arguments.length !== 1 ||
        !ts.isPropertyAccessExpression(call.expression) || call.expression.questionDotToken ||
        call.expression.name.text !== "map") return
    const guard = call.parent
    const check = ts.isBinaryExpression(guard) ? guard.left : undefined
    if (!ts.isBinaryExpression(guard) || guard.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken ||
        guard.right !== call || !check || !ts.isCallExpression(check) || check.questionDotToken || check.typeArguments ||
        check.expression.getText(file) !== "Array.isArray" || lookup("Array", check) || check.arguments.length !== 1) return
    const holder = guard.parent
    const owner = holder.parent
    if (!ts.isJsxExpression(holder) || holder.dotDotDotToken || !ts.isJsxElement(owner)) return
    const tag = owner.openingElement.tagName.getText(file)
    const partList = isPastedPart(owner.openingElement)
    if (!partList && host.tagName.getText(file) === "div") return
    if ((!partList && ((tag !== "ul" && tag !== "ol" && !(partRow && tag === "div")) || propNames(owner.openingElement) !== [
      ...stringProp(owner.openingElement, "className") !== undefined ? ["className"] : [],
      ...stringProp(owner.openingElement, "role") === "list" ? ["role"] : []].join(" "))) ||
        owner.children.some(child => child !== holder && !(ts.isJsxText(child) && !child.text.trim()))) return
    const outer = inSection(owner) ? undefined : rowAround(owner)
    if (!outer && !inSection(owner)) return
    const depth = outer ? outer.depth + 1 : 0
    const names = callback.parameters.map(p => p.name.getText(file)).join(" ")
    if (attrExpression(attribute(host, "key"))?.getText(file) !== fromCodeRowKey.replace(/\b(item|index)0\b/g, `$1${depth}`) ||
        (outer && (names !== `item${depth} index${depth}` || outer.names !== `item${depth - 1} index${depth - 1}`))) return
    // The map and its guard read the same list, directly from the row around them.
    const receiver = call.expression.expression
    const from = outer ? `item${depth - 1}` : "primary"
    const read = receiver.getText(file)
    const list = `${outer ? `${outer.list}[]` : from}.${read.slice(from.length + 1)}`
    if (!read.startsWith(`${from}.`) || !/^\w+$/.test(read.slice(from.length + 1)) || origin(receiver) !== list ||
        check.arguments[0]!.getText(file) !== read || origin(check.arguments[0]) !== list ||
        definitionAt(`${list}.0`.replace(/\[\]/g, ".0"))?.kind !== "group") return
    // The row and index bindings, compared by lexical identity.
    const bindings = environments.get(callback)!.bindings
    const [row, index] = callback.parameters.map(p => bindings.get((p.name as ts.Identifier).text))
    return { list, depth, names, row, indexes: [...outer?.indexes ?? [], index] }
  }
  // A row anchor: literal wrappers up to its row, the four navigation reads of
  // one `blockLinkAttrs(<row>.linkM, ctx)`, and one Text label at the exact
  // sibling path, with the index of each row around it at its own place. Its
  // icons are fields of the same row, read in the same way.
  // Returns the structural pattern, `primary.L[].linkM` or `primary.L[].K[].linkM`.
  const rowAnchor = (node: ts.JsxOpeningLikeElement) => {
    const calls = navCalls(node, true)
    const map = calls && rowAround(linkBox(node.parent))
    if (!map) return
    let link: string | undefined
    for (const call of calls) {
      if (!ts.isCallExpression(call) || call.questionDotToken || call.typeArguments ||
          !ts.isIdentifier(call.expression) || call.expression.text !== "blockLinkAttrs" ||
          lookup("blockLinkAttrs", call)?.component !== "blockLinkAttrs" || call.arguments.length !== 2) return
      const [field, ctx] = call.arguments
      if (!ts.isIdentifier(ctx) || ctx.text !== "ctx" || origin(ctx) !== "@context" ||
          !ts.isPropertyAccessExpression(field) || field.questionDotToken || !ts.isIdentifier(field.expression) ||
          !map.row || lookup(field.expression.text, field) !== map.row || !/^link[1-9]\d*$/.test(field.name.text) ||
          (link && link !== field.name.text)) return
      link = field.name.text
    }
    const pattern = `${map.list}[].${link}`
    if (!link || !inventory.some(row => row.path === pattern && row.kind === "link" && row.status === "structural") ||
        definitionAt(pattern.replace(/\[\]/g, ".0"))?.config.pairsWith !== `${link}Label` ||
        definitionAt(`${pattern}Label`.replace(/\[\]/g, ".0"))?.kind !== "text") return
    const own = (start: ts.JsxOpeningLikeElement) => {
      const path = attrExpression(attribute(start, "fieldPath"))
      const parts = map.list.split("[]")
      if (!path || !ts.isTemplateExpression(path) || path.templateSpans.length !== map.indexes.length || path.head.text !== `${parts[0]}[` ||
          !path.templateSpans.every(({ expression, literal }, i) => {
            const index = map.indexes[i]
            return ts.isIdentifier(expression) && !!index && lookup(expression.text, expression) === index &&
              (ts.isTemplateTail(literal) || literal.text === `]${parts[i + 1]}[`)
          })) return
      return /^\]\.([\w$]+)$/.exec(path.templateSpans.at(-1)!.literal.text)?.[1]
    }
    if (pairedContent(node.parent as ts.JsxElement, pattern, own, true)) return pattern
  }
  // Every wrapper through the content section has one literal
  // shape, or is a part with only children. A JSX expression (including a guard) interrupts this chain.
  function inSection(child: ts.Node) {
    if (!ts.isJsxElement(child.parent)) return false
    let root = child.parent
    for (;;) {
      const host = root.openingElement
      const tag = host.tagName.getText(file)
      const props = stringProp(host, "className") ? ["className"] : []
      if (tag === "nav" && stringProp(host, "aria-label") !== undefined) props.push("aria-label")
      // A block made from a pasted section keeps role="list" of a list.
      if ((tag === "ul" || tag === "ol") && stringProp(host, "role") === "list") props.push("role")
      if (!onlyHolds(host) && (!holdsLinks(tag) || propNames(host) !== props.join(" "))) return false
      if (!ts.isJsxElement(root.parent)) break
      root = root.parent
    }
    const init = root.parent
    if (root.openingElement.tagName.getText(file) !== "section" || !ts.isParenthesizedExpression(init) ||
        !ts.isVariableDeclaration(init.parent) || init.parent.name.getText(file) !== "content") return false
    const statement = init.parent.parent.parent
    return ts.isVariableStatement(statement) && ts.isBlock(statement.parent) &&
      ts.isFunctionDeclaration(statement.parent.parent) && statement.parent.parent.parent === file
  }
  // The button of the site may stand directly round a link, as in `<Button asChild><a …/></Button>`: it gives its look
  // to its only child and draws no tag of its own. Another component may ignore asChild, and the link would lose its
  // address. Returns the node from which the way up to the section starts.
  const linkBox = (link: ts.Node) => {
    const button = link.parent
    if (!ts.isJsxElement(button) || !ts.isIdentifier(button.openingElement.tagName)) return link
    const { tagName, attributes } = button.openingElement
    const binding = lookup(tagName.text, tagName)
    const fixed = (attr: ts.JsxAttributeLike) => {
      if (binding?.pastedPart && ts.isJsxAttribute(attr) && !["className", "asChild"].includes(attr.name.getText(file))) return !isTagAttribute(attr.name.getText(file)) && isFixed(attr)
      // The button hands any other property on to the link, and `inert` for one would make it dead.
      if (!ts.isJsxAttribute(attr) || !["variant", "size", "className", "asChild"].includes(attr.name.getText(file))) return false
      if (!attr.initializer || attr.name.getText(file) === "asChild") return !attr.initializer
      const value = attrExpression(attr)
      return ts.isStringLiteral(attr.initializer) || (!!value && literalExpression(value))
    }
    // Slot refuses a second child, and React keeps a space on the line of the link as one.
    return (binding?.siteButton || binding?.pastedPart) && attribute(button.openingElement, "asChild") &&
      attributes.properties.every(fixed) &&
      button.children.every(child => child === link || (ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces)) ? button : link
  }
  const hostsByPath = new Map<string, ts.Node[]>()
  function recordHost(path: string, host: ts.Node) {
    const hosts = hostsByPath.get(path)
    if (hosts) hosts.push(host)
    else hostsByPath.set(path, [host])
  }
  const buttonSwitch = (node: ts.ConditionalExpression) => {
    if (!ts.isJsxExpression(node.parent) || !inSection(node.parent)) return false
    const path = resolvedLink(node.condition)
    const { whenTrue: a, whenFalse: button } = node
    if (!path || !ts.isJsxElement(a) || !ts.isJsxElement(button) || anchorLink(a.openingElement) !== path) return false
    const fallback = button.openingElement
    const style = stringProp(a.openingElement, "className")
    return fallback.tagName.getText(file) === "button" &&
      propNames(fallback) === (style ? "type className" : "type") && stringProp(fallback, "type") === "button" &&
      stringProp(fallback, "className") === style && a.children.length === button.children.length &&
      a.children.every((child, i) => child.getText(file) === button.children[i].getText(file)) && path
  }
  const guardAt = (node: ts.Node) => {
    let condition: ts.Expression
    let outputs: ts.Node[]
    let navigation = false
    let shown: ts.Node | undefined
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
      ].includes(node.operatorToken.kind) &&
      containsJsx(node.right)
    ) {
      condition = node.left
      outputs = [node.right]
      if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
        shown = node.right
      const check = unwrap(condition)
      const output = unwrap(node.right)
      if (
        node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        ts.isCallExpression(check) &&
        check.expression.getText(file) === "Array.isArray" &&
        check.arguments.length === 1 &&
        ts.isCallExpression(output) &&
        ts.isPropertyAccessExpression(output.expression) &&
        output.expression.name.text === "map"
      ) {
        const checked = origin(check.arguments[0])
        const mapped = origin(output.expression.expression)
        navigation =
          checked !== undefined &&
          checked === mapped &&
          definitionAt(checked.replace(/\[\]/g, "[0]"))?.kind === "list"
      }
    } else if (ts.isConditionalExpression(node) && containsJsx(node)) {
      navigation = !!buttonSwitch(node)
      condition = node.condition
      outputs = [node.whenTrue, node.whenFalse]
      shown = node.whenTrue
    } else return
    return {
      condition,
      outputs,
      navigation,
      supported: navigation || declaredGuard(condition, outputs, shown),
    }
  }
  const checkOutput = (expression: ts.Expression) => {
    const paths = outputProvenance(expression, true)
    if (
      paths.some((path) => {
        const pattern = coveragePattern(path)
        const ancestorOf = (ancestor: string, descendant: string) =>
          descendant.startsWith(`${ancestor}.`) ||
          descendant.startsWith(`${ancestor}[`)
        return (
          path === "" ||
          inventory.some(
            (entry) =>
              entry.status === "bound" &&
              (entry.path === pattern ||
                ancestorOf(pattern, entry.path) ||
                ancestorOf(entry.path, pattern))
          )
        )
      })
    )
      fail(
        `raw visible interpolation ${expression.getText(file)}; use a descriptor-bound kit host`
      )
  }
  visit(file, (node) => {
    if (
      !ts.isFunctionDeclaration(node) ||
      !node.body ||
      !node.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
      )
    )
      return
    const returned = (child: ts.Node) => {
      if (ts.isFunctionLike(child)) return
      if (ts.isReturnStatement(child)) {
        if (child.expression) checkOutput(child.expression)
        return
      }
      ts.forEachChild(child, returned)
    }
    returned(node.body)
  })
  // The manual profile shares the parser, lexical syntax references and output
  // precedence above with the binding guard. These two syntax refusals mirror
  // react/jsx-props-no-spreading (explicitSpread=enforce) and no-children-prop;
  // importing ESLint's whole execution pipeline into persistence is unnecessary.
  const structural =
    /^(?:key|id|htmlFor|className|role|tabIndex|hidden|dir|lang|href|download|target|rel|aria-[\w-]+|data-[\w-]+)$/
  const props: Record<string, readonly string[]> = {
    Text: ["fields", "fieldPath", "ctx", "as"],
    RichText: ["fields", "fieldPath", "ctx", "as", "host"],
    KitImage: [
      "width",
      "height",
      "placeholderSize",
      "placeholderNaturalSize",
      "fields",
      "fieldPath",
      "ctx",
      "altFallback",
      "decorative",
      "fill",
      "frame",
      "bleed",
      "priority",
      "sizes",
    ],
    KitIcon: ["fields", "fieldPath", "ctx", "place", "placeholderClassName", "ratio"],
    Buttons: ["fields", "fieldPath", "ctx", "onBrand", "buttonClassName"],
    KitForm: ["fields", "ctx", "sentPath", "aria-label", "aria-labelledby"],
    KitInput: ["fields", "ctx", "name", "option", "rows"],
    Accordion: ["rows", "label"],
    Link: [],
    Decoration: [],
    BlockIcon: ["name"],
    RichTextContent: ["value", "fieldPath", "ctx", "profile", "as"],
    BlockImage: [
      "image",
      "fieldPath",
      "ctx",
      "altFallback",
      "decorative",
      "fill",
      "frame",
      "bleed",
      "priority",
      "sizes",
    ],
    BlockButtons: ["items", "fieldPath", "ctx", "onBrand"],
    ContactFormClient: ["locale", "copy", "slots", "thankYouMessage", "heading", "preview", "labelledBy", "publicPath", "blockKey", "statusOnly"],
  }
  // The icon's place is the block's own design, written in its code as one of
  // these string literals. Left and right also fix the order inside the line:
  // the icon sits before (left) or after (right) the text of the same parent
  // element. `pasted` keeps the pasted place.
  const ICON_PLACES = ["left", "right", "tile", "pasted"]
  const textHostIn = (node: ts.Node): boolean => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const helperName = kitName(node.tagName)
      if (helperName && ["Text", "RichText"].includes(helperName))
        return true
      if (ts.isIdentifier(node.tagName) && /^(?:h[1-6]|p)$/.test(node.tagName.text))
        return true
    }
    return ts.forEachChild(node, textHostIn) === true
  }
  const checkIconPlace = (node: ts.JsxOpeningLikeElement, path: string) => {
    const attr = attribute(node, "place")
    const value = attr?.initializer
      ? ts.isStringLiteral(attr.initializer)
        ? attr.initializer.text
        : ts.isJsxExpression(attr.initializer) && attr.initializer.expression
          ? (() => {
              const inner = unwrap(attr.initializer.expression)
              return ts.isStringLiteral(inner) ? inner.text : undefined
            })()
          : undefined
      : undefined
    if (!attr) {
      fail(
        `${path}: KitIcon needs place="left", place="right" or place="tile". To fix: add place to the icon, read from the design: icon before the heading text in the same line = left; after it = right; alone above the heading = tile`
      )
      return
    }
    if (value === undefined || !ICON_PLACES.includes(value)) {
      fail(
        `${path}: KitIcon place must be one of the literal strings "left", "right", "tile" or "pasted", not a computed or other value`
      )
      return
    }
    if (value === "tile" || value === "pasted") return
    // Left/right: the icon and its text share one parent element, in order.
    let child: ts.Node = ts.isJsxOpeningElement(node) ? node.parent : node
    while (
      child.parent &&
      !ts.isJsxElement(child.parent) &&
      !ts.isJsxFragment(child.parent)
    )
      child = child.parent
    const parent = child.parent
    if (!parent || !(ts.isJsxElement(parent) || ts.isJsxFragment(parent))) {
      fail(
        `${path}: KitIcon place="${value}" must sit in the same element as its heading or text`
      )
      return
    }
    const siblings = parent.children
    const at = siblings.indexOf(child as ts.JsxChild)
    const others = value === "left" ? siblings.slice(at + 1) : siblings.slice(0, at)
    if (!others.some(textHostIn))
      fail(
        `${path}: KitIcon place="${value}" must come ${value === "left" ? "before" : "after"} its heading or text inside the same parent element. To fix: put the icon ${value === "left" ? "before" : "after"} the heading text in that element, or use place="tile" for an icon above the heading`
      )
  }
  const literal = literalExpression
  // Accordion is the one reviewed seam with nested ReactNode slots. Metadata
  // remains data; title/answer use the same output boundary as normal JSX.
  const checkRows = (
    expression: ts.Expression,
    seen = new Set<ts.Expression>()
  ): void => {
    const node = unwrap(expression)
    if (seen.has(node)) {
      fail("unsupported renderer output Accordion.rows alias")
      return
    }
    const next = new Set(seen).add(node)
    if (ts.isIdentifier(node)) {
      const initializer = lookup(node.text, node)?.initializer
      if (initializer) {
        checkRows(initializer, next)
        return
      }
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const row of node.elements) checkRows(row, next)
      return
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "map"
    ) {
      const callback = node.arguments[0]
      if (
        callback &&
        (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
      ) {
        if (!ts.isBlock(callback.body)) checkRows(callback.body, next)
        else {
          const returned = (child: ts.Node) => {
            if (ts.isFunctionLike(child)) return
            if (ts.isReturnStatement(child)) {
              if (child.expression) checkRows(child.expression, next)
              return
            }
            ts.forEachChild(child, returned)
          }
          returned(callback.body)
        }
        return
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (
          !ts.isPropertyAssignment(prop) ||
          !["key", "headingLevel", "title", "answer"].includes(
            prop.name.getText(file)
          )
        ) {
          fail("unsupported renderer output Accordion row property")
          continue
        }
        if (["title", "answer"].includes(prop.name.getText(file)))
          checkOutput(prop.initializer)
      }
      return
    }
    fail("unsupported renderer output Accordion.rows")
  }
  visit(file, (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file)
      const native = ts.isIdentifier(node.tagName) && /^[a-z]/.test(tag)
      const owner = ts.isPropertyAccessExpression(node.tagName) ? node.tagName.expression : undefined
      const siteComponent = lookup((owner ?? node.tagName).getText(file), node)?.component === SITE_COMPONENT
      const component =
        kitName(node.tagName) ??
        (ts.isIdentifier(node.tagName)
          ? lookup(tag, node)?.component
          : undefined)
      if (!native && !siteComponent && (!component || !props[component]))
        fail(`unsupported renderer output component <${tag}>`)
      const clientSpreads = new Set<ts.JsxSpreadAttribute>()
      if (component === "ContactFormClient") {
        // Only a local const object with explicit, unchanged presentation inputs
        // may be spread. Unknown objects and duplicate/overriding keys refuse.
        const delegated = ["copy", "slots", "thankYouMessage", "preview", "labelledBy", "publicPath", "blockKey"]
        const inputs = new Map<string, ts.Expression | undefined>()
        const addInput = (name: string, expression: ts.Expression | undefined) => {
          if (inputs.has(name)) fail(`ContactFormClient duplicate input ${name}`)
          inputs.set(name, expression)
        }
        for (const attr of node.attributes.properties) {
          if (ts.isJsxAttribute(attr)) addInput(attr.name.getText(file), attrExpression(attr))
          else {
            const expression = unwrap(attr.expression)
            const initializer = ts.isIdentifier(expression) ? lookup(expression.text, expression)?.initializer : undefined
            const object = initializer ? unwrap(initializer) : undefined
            if (!object || !ts.isObjectLiteralExpression(object)) continue
            if (!object.properties.every(prop =>
              (ts.isShorthandPropertyAssignment(prop) || ts.isPropertyAssignment(prop)) &&
              ["locale", ...delegated].includes(prop.name.getText(file))
            )) continue
            clientSpreads.add(attr)
            for (const prop of object.properties) {
              if (ts.isShorthandPropertyAssignment(prop)) addInput(prop.name.text, prop.name)
              else if (ts.isPropertyAssignment(prop)) addInput(prop.name.getText(file), prop.initializer)
            }
          }
        }
        if (attribute(node, "statusOnly")?.initializer)
          fail("ContactFormClient statusOnly must be a static receiver marker")
        const valid = delegated.every(name => origin(inputs.get(name)) === `@contact-presentation.${name}`)
        if (!valid) fail("ContactFormClient must receive the unchanged contactFormPresentation(block, ctx) result")
        else {
          for (const path of CONTACT_TEXT_PATHS) {
            if (inventory.find((entry) => entry.path === path)?.kind !== "text")
              fail(`${path}: contact engine requires a text descriptor`)
            else bound.add(path)
          }
        }
        const heading = inputs.get("heading")
        if (heading) checkOutput(heading)
      }
      for (const attr of node.attributes.properties) {
        if (ts.isJsxSpreadAttribute(attr)) {
          if (clientSpreads.has(attr)) continue
          fail(`unsupported renderer output JSX props spread on <${tag}>`)
          continue
        }
        const name = attr.name.getText(file)
        if (name === "children" || name === "dangerouslySetInnerHTML")
          fail(
            `unsupported renderer output ${tag}.${name}; use nested JSX and kit hosts`
          )
        const expression = attrExpression(attr)
        if (component === "Accordion" && name === "rows" && expression)
          checkRows(expression)
        const compatibilityOutput =
          (component === "RichTextContent" && name === "value") ||
          (component === "BlockImage" && name === "image") ||
          (component === "BlockButtons" && name === "items")
        if (compatibilityOutput && expression && !literal(expression)) {
          const path = origin(expression)
          const pattern = path === undefined ? undefined : coveragePattern(path)
          const fields =
            pattern === undefined
              ? []
              : inventory.filter(
                  (field) =>
                    field.path === pattern ||
                    field.path.startsWith(`${pattern}.`) ||
                    field.path.startsWith(`${pattern}[`)
                )
          const pending = COVERAGE_MIGRATION_PENDING.find(
            (entry) =>
              entry.type === type && entry.sourceTarget === sourceTarget
          )
          if (
            !fields.length ||
            fields.some(
              (field) =>
                field.status !== "structural" &&
                field.status !== "legacy" &&
                field.status !== "unsupported" &&
                !pending?.paths.some((path) => path === field.path)
            )
          )
            fail(
              `unsupported renderer output compatibility ${tag}.${name}; use a kit host or an exact inventoried legacy seam`
            )
        }
        if (
          ["as", "host"].includes(name) &&
          component &&
          expression &&
          !literal(expression)
        )
          fail(`unsupported renderer output dynamic host ${tag}.${name}`)
        const frameValue = expression ? unwrap(expression) : attr.initializer
        const invalidFrame =
          name === "frame" &&
          (component === "KitImage" || component === "BlockImage") &&
          (!frameValue ||
            !(
              ts.isStringLiteral(frameValue) ||
              ts.isNoSubstitutionTemplateLiteral(frameValue)
            ) ||
            !["aspect", "cover"].includes(frameValue.text))
        if (
          native
            ? expression && !literal(expression) && !structural.test(name) && !partProp(attr)
            : siteComponent
              ? expression && !structural.test(name) && outputProvenance(expression).some(notPageId)
              : component &&
                !structural.test(name) &&
                (!props[component]?.includes(name) || invalidFrame)
        )
          fail(`unsupported renderer output prop ${tag}.${name}`)
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      (provenance(node.left).length || origin(node.left)?.startsWith("@"))
    )
      fail(
        `mutated authored binding ${node.left.getText(file)} is outside the finite renderer seam`
      )
    const guard = factory ? guardAt(node) : undefined
    if (
      edits &&
      guard &&
      !guard.navigation &&
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      !containsJsx(guard.condition)
    ) {
      const required = new Set(requiredGuarded(guard.condition, guard.outputs))
      const hosts = guard.outputs.flatMap(hostsIn)
      const keys = new Set(
        hosts
          .filter((host) => required.has(host.path))
          .map((host) => host.key)
      )
      const operands = conjuncts(guard.condition)
      const kept = operands.filter((operand) => {
        const check = emptiness(operand)
        // Removing a shared guard would also change when other fields render.
        return !(check && check.negations === (check.isEmpty ? 1 : 0) && keys.has(check.key) &&
          hosts.every((host) => host.key === check.key))
      })
      if (kept.length !== operands.length)
        edits.push(kept.length ? {
          start: guard.condition.getStart(file),
          end: guard.condition.getEnd(),
          text: kept.map((operand) => `(${operand.getText(file)})`).join(" && "),
        } : {
          start: node.getStart(file),
          end: node.right.getStart(file),
          text: "",
        })
    }
    if (guard && !guard.navigation)
      for (const path of requiredGuarded(guard.condition, guard.outputs))
        fail(
          `required field ${path} is hidden by ${guard.condition.getText(file)}. To fix: remove that condition: a required field keeps its place, and the kit already hides it on the public page while it is empty`
        )
    if (guard && !guard.supported) {
      const guarded = [...new Set(guard.outputs.flatMap(hostsIn).map((host) => host.path))]
      fail(
        `undeclared conditional branch ${guard.condition.getText(file)} around ${guarded.length ? guarded.join(", ") : "this output"}. To fix: guard each field only on its own emptiness (\`!fields.isEmpty("<field>")\`), or, for a text field that shows only when other fields are filled, list those fields in that field's shownWith in the block definition and guard on exactly them`
      )
    }
    // Nesting is refused whether or not each guard alone is declared.
    if (guard && !guard.navigation) {
      let ancestor: ts.Node | undefined = node.parent
      while (ancestor) {
        const parent = guardAt(ancestor)
        if (
          parent &&
          !parent.navigation &&
          parent.outputs.some((output) => isAncestor(output, node))
        ) {
          fail(
            `nested content guards are outside the finite factory matrix: ${guard.condition.getText(file)} sits inside another guard. To fix: give each field one guard of its own, side by side, not one guard inside another`
          )
          break
        }
        ancestor = ancestor.parent
      }
    }
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      !ts.isJsxAttribute(node.parent)
    ) {
      if (node.dotDotDotToken)
        fail("unsupported renderer output JSX child spread")
      checkOutput(node.expression)
    }
    if (!ts.isJsxSelfClosingElement(node) && !ts.isJsxOpeningElement(node))
      return
    const helper = kitName(node.tagName)
    if (descriptor.inputs && /^(?:input|textarea|select|form)$/.test(node.tagName.getText(file)))
      fail(`<${node.tagName.getText(file)}> is not one of the inputs of this block. To fix: ${node.tagName.getText(file) === "form" ? "draw the form with <KitForm fields={fields} ctx={ctx}>" : "name it in inputs and draw it with <KitInput fields={fields} ctx={ctx} name=\"…\" />"}`)
    if (descriptor.inputs) {
      // A button without a type sends too, also the one of the site.
      const type = attribute(node, "type")?.initializer
      if (type && ts.isStringLiteral(type) ? type.text === "submit" : /^button$/i.test(node.tagName.getText(file))) sendButtons.push(node)
    }
    if (helper === "KitForm" || helper === "KitInput") {
      if (origin(attrExpression(attribute(node, "fields"))) !== "@fields")
        fail(`${helper}: wrong binding source; fields must originate in bindBlockFields(${descriptorName}, block)`)
      if (origin(attrExpression(attribute(node, "ctx"))) !== "@context")
        fail(`${helper}: ctx must carry the renderer context; write ctx={ctx}`)
      if (helper === "KitForm") { forms.push(node.parent); const sent = stringProp(node, "sentPath"); if (sent) bound.add(sent); return }
      const given = attribute(node, "name")?.initializer, name = given && ts.isStringLiteral(given) ? given.text : undefined
      if (name === undefined) { fail("KitInput needs the name of one input as a plain text, such as name=\"email\""); return }
      if (!Object.hasOwn(descriptor.inputs ?? {}, name))
        fail(`the input "${name}" is drawn, but inputs in descriptor.ts does not name it. To fix: add it there, or remove the drawing`)
      const input = descriptor.inputs?.[name], options = optionsOf(input)
      const part = attribute(node, "option"), option = part?.initializer && ts.isStringLiteral(part.initializer) ? part.initializer.text : undefined
      if (part) {
        const own = drawnOptions.get(name) ?? new Map<string, ts.Node>()
        if (option === undefined) fail("the option of KitInput is a plain text, such as option=\"yes\"")
        else if (input && !options.includes(option))
          fail(`the option "${option}" of the input "${name}" is drawn, but inputs in descriptor.ts does not name it. To fix: add it to its options there, or remove the drawing`)
        else if (own.has(option)) fail(`the option "${option}" of the input "${name}" is drawn more than once; a choice has each option once`)
        else own.set(option, node)
        drawnOptions.set(name, own)
        return
      }
      if (drawnInputs.has(name)) fail(`the input "${name}" is drawn more than once; a form has each input once`)
      drawnInputs.set(name, node)
      // A list draws its first line and the words of its options itself. Round buttons, each option stands with its own words.
      if (ts.isJsxSelfClosingElement(node)) [`${name}Placeholder`, ...(input?.kind === "choice" ? options : []).map((option) => optionText(name, option))].forEach((text) => bound.add(`primary.${text}`))
      else if (input && !options.length) fail(`the input "${name}" holds other parts, and only the buttons or the boxes of a choice stand in one. To fix: write <KitInput fields={fields} ctx={ctx} name="${name}" />`)
      return
    }
    if (!helper || !KIT.has(helper)) {
      const parent = node.parent.parent
      const isLink = node.tagName.getText(file) === "a" || (!!attribute(node, "href") && isPastedPart(node, navProps))
      const link = ts.isJsxOpeningElement(node) && isLink &&
        (ts.isConditionalExpression(parent) ? buttonSwitch(parent) : (inSection(linkBox(node.parent)) && anchorLink(node)) || rowAnchor(node))
      if (link) recordHost(link, ts.isConditionalExpression(parent) ? parent : node.parent)
      if (factory) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr)) continue
          const expr = attrExpression(attr)
          const name = attr.name.getText(file)
          // Destructuring can erase provenance. Unknown navigation is never
          // evidence of a literal or of a correctly paired destination.
          const navigation = isLink && navProps.includes(name)
          if (
            expr &&
            (navigation ? !link && !literal(expr) : provenance(expr).some(notPageId)) &&
            !/^(key|aria-|className)/.test(name) && !partProp(attr)
          )
            fail(
              `authored value passed to unqualified ${node.tagName.getText(file)}.${attr.name.getText(file)}; use a kit host`
            )
        }
      }
      return
    }
    const path = pathAt(node)
    if (!path) {
      fail(
        `${helper} has a missing or unresolved fieldPath (use the enclosing map index)`
      )
      return
    }
    const pattern = coveragePattern(path)
    const field = definitionAt(path)
    if (
      !field ||
      field.kind !== KIT.get(helper) ||
      (helper === "Buttons" && !isButtonDefinition(field))
    ) {
      fail(`${path}: ${helper} has the wrong descriptor path/kind`)
      return
    }
    if (origin(attrExpression(attribute(node, "fields"))) !== "@fields")
      fail(
        `${path}: wrong binding source; fields must originate in bindBlockFields(${descriptorName}, block)`
      )
    if (origin(attrExpression(attribute(node, "ctx"))) !== "@context")
      fail(`${path}: ctx must carry the renderer context`)
    if (node.attributes.properties.some(ts.isJsxSpreadAttribute))
      fail(`${path}: spread kit props have an unresolved binding origin`)
    if (helper === "KitIcon") checkIconPlace(node, path)
    // A fixed row inside a map is a copied-index-zero defect even if another
    // fixture happens to carry the same value.
    for (const { list, callback } of maps.values()) {
      if (
        isAncestor(callback, node) &&
        coveragePattern(path).startsWith(`${list}[]`) &&
        !pathIndexes.get(node)?.has(callback)
      )
        fail(`${path}: repeated host must use the enclosing row index`)
    }
    // Normalized: a row label written with a fixed index counts as a copy too.
    if (helper === "Text") recordHost(pattern, node)
    drawnTexts.set(pattern, node)
    if (helper === "Buttons") {
      bound.add(`${pattern}[].label`)
      buttonHosts.add(pattern)
    } else bound.add(pattern)
  })
  for (const name of Object.keys(descriptor.inputs ?? {})) {
    const drawn = drawnInputs.get(name)
    const round = descriptor.inputs![name]!.kind === "multipleChoice" ? `>, round one <KitInput … option="…" /> for each option` : " />"
    if (!drawn) fail(`the input "${name}" is in inputs, but the block does not draw it. To fix: draw it with <KitInput fields={fields} ctx={ctx} name="${name}"${round}, or remove it from inputs`)
    else if (!forms.some((form) => isAncestor(form, drawn))) fail(`the input "${name}" stands outside the form. To fix: put it inside <KitForm fields={fields} ctx={ctx}>`)
    const input = descriptor.inputs![name]!, buttons = drawnOptions.get(name), isList = !!drawn && ts.isJsxSelfClosingElement(drawn)
    if (!drawn || !optionsOf(input).length || (isList && !buttons && input.kind === "choice")) continue
    if (isList) { fail(input.kind === "choice" ? `the choice "${name}" is drawn as a list and as buttons. To fix: remove one of the two` : `the multiple choice "${name}" is drawn without its boxes. To fix: write <KitInput fields={fields} ctx={ctx} name="${name}"> round one <KitInput … option="…" /> for each option`); continue }
    for (const option of optionsOf(input)) {
      const button = buttons?.get(option)
      if (!button) fail(`the option "${option}" of the input "${name}" is in inputs, but the block does not draw it. To fix: draw <KitInput fields={fields} ctx={ctx} name="${name}" option="${option}" /> with its words, or remove it from options`)
      else if (!isAncestor(drawn.parent, button)) fail(`the option "${option}" stands outside "${name}". To fix: put it inside <KitInput fields={fields} ctx={ctx} name="${name}">`)
    }
  }
  // A visitor ticks the words beside a box, and the block stores the option of the box. Their `name`, `option` and `htmlFor` may say anything, so only the place counts.
  const ticks = Object.entries(descriptor.inputs ?? {}).flatMap(([name, input]) => isTick(input.kind) ? [{ name, option: "", words: `${name}Label`, drawn: drawnInputs.get(name) }]
    : optionsOf(input).map((option) => ({ name, option, words: optionText(name, option), drawn: drawnOptions.get(name)?.get(option) }))).flatMap(({ drawn, ...one }) => { const said = drawnTexts.get(`primary.${one.words}`); return drawn && said ? [{ ...one, drawn, said }] : [] })
  const called = ({ name, option }: { name: string; option: string }) => option ? `the option "${option}" of the input "${name}"` : `the tick box "${name}"`
  const pairs = ticks.map((one) => {
    // The tag round this box and no other one.
    let near: ts.Node = one.drawn
    while (near.parent && !ticks.some((other) => other !== one && isAncestor(near.parent, other.drawn))) near = near.parent
    return { one, beside: isAncestor(near, one.said) ? one : ticks.find(({ said }) => isAncestor(near, said)) }
  })
  // Where the boxes and their words stand side by side in one tag, both have the same order.
  const loose = pairs.filter(({ beside }) => !beside).map(({ one }) => one), inOrder = (of: "drawn" | "said") => loose.toSorted((a, b) => a[of].pos - b[of].pos), texts = inOrder("said")
  for (const { one, beside } of [...pairs, ...inOrder("drawn").map((one, at) => ({ one, beside: texts[at] }))])
    if (beside && beside !== one) fail(`${called(one)} stands beside the words of ${called(beside)}, so a visitor would choose the wrong one. To fix: put the words primary.${one.words} beside it`)
  // A press on a label reaches the input that it names, wherever that one stands.
  for (const one of ticks) {
    let label: ts.Node | undefined = one.said
    while (label && !(ts.isJsxElement(label) && label.openingElement.tagName.getText(file) === "label")) label = label.parent
    const id = label && ts.isJsxElement(label) ? attribute(label.openingElement, "htmlFor")?.initializer?.getText(file) : undefined
    if (id && !id.endsWith(`}-${one.name}${one.option && `-option-${one.option}`}\`}`)) fail(`the label of ${called(one)} names another input, so a press on its words would choose that one. To fix: write htmlFor={\`\${block.id}-${one.name}${one.option && `-option-${one.option}`}\`}`)
  }
  if (forms.length > 1) fail("a block has one form; this one draws more than one <KitForm>")
  if (forms.length === 1 && !isSentByEnter(descriptor.inputs ?? {}) && !sendButtons.some((button) => isAncestor(forms[0]!, button)))
    fail("nobody can send this form, because it has no button. To fix: draw <button type=\"submit\"> inside <KitForm>")
  // A Buttons row pairs its own link and label; the Buttons kit binds both.
  const buttonControl = (path: string) => {
    const row = path.lastIndexOf("[]")
    const list = row < 0 ? undefined : definitionAt(path.slice(0, row).replace(/\[\]/g, ".0"))
    return list !== undefined && isButtonDefinition(list)
  }
  // An index or a list that changes while the block draws puts the label of one
  // row on the address of another. So a block with a link in an inner list is
  // the scaffold's component, with a content that passes the finite grammar.
  const onlyDraws = () => {
    const [component, ...others] = file.statements.filter(node => !ts.isImportDeclaration(node))
    if (!component || !ts.isFunctionDeclaration(component) || !component.body || others.length ||
        component.modifiers?.length !== 1 || component.asteriskToken) return false
    const plain = (node: ts.Node) => node.getText(file).replace(/[\s;]/g, "")
    // The text has no spaces or semicolons: the statements tell `return x` from `return; x`.
    const [fields, block, drawn, result, ...more] = component.body.statements
    if (more.length || ![fields, block].every(node => node && ts.isVariableStatement(node)) ||
        !drawn || !ts.isVariableStatement(drawn) || !result || !ts.isReturnStatement(result) || !result.expression) return false
    const content = drawn.declarationList.declarations[0]?.initializer
    if (!content || !ts.isParenthesizedExpression(content) || component.parameters.length !== 1 ||
        !/^\{block,ctx,?\}:[^=]*$/.test(plain(component.parameters[0]!)) ||
        ![`returnctx.previewKitBlock?ctx.previewKitBlock(content):content}`,
          `returnwithScript(ctx.previewKitBlock?ctx.previewKitBlock(content):content,ctx,BlockScript,wiring)}`].some(ending => plain(component.body!) === `{constfields=bindBlockFields(${descriptorName},block)const{primary}=block` +
          `constcontent=${plain(content)}${ending}`)) return false
    // `{<Text … />}` is what normalizeRequiredFieldGuards leaves of a guard.
    const written = (node: ts.Node): string => {
      if (ts.isJsxElement(node) && onlyHolds(node.openingElement)) return node.children.map(written).join("")
      const inner = ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression && unwrap(node.expression)
      if (inner && (ts.isJsxElement(inner) || ts.isJsxSelfClosingElement(inner))) return written(inner)
      let text = ""
      let at = node.getStart(file)
      ts.forEachChild(node, child => {
        text += source.slice(at, child.getStart(file)) + written(child)
        at = child.end
      })
      return text + source.slice(at, node.end)
    }
    const declared = (group: Primitive): FromCodeFields => Object.fromEntries(
      Object.entries(group.config.fields as Record<string, Primitive>).map(([name, { kind, config }]) => {
        const item = kind === "list" ? config.item as Primitive : undefined
        return [name, { kind, item: item && { kind: item.kind, fields: item.kind === "group" ? declared(item) : undefined } }]
      }))
    return !aiRendererResult(written(content.expression), declared(descriptor.primary), true).refused.length
  }
  if (factory) for (const [path, link] of linkTexts) if (hostsByPath.get(path)?.length !== 1)
    fail(`${link}: ${path} is drawn more than once; a text in a link is drawn once in the whole block`)
  let drawsOnly: boolean | undefined
  for (const field of inventory) {
    // Coverage exempts a button row's destination because Buttons draws it.
    // A new block proves that host: a label drawn as Text alone loses it.
    if (factory && field.kind === "link" && buttonControl(field.path) &&
        !buttonHosts.has(field.path.slice(0, field.path.lastIndexOf("[]"))))
      fail(`${field.path}: missing kit binding (${field.kind})`)
    // The sample-only check can identify a candidate empty pair. Only this
    // tree can prove one actual use and place every copy of its label there.
    const paired = field.kind === "link" && field.status === "structural" && !buttonControl(field.path) &&
      typeof definitionAt(field.path.replace(/\[\]/g, ".0"))?.config.pairsWith === "string"
    const proven = () => {
      const hosts = hostsByPath.get(field.path)
      const labels = hostsByPath.get(field.path + "Label")
      return hosts?.length === 1 && labels?.every(label => isAncestor(hosts[0], label))
    }
    // An inner list takes no button of the site (onlyDraws).
    const inSite = sourceTarget?.startsWith("site/") && !/\[\].*\[\]/.test(field.path)
    const unproven = `${field.path} needs content unless its label and destination share one canonical link or button. ` +
      `Put the label and the address in one <a>, directly in ${field.path.includes("[]") ? "the list row" : "the section"}${inSite ? " or in the button of the site (site/parts/ui/button) with asChild" : ""}` +
      `${factory ? "" : ", or give the example link an address"}.`
    if (paired && /^primary\.\w+$/.test(field.path)) {
      const sample = descriptor.preview?.primary as Record<string, unknown> | undefined
      const value = sample?.[field.path.slice("primary.".length)]
      // A new block proves every pair, whatever its sample holds. Callers
      // without preview data must still prove the pairing.
      if ((factory || value === undefined ||
          (value && typeof value === "object" && "type" in value && value.type === "none")) && !proven())
        fail(unproven)
      // A row pair is proven by its one row anchor, whatever the sample holds.
    } else if (paired && /^primary(?:\.\w+\[\]){2,}\.link[1-9]\d*$/.test(field.path)) {
      // The sample check of a registered block leaves an empty address to this proof.
      const empty = descriptor.preview?.primary === undefined || field.path.replaceAll("[]", "").split(".").slice(1)
        .reduce<unknown[]>((values, key) => values.flatMap(value => (value as Record<string, unknown>)[key] ?? []), [descriptor.preview.primary])
        .some(value => (value as { type?: unknown }).type === "none")
      if ((factory || empty) && !(proven() && (drawsOnly ??= onlyDraws()))) fail(unproven)
    } else if (paired && factory && !(/^primary\.\w+\[\]\.link[1-9]\d*$/.test(field.path) && proven())) fail(unproven)
    if (field.status === "bound" && !bound.has(field.path))
      fail(`${field.path}: missing kit binding (${field.kind})`)
    if (
      factory &&
      (field.status === "unsupported" || field.status === "legacy") &&
      // Only a visitor who sent the form sees it (`sentPath`).
      !bound.has(field.path)
    )
      fail(`${field.path}: unsupported visible ${field.kind}; ${field.reason}`)
  }
  return [...failures]
}
