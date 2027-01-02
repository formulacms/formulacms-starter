import { colourOf, palette } from "../authoring/code/dark-version"
import { siteColours, type SiteColour } from "../authoring/style-values"
import type { ClassTweakOperation } from "./class-operations"
import { colourName, withoutProperty } from "./spacing-operation"

/** The classes in the text of a block without their variants and `!`: also conditional ones, and those of a list of classes. */
function utilities(source: string) {
  const words = source.match(/(?:[^\s"'`[\]]|\[[^\]\s]*\])+/g) ?? []
  return words.map((word) => word.replace(/^(?:(?:[^:[\]()]|\[[^\]]*\]|\([^)]*\))+:)+/, "").replace(/^!|!$/g, ""))
}

const withoutOpacity = (name: string) => name.replace(/\/(?:\d+(?:\.\d+)?|\[[\d.]+%?\])$/, "")

/** The colours that a block has in its classes and that are not colours of the site, in the order of the block. */
export function ownColours(source: string, site: readonly SiteColour[]): SiteColour[] {
  const names = new Set(utilities(source).flatMap((utility) => /shadow-[[(]/.test(utility) ? [] : colourOf(utility, undefined, true)?.value ?? []))
  return [...names].filter((name) => !/^(?:transparent|current|inherit)$/.test(name) && !site.some((colour) => colour.name === name)).map((name) => ({
    name, own: true, value: palette.get(name) ?? (name.startsWith("(") ? `var(${name.slice(1, -1).replace(/^color:/, "")})` : name.slice(1, -1).replace(/^color:/, "").replaceAll("_", " ")),
  }))
}

/** Save takes the colours that the menu offers. Also the ones that keep dark mode as it was or that Undo gives back:
 *  a class that the block has, or had before the first Save, and nothing from round it (`inherit`, `transparent`).
 *  Of the classes for the line of a border it takes the two that the editor adds, the one that takes the ring of a part away, and those of the block. */
export function refusedColour(operations: readonly ClassTweakOperation[], source: string, original: string, css: string): string | undefined {
  const site = siteColours(css)
  const offered = new Set([...site.filter(({ second }) => !second), ...ownColours(`${source} ${original}`, site)].map(({ name }) => name))
  const had = new Set(utilities(`${source} ${original}`))
  return operations.flatMap((operation) => /^(?:colour|line):/.test(operation.group) && operation.kind === "class.replace" ? operation.next : []).find((next) => {
    const [utility] = utilities(next)
    return !had.has(utility!) && !/^(?:dark:(?:rich:)?text-inherit|(?:dark:)?bg-transparent|(?:dark:)?(?:hover:)?border(?:-[trbl])?-transparent|border(?:-none)?|ring-0)$/.test(next) &&
      !offered.has(withoutOpacity(colourName(withoutProperty(utility!))))
  })
}
