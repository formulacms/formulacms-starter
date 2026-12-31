import ts from "typescript"
import { BACKGROUND_PATH, PLACEHOLDER_IMAGE_URL } from "../../../convex/lib/blocks/primitives"
import { classParts } from "../authoring/code/paint-containment"
import { PICTURE_STRENGTHS } from "./map-target"
import { classSelector, readOwnCss, type OwnRule } from "./own-css"
import { readDefinition } from "./block-files"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"

// The background picture of a block: one optional picture field, drawn behind one part of it. The files are the ones of
// the site owner, so only what the picture needs is written, and every other byte stays.

export { BACKGROUND_PATH }
export const BACKGROUND_FIELD = "background"

/** The part that gets the picture, as the Block editor read it. */
export type BackgroundBatch = { target: string; sourceHash: string; strength: string }

type Location = ReturnType<typeof enumerateTweakLocations>[number]
type Tag = ts.JsxElement | ts.JsxSelfClosingElement
type Edit = { at: number; end?: number; by: string }

const canHold = /^(?:section|div|article|aside|header|footer|main|nav|figure|address)$/
const placeOfPicture = "absolute inset-0 -z-10"
const lookOfPicture = `${placeOfPicture} size-full rounded-[inherit] object-cover`
/** The tags of the picture on the page, from the outside in: whole, and in the frames of a crop (`BlockImage`, render-helpers.tsx). */
const drawnTags = [["img"], ["span", "img"], ["span", "span", "img"]]
const classOfPicture = new RegExp(`^(?:${lookOfPicture.replace(/[[\]]/g, "\\$&").split(" ").join("|")}|opacity-.*|max-w-full|block|overflow-hidden|align-middle)$`)
const position = /^(?:static|relative|absolute|fixed|sticky)$/
const read = (source: string, file: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
const edited = (source: string, edits: Edit[]) => [...edits].sort((a, b) => b.at - a.at)
  .reduce((text, { at, end = at, by }) => text.slice(0, at) + by + text.slice(end), source)
const opening = (tag: Tag) => ts.isJsxElement(tag) ? tag.openingElement : tag
const attribute = (tag: Tag, name: string) => opening(tag).attributes.properties.find((entry): entry is ts.JsxAttribute =>
  ts.isJsxAttribute(entry) && entry.name.getText() === name)?.initializer
/** Every text in the class of a tag, also behind a condition. */
function classesOf(tag: Tag): string[] {
  const texts: string[] = []
  const visit = (node: ts.Node) => { if (ts.isStringLiteralLike(node)) texts.push(node.text); ts.forEachChild(node, visit) }
  const value = attribute(tag, "className")
  if (value) visit(value)
  return texts.flatMap((text) => text.split(/\s+/)).filter(Boolean)
}
const partsOf = (tag: Tag) => classesOf(tag).map((token) => ({ token, ...classParts(token) }))
const isPlaced = (tag: Tag) => classesOf(tag).some((token) => position.test(token) && token !== "static")
/** What Save adds to the classes of the part. */
const addedTo = (tag: Tag) => [...(isPlaced(tag) ? [] : ["relative"]), ...(classesOf(tag).includes("isolate") ? [] : ["isolate"])]
/** A picture that stands behind the words of a part already, also one of a pasted section. */
const isBehind = (tag: Tag) => {
  const classes = classesOf(tag)
  return opening(tag).tagName.getText() === "KitImage" && classes.includes("absolute") && classes.some((token) => /^-z-/.test(token))
}
/** The picture that Save drew. Another picture of a field with this name is a picture as every other. */
const isBackground = (tag: Tag) => attribute(tag, "fieldPath")?.getText() === `"${BACKGROUND_PATH}"` &&
  opening(tag).tagName.getText() === "KitImage" && placeOfPicture.split(" ").every((token) => classesOf(tag).includes(token))

/** The tags directly in a node, also those behind a condition or in a constant of the block. */
function tagsIn(node: ts.Node, seen = new Set<ts.Node>()): Tag[] {
  const found: Tag[] = []
  const visit = (one: ts.Node) => {
    if (ts.isJsxElement(one) || ts.isJsxSelfClosingElement(one)) return void found.push(one)
    if (ts.isIdentifier(one) && !ts.isJsxAttribute(one.parent) && !ts.isPropertyAccessExpression(one.parent)) {
      const made = declared(one)
      if (made && !seen.has(made)) { seen.add(made); visit(made) }
      return
    }
    ts.forEachChild(one, visit)
  }
  ts.forEachChild(node, (child) => { if (!ts.isJsxOpeningElement(child) && !ts.isJsxClosingElement(child)) visit(child) })
  return found
}
function declared(name: ts.Identifier): ts.Expression | undefined {
  for (let scope: ts.Node | undefined = name.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const one of statement.declarationList.declarations)
        if (ts.isIdentifier(one.name) && one.name.text === name.text) return one.initializer
    }
  }
}
/** A part in the tag whose place is counted from a tag further out: with a place on the tag it would move. */
const isLoose = (tag: Tag, seen = new Set<ts.Node>()): boolean => !seen.has(tag) && !!seen.add(tag) &&
  tagsIn(tag).some((one) => partsOf(one).some(({ name }) => name === "absolute") || (!isPlaced(one) && isLoose(one, seen)))

/** The part of the drawing with the name of its fields, when the tag stands in it once: no row of a list. */
function fieldsAt(tag: Tag): string | undefined {
  let scope: ts.Node = tag
  while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent
  if (!ts.isFunctionLike(scope) || !("body" in scope) || !scope.body || !ts.isBlock(scope.body as ts.Node)) return
  const hasContext = scope.parameters.some(({ name }) => ts.isObjectBindingPattern(name) &&
    name.elements.some((one) => !one.propertyName && one.name.getText() === "ctx"))
  const bound = (scope.body as ts.Block).statements.flatMap((one) => ts.isVariableStatement(one) ? [...one.declarationList.declarations] : [])
    .filter(({ name, initializer }) => ts.isIdentifier(name) && initializer && ts.isCallExpression(initializer) && initializer.expression.getText() === "bindBlockFields")
  return hasContext && bound.length === 1 ? bound[0]!.name.getText() : undefined
}

function canTake(tag: Tag, shape: Location["className"]): boolean {
  if (!ts.isJsxElement(tag) || !canHold.test(tag.openingElement.tagName.getText()) || shape.kind === "unsupported") return false
  if (attribute(tag, "dangerouslySetInnerHTML") || !fieldsAt(tag)) return false
  for (let node: ts.Node = tag.parent; node; node = node.parent)
    if (ts.isJsxElement(node) && /^(?:a|button|Link|Button)$/.test(node.openingElement.tagName.getText())) return false
  const classes = partsOf(tag)
  if (classes.some(({ conditions, name, token }) => /^(?:static|contents|inline)$/.test(name) || (position.test(name) && token !== name) ||
    /^divide-/.test(name) || conditions.some((one) => /^(?:\*|\[.*[>_*]|empty$)/.test(one)))) return false
  // One more child, and the first one: a class that counts the children would mean another one.
  if (tagsIn(tag).flatMap(partsOf).some(({ conditions }) => conditions.some((one) => /^(?:not-)?(?:first|only|odd|even|nth)(?:-|$)/.test(one)))) return false
  // A place behind a condition is no place at the other times.
  if (shape.kind === "cn" && shape.conditionalClassValues.some((value) => value.split(/\s+/).some((token) => position.test(token)))) return false
  return isPlaced(tag) || !isLoose(tag)
}

/** The classes of an attribute. Undefined: some of them are not written here. */
function writtenClasses(value: ts.Node | undefined): string[] | undefined {
  if (!value || value.kind === ts.SyntaxKind.NullKeyword || value.kind === ts.SyntaxKind.FalseKeyword) return []
  if (ts.isStringLiteralLike(value)) return value.text.split(/\s+/).filter(Boolean)
  const of = ts.isJsxExpression(value) || ts.isParenthesizedExpression(value) ? [value.expression]
    : ts.isConditionalExpression(value) ? [value.whenTrue, value.whenFalse]
      : ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? [value.right]
        : ts.isCallExpression(value) && value.expression.getText() === "cn" ? [...value.arguments] : undefined
  const all = of?.map(writtenClasses)
  return all?.every((one) => one !== undefined) ? all.flat() : undefined
}

/** What the CSS of the block, or a class such as `[&_img]:hidden` on a tag around the part, can do to the picture behind a part, or through
 *  it to the parts inside. In doubt: yes. */
function cssReach(tree: ts.SourceFile, tags: Tag[], rules: OwnRule[]): (tag: Tag) => boolean {
  /** What can match: a tag of the code, a tag of the new picture, the tag around the block, or a tag of the page. */
  type Drawn = { name: string; isOuter: boolean; around: Tag | Drawn }
  type Match = Tag | Drawn | "block" | "page"
  const isTag = (one: Match): one is Tag => typeof one === "object" && "kind" in one
  const nameOfTag = (tag: Tag) => opening(tag).tagName.getText()
  const isComponent = (one: Match): one is Tag => isTag(one) && !/^[a-z]/.test(nameOfTag(one))
  const kit = new Set(kitImport(tree)?.elements.map(({ name }) => name.text))
  const hasSpread = (tag: Tag) => opening(tag).attributes.properties.some(ts.isJsxSpreadAttribute)
  const around = (tag: Tag) => { let node: ts.Node = tag.parent; while (node && !ts.isJsxElement(node)) node = node.parent; return node as Tag | undefined }
  // Two tags without one around them: a helper, or a drawing that stands elsewhere. Then the parts around are not known.
  const isOneTree = tags.filter((tag) => !around(tag)).length === 1
  const written = new Set(tags.flatMap(classesOf))
  let holder: Tag | undefined
  const hasClass = (tag: Tag, name: string) => {
    if (tag === holder && addedTo(tag).includes(name)) return true
    if (hasSpread(tag) || (isComponent(tag) && !kit.has(nameOfTag(tag)))) return true
    const own = opening(tag).attributes.properties.flatMap((one) => ts.isJsxAttribute(one) && /class(?:name)?$/i.test(one.name.getText()) ? [writtenClasses(one.initializer)] : [])
    // The kit draws parts with classes that the code does not write, such as `prose`.
    return own.some((classes) => !classes || classes.includes(name)) || (isComponent(tag) && !written.has(name))
  }
  const can = ({ tokens }: OwnRule["parts"][number], one: Match) => tokens.every(({ kind, name, text, deep }) => {
    if (deep || (kind !== "tag" && kind !== "class" && kind !== "id" && kind !== "attr") || one === "block") return true
    const asked = kind === "attr" ? /^\[\s*([\w-]+)\s*[\]~|^$*=]/.exec(text)?.[1]?.toLowerCase() : kind
    // Only the tag around the block has it.
    if (asked === "data-block") return false
    if (one === "page") return true
    if (!isTag(one)) return kind === "tag" ? name === "*" || name.toLowerCase() === one.name
      : kind !== "class" || name.startsWith("fcm-media-") || (one.isOuter && classOfPicture.test(name))
    if (kind === "class") return hasClass(one, name)
    if (isComponent(one) || (kind === "tag" ? name === "*" : hasSpread(one))) return true
    // Save writes a class on the part, also where it had none.
    if (asked === "class" && one === holder) return true
    return kind === "tag" ? nameOfTag(one).toLowerCase() === name.toLowerCase()
      : !asked || opening(one).attributes.properties.some((entry) => ts.isJsxAttribute(entry) && entry.name.getText().toLowerCase() === (asked === "class" ? "classname" : asked))
  })
  const above = (one: Match): Match | undefined => one === "page" || one === "block" ? "page" : isTag(one) ? around(one) ?? (isOneTree ? "block" : undefined) : one.around
  /** Whether the parts of a selector up to this one can match. `isBrother`: the last of them is about any tag beside this one.
   *  `from`: the tag that the first of them has to mean. */
  const hits = (parts: OwnRule["parts"], at: number, one: Match, isBrother = false, from?: Tag): boolean => {
    if (from && at === 0) return isBrother ? above(one) === above(from) : one === from
    if (one === "page") return !from && parts.slice(0, at + 1).every((part) => can(part, one))
    if (!isBrother && !can(parts[at]!, one)) return false
    const join = parts[at]!.join.trim()
    // A component draws tags that are not in this code, one in the other.
    if (at === 0 || (isComponent(one) && hits(parts, at - 1, one, false, from))) return true
    if (join === "+" || join === "~") return hits(parts, at - 1, one, true, from)
    let next = above(one)
    for (; next && next !== "page"; next = above(next)) {
      if ((isComponent(next) && !from) || hits(parts, at - 1, next, false, from)) return true
      if (join === ">" && !isComponent(next)) return false
    }
    return !next || hits(parts, at - 1, next, false, from)
  }
  const inside = (tag: Tag, seen = new Set<Tag>()): Tag[] => tagsIn(tag).flatMap((one) => seen.has(one) ? [] : [one, ...inside(one, seen.add(one))])
  const pictureIn = (tag: Tag) => drawnTags.flatMap((names) => {
    let last: Tag | Drawn = tag
    return names.map((name, i) => last = { name, isOuter: i === 0, around: last })
  })
  const fromClasses = tags.flatMap((from) => partsOf(from).map(({ conditions }) => classSelector(conditions)).filter((parts) => parts.length > 1).map((parts) => ({ from, parts })))
  return (tag) => {
    // The part is judged as it is after Save.
    holder = tag
    const picture = pictureIn(tag), outer = picture.filter(({ isOuter }) => isOuter), children = tagsIn(tag), added = addedTo(tag)
    const isNew = ({ tokens }: OwnRule["parts"][number]) => tokens.some(({ kind, name, text }) => kind === "class" ? added.includes(name) : kind === "attr" && /^\[\s*class\b/i.test(text))
    // `canTake` judges the classes of the part itself.
    return fromClasses.some(({ from, parts }) => from !== tag && picture.some((one) => hits(parts, parts.length - 1, one, false, from))) || rules.some(({ parts, counts, moves }) => {
      const last = parts.length - 1
      return [tag, ...picture].some((one) => hits(parts, last, one)) || (moves && !isPlaced(tag) && inside(tag).some((one) => hits(parts, last, one))) ||
        // The new classes of the part give the rule other parts, in it or beside it.
        parts.some((part, at) => at < last && isNew(part) && hits(parts, at, tag) && tags.some((one) => hits(parts.slice(at), last - at, one, false, tag))) ||
        // The picture is one more child, and the first one.
        counts.some((at) => children.some((one) => hits(parts, at, one)) || (parts[at]!.tokens.some(({ text }) => text === ":empty") && hits(parts, at, tag))) ||
        parts.some((part, at) => /[+~]/.test(part.join) && outer.some((one) => hits(parts, at - 1, one)) && children.some((one) => can(part, one)))
    })
  }
}

/** What each tag of a renderer has to do with the background picture, in the order of `enumerateTweakLocations`:
 *  "can" take it, "picture" is the picture itself, "holder" the part that it stands behind. */
export function backgroundPlaces(source: string, file: string, { css = "", definition = "" } = {}): (undefined | "can" | "holder" | "picture")[] {
  const locations = enumerateTweakLocations(source, file)
  const tags = new Map<number, Tag>()
  let isTaken = false
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) { tags.set(opening(node).getStart(), node); isTaken ||= isBehind(node) }
    ts.forEachChild(node, visit)
  }
  const tree = read(source, file)
  visit(tree)
  const isDrawn = locations.some(({ tag, contentPath }) => tag === "KitImage" && contentPath === BACKGROUND_PATH)
  const picture = locations.find(({ start }) => tags.has(start) && isBackground(tags.get(start)!))
  const holder = picture && tags.get(picture.start)?.parent
  const rules = readOwnCss(css)
  // The name of the field can be taken.
  const isClosed = isTaken || isDrawn || !rules || !!definition && hasField(definition)
  const isReached = cssReach(tree, [...tags.values()], rules ?? [])
  return locations.map((entry) => {
    if (entry === picture) return "picture"
    const tag = tags.get(entry.start)
    if (!tag || entry.attribute !== "className") return
    if (tag === holder) return "holder"
    return !isClosed && !entry.templateWide && !entry.component && canTake(tag, entry.className) && !isReached(tag) ? "can" : undefined
  })
}

/** The renderer with the picture behind the tag at this place of the list. Undefined: the tag cannot take one. */
export function drawBackground(source: string, file: string, index: number, strength = "100", files?: Parameters<typeof backgroundPlaces>[2]): string | undefined {
  if (backgroundPlaces(source, file, files)[index] !== "can" || !PICTURE_STRENGTHS.some((one) => one === strength)) return
  const entry = enumerateTweakLocations(source, file)[index]!
  const tree = read(source, file)
  let tag: ts.JsxElement | undefined
  const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.getStart() === entry.start) tag = node; ts.forEachChild(node, visit) }
  visit(tree)
  if (!tag) return
  const add = addedTo(tag).join(" ")
  // The corners are always those of the part, also after a later change of them.
  const look = [lookOfPicture, ...(strength === "100" ? [] : [`opacity-${strength}`])].join(" ")
  const shape = entry.className
  const literal = shape.kind === "literal" ? shape.literal : shape.kind === "cn" ? shape.literals[0] : undefined
  const edits: Edit[] = []
  if (add && literal) edits.push({ at: literal.end, by: `${/\S$/.test(literal.value) ? " " : ""}${add}` })
  else if (add && shape.kind === "cn") edits.push({ at: shape.callClose, by: `${shape.needsComma ? ", " : ""}"${add}"` })
  else if (add) edits.push({ at: entry.insertAttributeAt, by: ` className="${add}"` })

  const { name, isNew } = kitImageName(tree)
  const props = [`fields={${fieldsAt(tag)}}`, `fieldPath="${BACKGROUND_PATH}"`, `className="${look}"`, `frame="cover"`, `sizes="100vw"`, `ctx={ctx}`]
  // As its neighbour stands: on lines of its own, or in the line.
  const inside = /^(\r?\n)([ \t]*)/.exec(source.slice(tag.openingElement.getEnd()))
  const [line, indent] = inside ? [inside[1]!, inside[2]!] : ["", ""]
  edits.push({ at: tag.openingElement.getEnd(), by: inside
    ? `${line}${indent}<${name}${props.map((prop) => `${line}${indent}  ${prop}`).join("")}${line}${indent}/>` : `<${name} ${props.join(" ")} />` })
  if (isNew) {
    const names = kitImport(tree)
    if (!names) return
    edits.push(addName(source, names.elements, "KitImage"))
  }
  return edited(source, edits)
}

/** The renderer without the picture, for an update that takes its field away. The two classes on the part stay: they
 * draw nothing. A picture that the site owner moved behind a condition or to another place stays too. */
export function eraseBackground(source: string, file: string): string {
  const tree = read(source, file)
  const found: Tag[] = []
  let uses = 0
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && ts.isJsxElement(node.parent) && isBackground(node)) found.push(node)
    if (ts.isIdentifier(node) && node.text === "KitImage" && !ts.isImportSpecifier(node.parent)) uses++
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const [picture] = found
  if (!picture) return source
  // With the line break and the spaces before it, as `drawBackground` wrote them.
  const edits: Edit[] = [{ at: source.slice(0, picture.getStart()).trimEnd().length, end: picture.getEnd(), by: "" }]
  const names = kitImport(tree)?.elements
  const at = names?.findIndex((one) => one.getText() === "KitImage") ?? -1
  if (names && uses === 1 && at > 0) edits.push({ at: names[at - 1]!.getEnd(), end: names[at]!.getEnd(), by: "" })
  return edited(source, edits)
}

const kitImport = (tree: ts.SourceFile) => namedImports(tree, (from) => from === "@/components/block-kit")
function namedImports(tree: ts.SourceFile, isIt: (from: string) => boolean): ts.NamedImports | undefined {
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !isIt((statement.moduleSpecifier as ts.StringLiteral).text)) continue
    const names = statement.importClause?.namedBindings
    if (names && ts.isNamedImports(names)) return names
  }
}
const nameOf = (names: ts.NamedImports | undefined, imported: string) =>
  names?.elements.find((one) => (one.propertyName ?? one.name).text === imported && !one.isTypeOnly)?.name.text
function kitImageName(tree: ts.SourceFile) {
  const name = nameOf(kitImport(tree), "KitImage")
  return { name: name ?? "KitImage", isNew: !name }
}

/** One more in a list, written as the one before it stands. A comma at the end stays where it is. */
function addName(source: string, list: ts.NodeArray<ts.Node>, text: string): Edit {
  const last = list.at(-1)!
  const own = /(\r?\n)([ \t]*)$/.exec(source.slice(0, last.getStart()))
  return { at: last.getEnd(), by: own ? `,${own[1]}${own[2]}${text}` : `, ${text}` }
}

function hasField(source: string): boolean {
  const { fields, value } = readDefinition(source)
  return !fields || !!value(fields, BACKGROUND_FIELD)
}

/** The definition with the picture field, its words and its grey sample. Undefined: a part of it is written in a way that this cannot follow. */
export function defineBackground(source: string): string | undefined {
  const { tree, definition, fields, value, object } = readDefinition(source)
  const labels = object(value(definition, "fieldLabels")), sample = object(value(object(value(definition, "preview")), "primary"))
  const names = namedImports(tree, (from) => /(?:^|\/)primitives$/.test(from))
  if (!definition || !fields?.properties.length || value(fields, BACKGROUND_FIELD) || !sample || !names?.elements.length) return
  const image = nameOf(names, "image")
  const edits: Edit[] = [
    addName(source, fields.properties, `${BACKGROUND_FIELD}: ${image ?? "image"}().optional()`),
    sample.properties.length
      ? addName(source, sample.properties, `${BACKGROUND_FIELD}: ${SAMPLE}`)
      : { at: sample.getStart() + 1, by: ` ${BACKGROUND_FIELD}: ${SAMPLE} ` },
  ]
  if (!image) edits.push(addName(source, names.elements, "image"))
  const words = `"${BACKGROUND_PATH}": { en: "Background picture", fr: "Image d’arrière-plan" }`
  if (labels?.properties.length) edits.push(addName(source, labels.properties, words))
  else if (labels) edits.push({ at: labels.getStart() + 1, by: ` ${words} ` })
  else if (value(definition, "fieldLabels")) return
  else edits.push(addName(source, definition.properties, `fieldLabels: { ${words} }`))
  return edited(source, edits)
}
const SAMPLE = `{ url: "${PLACEHOLDER_IMAGE_URL}", width: 1200, height: 800, alt: "" }`

/** The definition of today plus exactly this one field: no field, list or name of the site owner went or changed. */
export function isOnlyBackgroundAdded(before: object, after: object): boolean {
  const rest = (definition: object) => {
    // What follows from the fields, and the samples, which the same Save can change.
    const { validator: _, preview: __, localizedSample: ___, primary, fieldLabels, ...others } = JSON.parse(JSON.stringify(definition)) as Record<string, unknown> & {
      primary?: { config?: { fields?: Record<string, unknown> } }; fieldLabels?: Record<string, unknown>
    }
    const { [BACKGROUND_FIELD]: field, ...fields } = primary?.config?.fields ?? {}
    const { [BACKGROUND_PATH]: ____, ...labels } = fieldLabels ?? {}
    return { hasField: !!field, facts: JSON.stringify([others, fields, labels]) }
  }
  const [was, is] = [rest(before), rest(after)]
  return !was.hasField && is.hasField && was.facts === is.facts
}
