/** The themes of one container of a block: a class on its tag. Without one the container follows the page. */
export const CONTAINER_THEMES = ["dark", "light"] as const
export type ContainerTheme = (typeof CONTAINER_THEMES)[number]

// CSS has no selector for "the nearest of two", so this counts the changes of theme from the page inwards: dark, but not
// in light in dark, but yes in dark in that, and so on, for four changes. `:where()` keeps the weight of one class.
const inside = (path: string, except = "") => `:not(:where(${path}, ${path} *)${except})`
const NEAREST = inside(".dark .light", inside(".dark .light .dark", inside(".dark .light .dark .light")))

/** What `dark:` adds to a class: it counts where the nearest container with a theme, or else the page, is dark.
 *  app/globals.css has the same text (colour-panel.test.tsx), and the styles of a site take it over (generated-outputs.ts). */
export const darkVariant = (weight: "is" | "where" = "is") => `:${weight}(.dark, .dark *)${NEAREST}`

/** The line for a site that has one of its own for `dark:`: that one comes later than ours, so ours must come again after it.
 *  Undefined for a site without a line, and for a rule that is not about the class `dark`: that one stays. */
export function darkVariantAfter(css: string): string | undefined {
  const own = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@custom-variant\s+dark\s*(?:\(\s*([^;]*?)\s*\)\s*;|\{\s*([^{}]*?)\s*\{\s*@slot\s*;?\s*\}\s*\})/g)].at(-1)
  const weight = /^&:(is|where)\((?:\.dark\s*,\s*)?\.dark \*\)$/.exec(own?.[1] ?? own?.[2] ?? "")?.[1]
  return weight && `@custom-variant dark (&${darkVariant(weight as "is" | "where")});`
}
