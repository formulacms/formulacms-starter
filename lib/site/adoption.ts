import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { shippedHash } from "./shipped-hash"

/**
 * The adoption refusal (design 5.2 step 4, owner point 3). No site exists yet
 * in the world, so this is one simple case. A child that has no `site/` and
 * whose block files or global stylesheet are not exactly what its release
 * shipped is an older site, not a fresh start. It keeps working on its release.
 *
 * Only the files that `site/` replaces are looked at. A replaced favicon or an
 * added logo does not count. The generated registries are left out, because the
 * syncs rewrite them (Fable-5 finding 8). A fresh checkout whose line endings
 * Git converted is unchanged: the hash helper compares the committed bytes.
 */

export const ADOPTION_MESSAGE =
  "Start a new site from this release with create-formulacms-app, or clone the starter at this tag. Your current site keeps working on its current release."

const REPLACED_FILES = ["lib/blocks/blocks.manifest.json", "app/globals.css"]

/** Generated files, which a sync rewrites. The engine manifest names them too; this list is the floor. */
const GENERATED_FLOOR = [
  "convex/lib/blocks/index.ts",
  "lib/blocks/builder.ts",
  "components/blocks/block-registry.tsx",
  "components/blocks/block-sim-registry.tsx",
  "components/blocks/block-styles.css",
  "tweak-loc-modules.d.ts",
  "convex/lib/contentTypes/registry.generated.ts",
  "convex/lib/pages/pageTypes.generated.ts",
  "convex/lib/contentTypes/schemaArms.generated.ts",
  "convex/lib/contentTypes/inputShapes.generated.ts",
  "convex/lib/contentTypes/starterSelection.generated.ts",
  "components/content-types/renderers.generated.ts",
]

function isReplacedPath(path: string): boolean {
  return REPLACED_FILES.includes(path)
    || path.startsWith("components/blocks/")
    || /^convex\/lib\/blocks\/[^/]+\.ts$/.test(path)
}

/**
 * The files of a folder on disk. A name that starts with a dot is skipped:
 * nobody authored it (Finder's `.DS_Store`, the dot temporary file of a killed
 * write, an editor's swap file). Only this walk skips them. The paths that the
 * release shipped come from `starter.provenance.json` and stay checked, and no
 * write check uses this walk.
 */
function walk(root: string, directory: string, found: string[]): void {
  let entries
  try {
    entries = readdirSync(join(root, directory), { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) walk(root, path, found)
    else found.push(path)
  }
}

/** The generated files that the two registration syncs write (the engine manifest names them; the floor above stays). */
export function generatedPaths(root: string): Set<string> {
  const generated = new Set(GENERATED_FLOOR)
  try {
    const manifest = JSON.parse(readFileSync(join(root, "engine.manifest.json"), "utf8")) as { sharedRegistries?: { generated?: string[] }[] }
    for (const registry of manifest.sharedRegistries ?? []) for (const path of registry.generated ?? []) generated.add(path)
  } catch {
    /* the floor above stays */
  }
  return generated
}

/** The refusal text, or `null` when the child looks like a fresh start. */
export function adoptionRefusal(root: string): string | null {
  let provenance: Map<string, string>
  try {
    const value = JSON.parse(readFileSync(join(root, "starter.provenance.json"), "utf8")) as { files?: { target: string; outputSha256: string }[] }
    provenance = new Map((value.files ?? []).map((file) => [file.target, file.outputSha256]))
  } catch {
    return `${ADOPTION_MESSAGE}\nstarter.provenance.json is missing or unreadable, so formulacms cannot tell what this release shipped.`
  }
  const candidates = new Set<string>()
  for (const path of provenance.keys()) if (isReplacedPath(path)) candidates.add(path)
  const onDisk: string[] = []
  walk(root, "components/blocks", onDisk)
  walk(root, "convex/lib/blocks", onDisk)
  for (const path of [...onDisk, ...REPLACED_FILES]) if (isReplacedPath(path) && existsSync(join(root, path)) && !lstatSync(join(root, path)).isDirectory()) candidates.add(path)
  const generated = generatedPaths(root)
  for (const path of [...candidates].sort()) {
    if (generated.has(path)) continue
    const shipped = provenance.get(path)
    if (shipped === undefined || shippedHash(root, path) !== shipped) {
      return `${ADOPTION_MESSAGE}\nFirst difference found: ${path}.`
    }
  }
  return null
}
