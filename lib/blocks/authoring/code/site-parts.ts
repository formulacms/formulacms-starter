// The parts of the site in a pasted React section. The file of a part is read and never run.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"
import { isNoted, isPartMark, partMark, partMarks, partNote, partText, readPartMark, type PartProp } from "./part-mark"

/**
 * `id`: the file and the export, `ui/card#Card`. `host`: the plain tag that stands for the part; none: a paste cannot keep it.
 * `slot`: it takes `asChild`. `acts`: it is a button of a package, such as one that opens a part, and does something itself: it never becomes a link. `link`: it takes an address. `phrase`: it draws a heading, a button or a line of words, so no heading
 * may stand in it. `client`: what it holds may stand closed until a visitor opens it. `keepsClosed`: it can keep that in the page.
 * `slots`: the names that its file gives to tags in `data-slot`. `inner`: the classes of its file for what stands in it, such as
 * `[&_svg]:size-4`, and the choice of a prop that one belongs to.
 */
export type SitePart = { id: string; name: string; file: string; module: string; host?: string; slot: boolean; acts: boolean; link: boolean; phrase: boolean; client: boolean; keepsClosed: boolean; slots: string[]; inner: { name: string; prop?: string; value?: string; usual?: boolean }[] }
/** The source of FormulaCMS itself has the first version of these files and no `site/`. */
const folders = [["site/parts", "", "@/site/parts"], ["lib/site/templates", "ui/", "@/lib/site/templates"]] as const
const folderOf = (root: string) => folders.find(([folder]) => existsSync(join(root, folder)))
/** The tag of each element that React names. Forms, tables and media have readers of their own, which know no parts. */
const hostOf: Readonly<Record<string, string>> = { "": "div", Div: "div", Span: "span", Paragraph: "p", LI: "li", UList: "ul", OList: "ol", Heading: "div", Label: "span", Button: "button", Anchor: "a", SVGSVG: "span" }

const known = new Map<string, { stamp: string; parts: SitePart[] }>()
/** Every component that the part files of this site export. */
export function siteParts(root = process.cwd()): SitePart[] {
  const [folder, within, alias] = folderOf(root) ?? []
  if (folder === undefined) return []
  const files = readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).map(name => name.replaceAll("\\", "/"))
    .filter(name => name.startsWith(within!) && /^[\w./-]+\.tsx$/.test(name) && !/\.(?:test|stories)\.tsx$/.test(name)).sort()
  const stamp = files.map(name => { const { mtimeMs, size } = statSync(join(root, folder, name)); return `${name} ${mtimeMs} ${size}` }).join()
  const found = known.get(root)
  if (found?.stamp === stamp) return found.parts
  const paths = files.map(name => join(root, folder, name))
  const program = ts.createProgram(paths, { noEmit: true, skipLibCheck: true, types: [], strict: true, jsx: ts.JsxEmit.Preserve, allowJs: false,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, paths: { "@/*": [`${root}/*`] } })
  const checker = program.getTypeChecker()
  const parts = files.flatMap((name, i) => {
    const source = program.getSourceFile(paths[i]!), file = name.slice(0, -".tsx".length)
    const own = source && checker.getSymbolAtLocation(source)
    return own ? checker.getExportsOfModule(own).flatMap(one => partIn(one, source, checker, file, `${alias}/${file}`) ?? []) : []
  })
  known.set(root, { stamp, parts })
  return parts
}

function partIn(shared: ts.Symbol, source: ts.SourceFile, checker: ts.TypeChecker, file: string, module: string): SitePart | undefined {
  const { name } = shared
  if (!/^(?:[A-Z]\w*|default)$/.test(name)) return
  const type = checker.getTypeOfSymbolAtLocation(shared, source)
  const signature = type.getCallSignatures()[0] ?? type.getConstructSignatures()[0]
  if (!signature) return
  const props = signature.parameters[0] && checker.getTypeOfSymbolAtLocation(signature.parameters[0], source)
  const typeOf = (prop: string) => { const one = props && checker.getPropertyOfType(props, prop); return one && checker.getTypeOfSymbolAtLocation(one, source) }
  const element = /\b(?:HTML|SVG)?(\w*?)Element\b/.exec(checker.typeToString(typeOf("onClick") ?? checker.getVoidType(), source, ts.TypeFormatFlags.NoTruncation))
  const drawn = element?.[0].startsWith("SVG") ? "SVGSVG" : element?.[1] ?? ""
  const declared = shared.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(shared) : shared
  const acts = /^(?:Button|Anchor)$/.test(drawn) && isOfPackage(declared.declarations?.[0], source)
  const code = declared.declarations?.[0]?.getText() ?? ""
  return { id: `${file}#${name}`, name, file, module, slot: !!typeOf("asChild"), acts, link: ["href", "target", "rel", "download"].every(one => !!typeOf(one)), phrase: /^(?:Heading|Button|Paragraph|Span|Label)$/.test(drawn),
    client: source.statements.some(one => ts.isExpressionStatement(one) && ts.isStringLiteral(one.expression) && one.expression.text === "use client"), keepsClosed: !!typeOf("forceMount") && /\bforceMount\b/.test(code),
    inner: innerClasses(declared.declarations?.[0], source),
    slots: [...source.text.matchAll(/\bdata-slot=\{?["']([\w-]+)/g)].map(([, slot]) => slot!),
    host: acts ? "div" : hostOf[drawn] }
}
/** The classes with `&` in the code of a part, and in the constants and functions of its file that it uses. */
function innerClasses(part: ts.Node | undefined, source: ts.SourceFile): SitePart["inner"] {
  const own = new Map<string, ts.Node>()
  for (const one of source.statements) {
    if (ts.isVariableStatement(one)) for (const each of one.declarationList.declarations) own.set(each.name.getText(source), each)
    if (ts.isFunctionDeclaration(one) && one.name) own.set(one.name.text, one)
  }
  const seen = new Set<ts.Node>(), found: SitePart["inner"] = []
  const nameOf = (node: ts.Node | undefined) => node && ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) return void (own.has(node.text) && enter(own.get(node.text)!))
    if (!ts.isStringLiteralLike(node)) return void ts.forEachChild(node, visit)
    const names = node.text.split(/\s+/).filter(name => name.includes("[&")).map(name => name.replace(/^!|!$/g, ""))
    // `variants: { size: { xs: "..." } }` of class-variance-authority.
    const choice = node.parent, prop = choice?.parent?.parent, all = prop?.parent?.parent
    const given = nameOf(all) === "variants" ? { prop: nameOf(prop)!, value: nameOf(choice)! } : undefined
    const usual = given && all && ts.isObjectLiteralExpression(all.parent) ? all.parent.properties.find(one => nameOf(one) === "defaultVariants") : undefined
    const isUsual = !!usual && ts.isPropertyAssignment(usual) && ts.isObjectLiteralExpression(usual.initializer) &&
      usual.initializer.properties.some(one => nameOf(one) === given!.prop && ts.isPropertyAssignment(one) && ts.isStringLiteralLike(one.initializer) && one.initializer.text === given!.value)
    found.push(...names.map(name => ({ name, ...given, ...(isUsual && { usual: true }) })))
  }
  const enter = (node: ts.Node) => { if (!seen.has(node)) { seen.add(node); ts.forEachChild(node, visit) } }
  if (part) enter(part)
  return found
}
/** What the part of a mark sets for the tags in it, as it stands there. */
export function innerClassesOf(mark: string, root?: string): string[] {
  if (!mark) return []
  return partMarks(mark).map(readPartMark).flatMap(({ part, props }) => siteParts(root).find(({ id }) => id === part)?.inner.filter(({ prop, value, usual }) => {
    const given = prop && props.find(({ name }) => name === prop)
    return !prop || (given ? String(given.value) === value : usual)
  }).map(({ name }) => name) ?? [])
}
/** The type of its props is that of a component of a package, also by a name of this file. */
function isOfPackage(declaration: ts.Declaration | undefined, source: ts.SourceFile): boolean {
  const packages = new Set(source.statements.flatMap(one => ts.isImportDeclaration(one) && ts.isStringLiteral(one.moduleSpecifier) && !/^(?:[.#~]|@\/)/.test(one.moduleSpecifier.text)
    ? [one.importClause?.name, ...one.importClause?.namedBindings ? ts.isNamespaceImport(one.importClause.namedBindings) ? [one.importClause.namedBindings.name] : one.importClause.namedBindings.elements.map(({ name }) => name) : []].map(name => name?.text) : []))
  const seen = new Set<string>()
  const visit = (node: ts.Node): boolean => {
    // What the component does inside says nothing.
    if (ts.isBlock(node)) return false
    if (ts.isTypeQueryNode(node) && packages.has(node.exprName.getText().split(".")[0]!)) return true
    const name = ts.isTypeReferenceNode(node) ? node.typeName.getText() : ts.isExpressionWithTypeArguments(node) ? node.expression.getText() : undefined
    const named = name && !seen.has(name) && seen.add(name) && source.statements.find(one => (ts.isTypeAliasDeclaration(one) || ts.isInterfaceDeclaration(one)) && one.name.text === name)
    return (!!named && visit(named)) || !!ts.forEachChild(node, visit)
  }
  return !!declaration && visit(declaration)
}

/** The part of the site that an import of a paste means. Files of one name in several folders are told apart by the folder in the import. */
export function partOf(source: string, name: string, root?: string): { part: SitePart } | { files: string[] } | undefined {
  const asked = source.replace(/\.[jt]sx?$/, "").split("/").filter(step => !/^(?:[.~#]*|@)$/.test(step))
  const last = asked.at(-1)
  // `ui` alone is a file that hands on its parts: then the folder counts.
  const found = siteParts(root).filter(part => part.name === name).flatMap(part => {
    const own = part.file.replace(/\/index$/, "").split("/"), way = [own, own.slice(0, -1)].find(steps => last && steps.at(-1) === last)
    if (!way) return []
    let same = 0
    while (same < way.length && way.at(-1 - same) === asked.at(-1 - same)) same++
    return [{ part, fit: same * 2 - Number(way !== own) + Number(same === way.length) }]
  })
  const best = found.filter(({ fit }) => fit === Math.max(...found.map(one => one.fit)))
  return best.length > 1 ? { files: best.map(({ part }) => part.file) } : best[0] && { part: best[0].part }
}

type Edit = { start: number; end: number; text: string }
const openingOf = (node: ts.Node) => ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined
function marksIn(code: string) {
  const file = ts.createSourceFile("parts.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const attribute = (node: ts.Node, name: string) => openingOf(node)?.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText(file) === name)
  const markOf = (node: ts.Node) => {
    const value = attribute(node, partMark)?.initializer
    return value && ts.isStringLiteral(value) ? value.text : undefined
  }
  return { file, attribute, markOf, tag: (node: ts.Node) => openingOf(node)?.tagName.getText(file) }
}

/** What the code may not do with its marks, for AI: a title in a part that holds only words, or a part that is no part of the site. */
export function partFaults(code: string, root?: string): { at: number; what: string }[] {
  if (!code.includes(partMark)) return []
  const { file, attribute, markOf, tag } = marksIn(code), parts = siteParts(root), faults: { at: number; what: string }[] = []
  const visit = (node: ts.Node, phrase?: string) => {
    const mark = markOf(node), found = mark === undefined ? [] : partMarks(mark).map(one => parts.find(({ id }) => id === readPartMark(one).part))
    if (found.includes(undefined)) faults.push({ at: node.getStart(file), what: `${partMark}="${mark}" is no part of this site` })
    if (phrase && tag(node) === "RichText" && !attribute(node, "as")) faults.push({ at: node.getStart(file), what: `words in ${phrase}: a text field in <Text as="span">, no title and no rich text, because this part draws its own tag for a line of words` })
    ts.forEachChild(node, next => visit(next, found.find(part => part?.phrase)?.id ?? phrase))
  }
  visit(file)
  return faults
}

/** The code with each marked tag as the part itself. `used`: these parts, with the name that each has in the code. */
export function withSiteParts(code: string, root?: string): { code: string; used: (SitePart & { local: string })[] } {
  const { file, attribute, markOf, tag } = marksIn(code), parts = siteParts(root)
  const edits: Edit[] = [], used = new Map<string, SitePart & { local: string }>(), names = new Set<string>()
  const collect = (node: ts.Node) => { if (ts.isIdentifier(node)) names.add(node.text); ts.forEachChild(node, collect) }
  collect(file)
  const ownOf = (mark: string) => {
    const { part: id, props } = readPartMark(mark), part = isPartMark(mark) ? parts.find(one => one.id === id) : undefined
    if (!part) throw new Error(`Your site does not have the part ${id.replace(/^.*#(?!default$)|#default$/, "")}. Add it to your site, then paste again.`)
    if (!used.has(id)) {
      const own = part.name === "default" ? part.file.replace(/\/index$/, "").replace(/^.*\//, "").replace(/(?:^|[^A-Za-z\d]+)(\w)/g, (_, first: string) => first.toUpperCase()).replace(/^(?=\d)/, "Part") : part.name
      let local = own
      for (let n = 2; names.has(local); n++) local = `${own}${n}`
      names.add(local)
      used.set(id, { ...part, local })
    }
    return { ...used.get(id)!, props }
  }
  /** The part that the tag is, and those around it, from the outside in. */
  const partsAt = (node: ts.Node) => partMarks(markOf(node) ?? "").filter(Boolean).map(ownOf)
  const partAt = (node: ts.Node) => partsAt(node).at(-1)
  const swap = (node: ts.Node, to: string) => {
    const { tagName } = openingOf(node)!
    edits.push({ start: tagName.getStart(file), end: tagName.end, text: to })
    if (ts.isJsxElement(node)) edits.push({ start: node.closingElement.tagName.getStart(file), end: node.closingElement.tagName.end, text: to })
  }
  const cut = (attr: ts.JsxAttribute) => edits.push({ start: attr.getFullStart(), end: attr.end, text: "" })
  /** The row that a list draws from its map. */
  const rowOf = (node: ts.Node): ts.Node | undefined => ts.forEachChild(node, next => {
    if (!ts.isArrowFunction(next)) return ts.isJsxOpeningLikeElement(next) || openingOf(next) ? undefined : rowOf(next)
    return ts.isParenthesizedExpression(next.body) ? next.body.expression : next.body
  })
  const visit = (node: ts.Node) => {
    const name = tag(node), outer = partsAt(node), part = outer.pop()
    if (name === "ul" || name === "ol") {
      const mapped = rowOf(node), rows = mapped ? [mapped] : ts.isJsxElement(node) ? node.children.filter(child => tag(child) === "li") : []
      // Where the list or a row of it is a part that draws no list, neither of them is one. Then the paste had none there.
      if (part ? !/^[uo]l$/.test(part.host ?? "") : rows.some(row => (partAt(row)?.host ?? "li") !== "li"))
        for (const one of part ? rows : [node, ...rows]) if (!partAt(one)) swap(one, "div")
    }
    if (part) {
      cut(attribute(node, partMark)!)
      const index = ts.findAncestor(node, ts.isArrowFunction)?.parameters[1]?.name.getText(file)
      const child = part.props.some(one => one.name === "asChild") || (name === "a" && !part.link && part.slot)
      const givenTo = ({ props, keepsClosed }: typeof part) => props.filter(one => one.name !== "asChild").map(one => ` ${written(one, index)}`).join("") + (keepsClosed && !props.some(one => one.name === "forceMount") ? " forceMount" : "")
      const given = givenTo(part), key = attribute(node, "key"), first = outer[0]
      const open = outer.map(one => `<${one.local}${key && one === first ? ` ${key.getText(file)}` : ""}${givenTo(one)} asChild>`).join("")
      const close = { start: node.end, end: node.end, text: outer.toReversed().map(one => `</${one.local}>`).join("") }
      if (key && (first || child)) cut(key)
      if (child) {
        // The tag stays and takes the look of the part.
        const look = attribute(node, "className")
        edits.push({ start: node.getStart(file), end: node.getStart(file), text: `${open}<${part.local}${key && !first ? ` ${key.getText(file)}` : ""}${given} asChild${look ? ` ${look.getText(file)}` : ""}>` }, { ...close, text: `</${part.local}>${close.text}` })
        if (look) cut(look)
      } else if (name === "a" && !part.link) throw new Error(`The part ${part.name} of your site can't be a link.`)
      else {
        swap(node, part.local)
        edits.push({ start: openingOf(node)!.tagName.end, end: openingOf(node)!.tagName.end, text: given })
        if (first) edits.push({ start: node.getStart(file), end: node.getStart(file), text: open }, close)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { used: [...used.values()], code: edits.map((edit, order) => ({ ...edit, order })).sort((a, b) => b.start - a.start || b.end - a.end || b.order - a.order)
    .reduce((text, { start, end, text: to }) => text.slice(0, start) + to + text.slice(end), code) }
}
function written({ name, value }: PartProp, index?: string): string {
  if (value === true) return name
  if (typeof value !== "string") return `${name}={${value}}`
  const { words, counts } = partText(value)
  if (counts.length && index) return `${name}={\`${words.map((one, i) => one.replace(/[`\\$]/g, "\\$&") + (i < counts.length ? `\${${index} + ${counts[i]}}` : "")).join("")}\`}`
  const text = words.map((one, i) => one + (counts[i] ?? "")).join("")
  return /["&\\\n{}<>]/.test(text) ? `${name}={${JSON.stringify(text)}}` : `${name}="${text}"`
}

/** A part that is the whole section gets a plain section around it: the outer tag of a block takes attributes, which a part may drop. */
function inPlainSection(source: string): string {
  const { file, markOf } = marksIn(source)
  const find = (node: ts.Node): ts.Node | undefined => markOf(node) !== undefined ? node : openingOf(node) || ts.isJsxFragment(node) ? undefined : ts.forEachChild(node, find)
  const whole = find(file)
  return whole ? `${source.slice(0, whole.getStart(file))}<section>${source.slice(whole.getStart(file), whole.end)}</section>${source.slice(whole.end)}` : source
}

/** The file of a block with its parts and their imports. */
export function rendererWithParts(source: string, root?: string): string {
  if (!source.includes(partMark)) return source
  const { code, used } = withSiteParts(inPlainSection(source), root)
  const modules = new Map<string, typeof used>()
  for (const part of used) modules.set(part.module, [...modules.get(part.module) ?? [], part])
  const imports = [...modules].sort(([a], [b]) => a < b ? -1 : 1).map(([module, all]) => {
    const names = all.filter(({ name }) => name !== "default").map(({ name, local }) => name === local ? name : `${name} as ${local}`).sort().join(", ")
    return `\nimport ${[...all.filter(({ name }) => name === "default").map(({ local }) => local), ...names ? [`{ ${names} }`] : []].join(", ")} from "${module}" ${partNote}`
  })
  const file = ts.createSourceFile("renderer.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const end = file.statements.findLast(ts.isImportDeclaration)?.end ?? 0
  return `${code.slice(0, end)}${imports.join("")}${code.slice(end)}`
}

/** The parts of a pasted section that the file of a block imports: each file, with the names that the block has for its parts. */
function pastedImports(file: ts.SourceFile) {
  return file.statements.flatMap(one => {
    if (!ts.isImportDeclaration(one) || !isNoted(file.text, one.end) || !ts.isStringLiteral(one.moduleSpecifier)) return []
    const named = one.importClause?.namedBindings
    const all = [...one.importClause?.name ? [{ local: one.importClause.name.text, name: "default" }] : [],
      ...named && ts.isNamedImports(named) ? named.elements.map(({ name, propertyName }) => ({ local: name.text, name: (propertyName ?? name).text })) : []]
    return [{ path: `${one.moduleSpecifier.text.replace(/^@\//, "")}.tsx`, names: all.map(({ local }) => local), all }]
  })
}

/** Whether the code of a part puts what it holds into what it draws. A name that only hands on the part of a package does. */
function handsOn(file: ts.SourceFile, name: string): boolean {
  let code: ts.Node | undefined
  const find = (node: ts.Node): ts.Node | undefined => ts.isFunctionLike(node) ? node : ts.forEachChild(node, find)
  for (const one of file.statements) {
    if (ts.isFunctionDeclaration(one) && one.name?.text === name) code = one
    if (ts.isVariableStatement(one)) for (const each of one.declarationList.declarations) if (each.name.getText(file) === name && each.initializer) code = find(each.initializer)
  }
  if (!code || !ts.isFunctionLike(code)) return true
  const given = code.parameters[0]?.name, body = (code as ts.FunctionLikeDeclaration).body
  if (!given || !body) return false
  const own = ts.isObjectBindingPattern(given) ? given.elements.find(one => (one.propertyName ?? one.name).getText(file) === "children") : undefined
  const all = ts.isObjectBindingPattern(given) ? given.elements.find(({ dotDotDotToken }) => dotDotDotToken)?.name : given
  const local = (own ? own.name : all)?.getText(file)
  const uses = (node: ts.Node): boolean => {
    if (!ts.isIdentifier(node) || node.text !== local) return ts.forEachChild(node, uses) ?? false
    const { parent } = node
    if (ts.isPropertyAccessExpression(parent)) return parent.expression === node && parent.name.text === "children"
    // What stands between the tags of `<b {...props}>v</b>` wins over the props.
    const opening = ts.isJsxSpreadAttribute(parent) ? parent.parent.parent : undefined
    return !!own || !opening || !ts.isJsxOpeningElement(opening) || opening.parent.children.every(child => ts.isJsxText(child) && !child.text.trim())
  }
  return !!local && uses(body)
}

/**
 * The fields of a block that stand only inside a pasted part that runs in the browser, such as a tab that a visitor opens, and only
 * inside parts that draw what they hold: the server may leave them out of the page. `verify-coverage.ts` proves that the part is closed.
 */
export function openedByVisitor(rendererPath: string, root = process.cwd()): (path: string) => boolean {
  const path = join(root, rendererPath)
  const source = statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : ""
  if (!source.includes(partNote)) return () => false
  const file = ts.createSourceFile("renderer.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const parts = new Map(pastedImports(file).flatMap(({ path, all }) => {
    if (!existsSync(join(root, path))) return []
    const code = readFileSync(join(root, path), "utf8"), own = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    return all.map(({ local, name }) => [local, { client: /^\s*["']use client["']/.test(code), open: handsOn(own, name) }] as const)
  }))
  const inside = new Set<string>(), outside = new Set<string>()
  // `primary.rows[${index0}].answer` and primary.rows.2.answer are one field.
  const shape = (path: string) => path.replace(/\[(?:\d+|\$\{[^}]*\})\]|\.\d+(?=\.|$)/g, ".#")
  const visit = (node: ts.Node, around: { client: boolean; open: boolean }[]) => {
    const part = parts.get(openingOf(node)?.tagName.getText(file) ?? "")
    if (ts.isJsxAttribute(node) && node.name.getText(file) === "fieldPath" && node.initializer)
      (around.some(({ client }) => client) && around.every(({ open }) => open) ? inside : outside).add(shape(node.initializer.getText(file).replace(/^\{?["'`]|["'`]\}?$/g, "")))
    ts.forEachChild(node, one => visit(one, part ? [...around, part] : around))
  }
  visit(file, [])
  return path => inside.has(shape(path)) && !outside.has(shape(path))
}

/** The parts of a pasted section that are no longer there, for a block that uses them. */
export function lostParts(source: string, root = process.cwd()): { names: string[]; path: string }[] {
  if (!source.includes(partNote)) return []
  return pastedImports(ts.createSourceFile("renderer.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)).filter(({ path }) => !existsSync(join(root, path))).map(({ names, path }) => ({ names, path }))
}
