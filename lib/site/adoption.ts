import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { PUBLIC_PART_NAMES } from "./generated-outputs"
import { LIBRARY_CONTENT_TYPE_MANIFEST } from "./list-source"
import { shippedHash, shippedKind } from "./shipped-hash"

/**
 * The adoption refusal (design 5.2 step 4, owner point 3). No site exists yet
 * in the world, so this is one simple case. A child that has no `site/` and
 * whose block files or global stylesheet are not exactly what its release
 * shipped is an older site, not a fresh start. It keeps working on its release.
 * The look of the public site has its own refusal (`movedLookRefusal`): there the
 * site owner can bring each change into `site/`, so the message says how.
 *
 * Only the files that `site/` replaces are looked at. A replaced favicon or an
 * added logo does not count. The generated registries are left out, because the
 * syncs rewrite them (Fable-5 finding 8). A fresh checkout whose line endings
 * Git converted is unchanged: the hash helper compares the committed bytes.
 */

export const ADOPTION_MESSAGE =
  "Start a new site from this release with create-formulacms-app, or clone the starter at this tag. Your current site keeps working on its current release."

const REPLACED_FILES = ["lib/blocks/blocks.manifest.json"]

/**
 * Release 0.5.8 took the look of the public site out of these files. A change of
 * the site owner in one of them would stay in the project, and no visitor would
 * see it. `gone`: 0.5.8 has no such file. `shows`: a changed file is fine once it
 * has these texts, because then it shows what is in `site/`.
 */
type MovedLook = { path: string; to: string; gone?: true; shows?: readonly string[] }
const HEADER = "site/header/index.tsx"
const MOVED_LOOK: readonly MovedLook[] = [
  { path: "components/public/site-header.tsx", to: HEADER, gone: true },
  { path: "components/public/site-header-fit.tsx", to: HEADER, gone: true },
  { path: "components/public/header-auth-controls.tsx", to: "site/header/account-buttons.tsx", gone: true },
  { path: "components/public/mobile-nav.tsx", to: "site/header/phone-menu.tsx", gone: true },
  { path: "components/public/navigation/main-nav.tsx", to: "site/header/main-menu.tsx", gone: true },
  { path: "components/public/navigation/locale-switcher.tsx", to: "site/header/language-switcher.tsx", gone: true },
  { path: "components/public/footer.tsx", to: "site/footer/index.tsx", gone: true },
  { path: "app/globals.css", to: "site/styles/tokens.css (colours, corners, fonts) or a new .css file beside it (other rules). A colour in the old `:root` that `[data-public-ui]` set again, such as --primary, coloured the admin and the 404 page of app/not-found.tsx, no other public page. For the admin, put it back into app/globals.css; that 404 page takes its colours from site/styles/tokens.css now" },
  ...PUBLIC_PART_NAMES.map((name) => ({ path: `components/ui/${name}.tsx`, to: `site/parts/ui/${name}.tsx. If the admin needs them too, put them back into components/ui/${name}.tsx after that` })),
  { path: "lib/i18n/public-messages.ts", to: "site/text/ (one file for each language), but the words of the contact form into CONTACT_FORM_MESSAGES in lib/i18n/public-message-catalog.ts", shows: ["site/text.generated"] },
  { path: "app/(public)/[locale]/layout.tsx", to: "", shows: ["/site.css", "public-site-chrome.server", "site/fonts.generated", "data-public-ui"] },
  { path: "components/public/public-site-shell.tsx", to: "", shows: ["site/parts.generated"] },
  { path: "app/not-found.tsx", to: "", shows: ["/site.css", "data-public-ui"] },
  { path: "components.json", to: "", shows: ["site/shadcn.css", "@/site/parts/ui"] },
]
/** The first copy takes `lib/fonts.ts` as it is. Only a path beside that file would point to nothing in `site/`. */
const FONTS = "lib/fonts.ts"

function movedLookRefusal(root: string, provenance: ReadonlyMap<string, string>): string | null {
  const text = (path: string) => readFileSync(join(root, path), "utf8")
  const changed = (path: string) => shippedHash(root, path) !== (provenance.get(path) ?? null)
  const isFile = (path: string) => shippedKind(root, path) === "file"
  const twoVersions = (path: string) => /^<{7} /m.test(text(path))
  const lines = MOVED_LOOK.flatMap(({ path, to, gone, shows }) => {
    if (!changed(path) || (shows && isFile(path) && shows.every((part) => text(path).includes(part)) && !(to && twoVersions(path)))) return []
    if (gone) return [`- ${path}: this release does not use this file. Move it out of the project, run \`pnpm site:first-copies\` again, then bring your changes into ${to}.`]
    if (to) return [`- ${path}: the public site does not take its look from this file any more. Keep a copy outside the project, put the file of this release in its place, run \`pnpm site:first-copies\` again, then bring your changes into ${to}.`]
    return [`- ${path}: your file does not use what is in site/ (${shows!.join(", ")}). Take the file of this release, add your changes to it, then run \`pnpm site:first-copies\` again.`]
  })
  if (changed(FONTS) && (!isFile(FONTS) || /["'`](?:\.|@)\//.test(text(FONTS).replace(/^\s*\/\/.*$/gm, ""))))
    lines.push(`- ${FONTS}: this file names a file beside it. Keep a copy outside the project, put the file of this release in its place, run \`pnpm site:first-copies\` again, then bring your fonts into site/fonts.ts and the font files into site/fonts/.`)
  // Git moves a changed footer or menu into its template, and the first copy takes the template from there.
  for (const path of provenance.keys())
    // `changed` asks Git, and a release has about 2,000 files: it comes last.
    if (isFile(path) && twoVersions(path) && changed(path) && !lines.some((line) => line.startsWith(`- ${path}: `)))
      lines.push(`- ${path}: a Git merge left two versions of some lines in this file. Keep the right lines, then run \`pnpm site:first-copies\` again.`)
  return lines.length === 0 ? null : [
    "This site changed files that no longer decide how the public site looks. formulacms does not guess where the changes belong, so visitors would lose them. Do this for each file:",
    ...lines,
    "While a Git merge is open, `git checkout MERGE_HEAD -- <file>` gives the file of this release. `git merge --abort` ends the merge. It brings back what you committed, so commit your work first.",
  ].join("\n")
}

/** Generated files, which a sync rewrites. The engine manifest names them too; this list is the floor. */
const GENERATED_FLOOR = [
  "convex/lib/blocks/index.ts",
  "lib/blocks/builder.ts",
  "components/blocks/block-registry.tsx",
  "components/blocks/block-sim-registry.tsx",
  "components/blocks/block-styles.css",
  "lib/site/parts.generated.tsx",
  "app/site-styles.generated.css",
  "lib/site/chrome.generated.tsx",
  "lib/site/fonts.generated.ts",
  "lib/site/scripts.generated.ts",
  "lib/site/text.generated.ts",
  "convex/lib/siteTables.generated.ts",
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

/** A content type of the site owner: the old list has it, and the first copy does not take it, so the site would lose it. */
function ownContentType(root: string, copied: readonly string[]): string | undefined {
  let entries: { type: string }[]
  try {
    entries = JSON.parse(readFileSync(join(root, LIBRARY_CONTENT_TYPE_MANIFEST), "utf8"))
  } catch {
    // The first-copy list imports this file, so the step does not start without it. Two versions have their own message below.
    return undefined
  }
  return entries.find(({ type }) => !copied.includes(type))?.type
}

/** The refusal text, or `null` when the child looks like a fresh start. `copiedTypes`: the content types that the first copy takes. */
export function adoptionRefusal(root: string, copiedTypes: readonly string[]): string | null {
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
  const own = ownContentType(root, copiedTypes)
  if (own !== undefined) return `${ADOPTION_MESSAGE}\nFirst difference found: your content type "${own}" in ${LIBRARY_CONTENT_TYPE_MANIFEST}.`
  return movedLookRefusal(root, provenance)
}
