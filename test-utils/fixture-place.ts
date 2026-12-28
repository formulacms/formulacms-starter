import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll } from "vitest"
import { BLOCK_REGISTRATION_PATHS, manifestToRegistrations, readManifest, syncRegistration } from "@/lib/blocks/authoring/registration"
import { CONTENT_TYPE_REGISTRATION_FILES, readContentTypeManifest, syncContentTypeRegistration } from "@/lib/content-types/authoring/registration"
import { LIBRARY_BLOCK_MANIFEST, LIBRARY_CONTENT_TYPE_MANIFEST } from "@/lib/site/list-source"

const sourceRoot = process.cwd()

/** Give an isolated tooling fixture the same explicit identity as a checkout. */
export function writeFixturePlace(root: string, place: "mother" | "child" = "mother"): void {
  mkdirSync(join(root, ".formulacms"), { recursive: true })
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place }))
}

/** Preserve the real list when a verifier fixture supplies only renderer files. */
export function writeFixtureBlockList(root: string): void {
  const directory = join(root, "lib/blocks")
  mkdirSync(directory, { recursive: true })
  copyFileSync(join(sourceRoot, "lib/blocks/blocks.manifest.json"), join(directory, "blocks.manifest.json"))
}

const libraryRoots: string[] = []
afterAll(() => { for (const root of libraryRoots) rmSync(root, { recursive: true, force: true }) })

/** An empty project of formulacms itself: new blocks and content types get the paths of this repository, not those of a site. */
export function libraryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "library-"))
  libraryRoots.push(root)
  writeFixturePlace(root)
  return root
}

let library: Promise<Record<string, string>> | undefined

/** The generated files with the lists, the parts and the styles of formulacms. In a site, those of the checkout name
 * the blocks and the files of the site owner. In this repository they are the files of the checkout. */
export function libraryGeneratedFiles(): Promise<Record<string, string>> {
  return library ??= (async () => {
    const root = libraryRoot()
    const paths = [...BLOCK_REGISTRATION_PATHS, ...Object.values(CONTENT_TYPE_REGISTRATION_FILES)].filter((path) => existsSync(join(sourceRoot, path)))
    // The index of style files names each one that exists.
    const styles = readdirSync(join(sourceRoot, "components/blocks")).filter((name) => name.endsWith(".custom.css")).map((name) => `components/blocks/${name}`)
    copyPaths(root, [LIBRARY_BLOCK_MANIFEST, LIBRARY_CONTENT_TYPE_MANIFEST, "app/globals.css", ...styles, ...paths])
    await syncRegistration(manifestToRegistrations(await readManifest(root)), { root })
    await syncContentTypeRegistration(await readContentTypeManifest(root), { root })
    const files = Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), "utf8")]))
    return files
  })()
}

function copyPaths(root: string, paths: readonly string[]): void {
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(join(sourceRoot, path), join(root, path), { recursive: true })
  }
}

/** Copies files and folders of the checkout into a temporary project, each generated file as formulacms ships it. */
export async function copyLibraryPaths(root: string, paths: readonly string[]): Promise<void> {
  copyPaths(root, paths)
  for (const [path, text] of Object.entries(await libraryGeneratedFiles()))
    if (paths.some((copied) => path === copied || path.startsWith(`${copied}/`))) writeFileSync(join(root, path), text)
}
