import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"

// PostCSS is a dependency of the Tailwind plugin, not a direct dependency.
const postcss = createRequire(createRequire(resolve("package.json")).resolve("@tailwindcss/postcss"))("postcss")
type TailwindPlugin = Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>
export type CssRoot = Parameters<NonNullable<TailwindPlugin["Once"]>>[0]

/**
 * The text of `app/globals.css` (the admin) or of `app/site.css` (the public pages and the previews), with the files
 * that `app/site.css` imports put in. The style files of a site owner stay out: a rule of the owner may win over ours.
 */
export function stylesheetText(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/^@import "\.\/([\w.-]+)";$/gm, (_line, name: string) =>
      // `pnpm blocks:sync` writes the generated file in app/ alone; the starter copy of site.css has none beside it.
      stylesheetText(join(name === "site-styles.generated.css" ? "app" : dirname(path), name)))
    .replace(/^@import "\.\.\/site\/(?:styles\/|shadcn\.css).*\n/gm, "")
}

const compiled = new Map<string, Promise<CssRoot>>()
/** What the browser gets for this text, made once for each text: a starter copy has the text of its source. Only read it. */
export function compileStylesheet(css: string): Promise<CssRoot> {
  const made = compiled.get(css) ?? postcss([tailwind({ base: process.cwd(), optimize: false })])
    .process(css, { from: resolve("app/globals.css") }).then(({ root }: { root: CssRoot }) => root) as Promise<CssRoot>
  compiled.set(css, made)
  return made
}
