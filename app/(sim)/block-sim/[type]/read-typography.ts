import { readFile } from "node:fs/promises"
import path from "node:path"
import { siteColours } from "@/lib/blocks/authoring/style-values"
import { buildDesignSystemInventory } from "@/lib/design-system/inventory"
import { ownColours } from "@/lib/blocks/visual-tweak/own-colours"
import { blockPaths } from "@/lib/site/paths"
import { siteCss } from "@/lib/site/generated-outputs"
import { TYPOGRAPHY_ROLES } from "@/lib/blocks/visual-tweak/capabilities"
import {
  typographyTokenName,
  type TypographyTokenValues,
  type TypographyProperty,
} from "@/lib/blocks/visual-tweak/typography"

/** Fixed public CSS input for the existing dev-only simulator server component. */
export async function readSimulatorTypography(): Promise<TypographyTokenValues> {
  return simulatorTypographyFromSource(siteCss(process.cwd()))
}

/** The site's colours, with the ones of `site/styles`, and the block's own ones. */
export async function readSiteColours(type?: string) {
  const site = siteColours(siteCss(process.cwd()))
  if (!type) return site
  const source = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), blockPaths(type).renderer), "utf8")
  return [...site, ...ownColours(source, site)]
}

/** Inventory owns declaration identity/context; this read path never writes. */
export function simulatorTypographyFromSource(
  source: string
): TypographyTokenValues {
  const inventory = buildDesignSystemInventory([
    { path: "app/globals.css", content: source },
  ])
  const values: TypographyTokenValues = {}
  for (const role of TYPOGRAPHY_ROLES) {
    const roleValues: Partial<Record<TypographyProperty, string>> = {}
    for (const property of [
      "font-size",
      "line-height",
      "letter-spacing",
    ] as const) {
      const name = typographyTokenName(role, property)
      const named = inventory.declarations.filter(
        (entry) => entry.name === name
      )
      const inSite = (entry: (typeof named)[number]) => entry.layerPath[0] === "site-public"
      // Tailwind makes the class from the last @theme, and the one of the site comes last.
      const own = named.findLast((entry) => inSite(entry) && entry.atRuleContext.at(-1)?.name === "theme")
      const declarations = named.filter((entry) => !inSite(entry))
      if (own) roleValues[property] = own.value
      else if (
        declarations.length === 1 &&
        declarations[0].atRuleContext.length === 1 &&
        declarations[0].atRuleContext[0].name.toLowerCase() === "theme" &&
        declarations[0].atRuleContext[0].params.trim() === "inline" &&
        declarations[0].layerPath.length === 0 &&
        declarations[0].selectorPath.length === 0
      )
        roleValues[property] = declarations[0].value
    }
    values[role] = roleValues
  }
  return values
}
