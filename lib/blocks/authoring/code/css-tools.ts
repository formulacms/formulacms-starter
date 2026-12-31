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
