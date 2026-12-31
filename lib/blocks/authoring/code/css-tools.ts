import { createRequire } from "node:module"
import { join } from "node:path"
import type tailwind from "@tailwindcss/postcss"

// PostCSS and Lightning CSS come with the Tailwind plugin that builds the site. They are no packages of their own here.
type Plugin = Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>
export type CssRoot = Parameters<NonNullable<Plugin["Once"]>>[0]
export type CssNode = CssRoot["nodes"][number]
export type CssRule = Extract<CssNode, { type: "rule" }>
export type CssAtRule = Extract<CssNode, { type: "atrule" }>
export type CssDeclaration = Extract<CssNode, { type: "decl" }>

/** `require` as the installed Tailwind plugin has it. */
export const pluginRequire = () => createRequire(createRequire(join(process.cwd(), "package.json")).resolve("@tailwindcss/postcss"))

/** The rules of a style sheet. It throws for a text that is no CSS. */
export const readCss = (css: string): CssRoot => (pluginRequire()("postcss") as { parse: (css: string) => CssRoot }).parse(css)

/** The parts of a value between its commas or its spaces. Those in brackets and quotes stay together. */
export function splitCss(value: string, by: "," | " "): string[] {
  const { list } = pluginRequire()("postcss") as { list: { comma: (text: string) => string[]; space: (text: string) => string[] } }
  return by === "," ? list.comma(value) : list.space(value)
}

export const cssString = String.raw`"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'`
/** The pieces of CSS that tell its files. A comment, a string and a sign after a backslash are each one piece, as CSS reads them. */
const cssPieces = new RegExp([String.raw`/\*[^]*?\*/|\\[^]|type\(\s*(?:${cssString})\s*\)|(image-set\(|@(?:import|reference)\b)|([;{}/])`,
  String.raw`(?<![\w-])url\(\s*(?:(${cssString})\s*|((?:[^"'()\\]|\\[^])*))\)|(${cssString})`].join("|"), "gi")
const unescaped = (text: string) => text.replace(/\\(?:([\da-f]{1,6})\s?|\r?\n|([^]))/gi, (_, code?: string, sign = "") => code ? String.fromCodePoint(parseInt(code, 16)) : sign)
/** Each address in CSS, with its place. A string is one only `after` one of these: `image-set(`, `@import` or `@reference`. */
export function addressesIn(css: string) {
  const found: { address: string; after: string; start: number; end: number }[] = []
  let after = ""
  for (const { 0: { length }, 1: opens, 2: ends, 3: quoted, 4: bare, 5: string, index } of css.matchAll(cssPieces)) {
    if (opens || ends) after = opens ?? ""
    const written = (quoted ?? (after ? string : undefined))?.slice(1, -1) ?? bare?.trim()
    if (written !== undefined) found.push({ address: unescaped(written), after, start: index, end: index + length })
  }
  return found
}
/** The addresses of files. A picture in the text itself and a part of the same page stay. */
export const filesIn = (css: string) => addressesIn(css).filter(({ address }) => !/^(?:data:image\/|#)/i.test(address))
export const withoutFiles = (css: string, by: string) => filesIn(css).reduceRight((text, { start, end }) => text.slice(0, start) + by + text.slice(end), css)

/** Whether CSS has a rule that gives a look, also in a group such as `@layer` or `@media`. The steps of an animation give none. */
export function hasRule(css: CssRoot): boolean {
  let found = false
  css.walkRules(rule => { if (rule.nodes.length && !(rule.parent?.type === "atrule" && /keyframes$/i.test((rule.parent as CssAtRule).name))) found = true })
  return found
}

/** Whether the build of the site can read this CSS. One wrong sign would stop `pnpm build`. */
export function canBeBuilt(css: string): boolean {
  const lightning = createRequire(pluginRequire().resolve("@tailwindcss/node"))("lightningcss") as { transform: (options: { filename: string; code: Uint8Array; errorRecovery: boolean }) => unknown }
  try {
    lightning.transform({ filename: "pasted.css", code: Buffer.from(css), errorRecovery: false })
    return true
  } catch {
    return false
  }
}
