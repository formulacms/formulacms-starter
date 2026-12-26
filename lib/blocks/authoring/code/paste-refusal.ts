import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import type { __unstable__loadDesignSystem as LoadDesignSystem } from "tailwindcss"
import { colourProperties } from "./dark-colours"
import type { pasteRefusals } from "./emit"
import type { Lost } from "./not-copied"
import { classParts } from "./paint-containment"
import { isSyntaxError, type BlockTree } from "./tree"

// Never a block, a text or a picture.
const inert = /^(?:script|style|link|meta|title|template)$/
const elements = (node: D.ParentNode) =>
  node.childNodes.filter((child): child is D.Element => "tagName" in child && !inert.test(child.tagName))

function* all(node: D.ParentNode): Generator<D.Element> {
  for (const child of node.childNodes) if ("tagName" in child) {
    yield child
    yield* all(child)
  }
}

// A whole document keeps its own body. Any other paste is read as a part of one, like the converter does.
const read = (code: string) => /<body[\s>]/i.test(code)
  ? parse(code, { sourceCodeLocationInfo: true }) : parseFragment(code)
const bodyOf = (page: D.ParentNode) => [...all(page)].find(({ tagName }) => tagName === "body")

const looseText = (node: D.ParentNode) => node.childNodes.some(child => "value" in child && child.value.trim())

/** A text, picture or link that stands in no table and in no caption. */
const outsideTable = (node: D.ParentNode): boolean => looseText(node) || elements(node).some(child =>
  /^(?:a|img|svg|picture|video)$/.test(child.tagName) ||
  !/^(?:table|figcaption)$/.test(child.tagName) && outsideTable(child))

/** Two or more page parts side by side, below the wrappers that hold only one element. A header is no such part. */
function severalParts(body: D.ParentNode) {
  let parts = elements(body)
  while (parts.length === 1 && !/^(?:section|header|footer|main|article|form)$/.test(parts[0].tagName) &&
    elements(parts[0]).length) parts = elements(parts[0])
  return parts.filter(part => /^(?:footer|main)$/.test(part.tagName) ||
    part.tagName === "section" && [...all(part)].some(({ tagName }) => /^h[1-6]$/.test(tagName))).length > 1
}

/** A dialog, also in a wrapper that holds nothing else. The page does not show it by itself. */
const isDialog = (part: D.Element): boolean => part.tagName === "dialog" ||
  !looseText(part) && elements(part).length > 0 && elements(part).every(isDialog)
const shown = (node: D.ParentNode) => elements(node).filter(part => !isDialog(part))
const allShown = (node: D.ParentNode): D.Element[] => shown(node).flatMap(part => [part, ...allShown(part)])
const textOf = (node: D.ParentNode): string => node.childNodes.map(child =>
  "value" in child ? child.value : "childNodes" in child ? textOf(child) : "").join(" ").replace(/\s+/g, " ").trim()

/** The paste is one site header, site footer or menu bar, below the wrappers that hold only this element. */
function siteHeaderOrFooter(body: D.ParentNode) {
  let around = body, parts = shown(body)
  while (parts.length === 1 && !looseText(around) && !/^(?:section|header|footer|nav|main|article|form)$/.test(parts[0].tagName))
    parts = shown(around = parts[0])
  if (parts.length !== 1 || looseText(around)) return false
  const [{ tagName, attrs }] = parts, inside = allShown(parts[0])
  const count = (names: RegExp) => inside.filter(part => names.test(part.tagName)).length
  if (tagName === "header") return !count(/^h[12]$/) && (count(/^nav$/) > 0 || count(/^a$/) > 2)
  if (tagName !== "nav") return tagName === "footer"
  const label = attrs.find(({ name }) => name === "aria-label")?.value ?? ""
  // A nav with a heading can be a list of people. AI sees that.
  if (count(/^h[1-6]$/) || /breadcrumb|pagination|progress/i.test(label)) return false
  const names = inside.filter(part => /^(?:a|button)$/.test(part.tagName)).map(textOf).filter(Boolean)
  return !names.length || names.filter(name => /^(?:\d+|prev|previous|next|«|»)$/i.test(name)).length * 2 < names.length
}

// The theme and utilities of the site, through the installed Tailwind that draws the preview.
async function siteDesign() {
  const app = join(process.cwd(), "app")
  const plugin = createRequire(join(process.cwd(), "package.json")).resolve("@tailwindcss/postcss")
  const tailwind: { __unstable__loadDesignSystem: (css: string, options: { base: string }) =>
    ReturnType<typeof LoadDesignSystem> } = createRequire(plugin)("@tailwindcss/node")
  return tailwind.__unstable__loadDesignSystem(readFileSync(join(app, "globals.css"), "utf8"), { base: app })
}

const classesOf = ({ tagName, attrs }: D.Element) =>
  inert.test(tagName) ? [] : attrs.find(({ name }) => name === "class")?.value.split(/\s+/).filter(Boolean) ?? []
const stylesOf = (page: D.ParentNode) => [...all(page)].filter(({ tagName }) => tagName === "style")
/** The names of classes in the paste's own style elements. */
const ownNames = (page: D.ParentNode) => new Set([...stylesOf(page).flatMap(({ childNodes }) =>
  childNodes.map(child => "value" in child ? child.value : "")).join("\n").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(([, name]) => name))

/** Fewer than one third of the different class names are known. Names of the paste's own style element are not. */
async function withoutTailwind(page: D.ParentNode, body: D.ParentNode) {
  const names = [...new Set([...all(body)].flatMap(classesOf))]
  // Without any class and any style there is no look to lose.
  if (!names.length) return stylesOf(page).length > 0
  const own = ownNames(page)
  const rules = (await siteDesign()).candidatesToCss(names)
  return names.filter((name, i) => rules[i] && !own.has(name)).length * 3 < names.length
}

/**
 * The one judge of an HTML paste, before the conversion. It counts the elements as pasted: `tree` has
 * already lost forms and hidden parts, and only says whether the syntax holds and the paste is mostly a form.
 */
export async function pasteRefusal(code: string, { warnings }: BlockTree): Promise<keyof typeof pasteRefusals | undefined> {
  if (warnings.some(warning => isSyntaxError(warning) || warning.code === "paste-over-budget")) return
  const page = read(code)
  const body = bodyOf(page) ?? page
  const roots = elements(body)
  if (siteHeaderOrFooter(body)) return "code.siteHeaderOrFooter"
  if ([...all(body)].some(({ tagName }) => tagName === "table") && !outsideTable(body)) return "code.onlyTable"
  if (warnings.some(({ code }) => code === "form-mostly")) return "code.mostlyForm"
  if (roots.length > 1 || looseText(body) || severalParts(body)) return "code.severalBlocks"
  if (await withoutTailwind(page, body)) return "code.noTailwind"
}

// A size, such as the wrong `text-md`, and an opacity of Tailwind 3 are no colour.
const colourName = new RegExp(`^(?:${colourProperties})-(?!(?:\\d?x[sl]|sm|md|lg)$|opacity-)([a-z][\\w-]*)(?:/.+)?$`)

/** No colour, though it stands where one can: a shadow, and what Bootstrap and the like write. */
const noColour = /^(?:(?:inset-)?shadow-[^/]+|border-radius|text-(?:medium|uppercase))$/

const shorter = (word: string) => [word, ...Array.from(word, (_, i) => word.slice(0, i) + word.slice(i + 1))]
/** The colours and fonts of the prepared paste (`code`) that Tailwind cannot draw with the theme of this site, such as `layer` in
 * `bg-layer`; no misspelling such as `outline-nones`: one letter away from a class that sets no colour. In the list of Tailwind
 * a colour takes the opacity 100. A class that the paste as it came defines in a style element is lost too, because a block
 * has no such element. It has its whole name, as a shadow has: what it sets is not known. */
export async function undrawnNames(paste: string, code: string): Promise<Lost[]> {
  const own = ownNames(read(paste))
  const named = [...all(parseFragment(code, { sourceCodeLocationInfo: true }))].flatMap(tag => classesOf(tag).flatMap(token => {
    const { name } = classParts(token)
    const [key, value] = own.has(name) || noColour.test(name) ? ["style" as const, name] : name.startsWith("font-") ? ["font" as const, /^font-([a-z][\w-]*)$/.exec(name)?.[1]] : ["colour" as const, colourName.exec(name)?.[1]]
    return value ? [{ token, name, key, value, at: tag.sourceCodeLocation?.startOffset ?? 0 }] : []
  }))
  if (!named.length) return []
  const design = await siteDesign(), rules = design.candidatesToCss(named.map(({ token }) => token))
  const lost = named.filter((_, i) => !rules[i])
  const known = new Set(lost.length ? design.getClassList().flatMap(([name, { modifiers }]) => modifiers.includes("100") ? [] : shorter(name)) : [])
  return lost.flatMap(({ name, key, value, at }) => !own.has(name) && shorter(name).some(part => known.has(part)) ? [] : [{ key, value, at }])
}
