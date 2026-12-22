import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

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
