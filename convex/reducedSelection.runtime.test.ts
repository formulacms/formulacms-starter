import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import {
  CONTENT_TYPES,
  isActiveContentType,
  REGISTERED_CONTENT_TYPES,
} from "./lib/contentTypes"
import { STARTER_CONTENT_TYPES } from "./lib/contentTypes/starterSelection"

const starterRoot = join(dirname(fileURLToPath(import.meta.url)), "..")
const releaseSelectionPath = join(starterRoot, "starter.selection.json")
const generatedStarter = existsSync(releaseSelectionPath)
const generatedTest = generatedStarter ? test : test.skip
const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(join(starterRoot, path), "utf8")) as T
// The source repository keeps a stale copy of the selection file; only a
// generated starter (package name `formulacms-starter`) holds the curated list.
const isStarterPackage =
  readJson<{ name?: string }>("package.json").name === "formulacms-starter"
// A site cloned from the starter keeps that name. After its first copies, its
// content types are its own list, not the list of the release.
const hasFirstCopies = existsSync(
  join(starterRoot, "site/.formulacms/first-copies.json")
)

describe("generated starter — curated content-type selection", () => {
  generatedTest("surfaces exactly the curated content types", () => {
    const curated: readonly string[] = STARTER_CONTENT_TYPES
    if (isStarterPackage && !hasFirstCopies) {
      expect(curated).toEqual(
        readJson<{ contentTypes: string[] }>("starter.selection.json")
          .contentTypes
      )
    }
    expect(CONTENT_TYPES).toEqual(curated)
    expect(curated.every(isActiveContentType)).toBe(true)

    // No unselected arm ships: every registered type is a curated one.
    expect([...REGISTERED_CONTENT_TYPES].sort()).toEqual([...curated].sort())
  })
})
