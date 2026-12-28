import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { siteCss } from "@/lib/site/generated-outputs"
import { spacingScreenSizes } from "./responsive-spacing"

/** Tailwind's installed defaults followed by this application's theme overrides. */
export async function readSpacingScreenSizes(root: string) {
  const require = createRequire(join(root, "package.json"))
  const defaults = await readFile(require.resolve("tailwindcss/theme.css"), "utf8")
  return spacingScreenSizes(defaults, siteCss(root))
}
