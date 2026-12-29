import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { afterEach, expect, test, vi } from "vitest"
import { writeFixturePlace } from "@/test-utils/fixture-place"
import { watchSiteModels } from "./watch-site-models"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const descriptor = "site/blocks/late/descriptor.ts"
function site() {
  const root = mkdtempSync(join(tmpdir(), "watch-site-models-"))
  roots.push(root)
  writeFixturePlace(root, "child")
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true })
    // As an editor and FormulaCMS save: a new file takes the place of the old one.
    writeFileSync(join(root, `${path}.tmp`), text)
    renameSync(join(root, `${path}.tmp`), join(root, path))
  }
  const index = join(root, "convex/lib/blocks/index.ts")
  write("convex/lib/blocks/index.ts", "export {}\n")
  for (const list of ["blocks", "content-types"]) write(`site/${list}.manifest.json`, "[]\n")
  utimesSync(index, 1, 1)
  return { root, write, index }
}

test.each([descriptor, "site/tables/late.ts"])("a change in %s, newer than the watch, gives a file of convex/ a new time", async (model) => {
  const { write, index } = site()
  const changed: string[] = []
  const watcher = watchSiteModels(roots[0]!, (type) => changed.push(type))!
  try {
    write(model, "export const late = 1\n")
    write("site/blocks/late/renderer.tsx", "export const Late = 1\n")
    await wait(600)
    write("site/blocks/late/renderer.tsx", "export const Late = 2\n")
    await wait(600)
    expect(statSync(index).mtimeMs).toBe(1000)
    write(model, "export const late = 2\n")
    await vi.waitFor(() => expect(statSync(index).mtimeMs).toBeGreaterThan(1000), { timeout: 5000 })
    expect(readFileSync(index, "utf8")).toBe("export {}\n")
    // The drawing is checked again after a change of the block, never for a table.
    expect(new Set(changed)).toEqual(new Set(["late"]))
  } finally { watcher.close() }
})

test("a folder that cannot be read gives one warning and never stops the start", () => {
  const { root, write } = site()
  write(descriptor, "export const late = 1\n")
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const folder = join(root, "site/blocks/late")
  chmodSync(folder, 0)
  try { expect(watchSiteModels(root)).toBeUndefined() } finally { chmodSync(folder, 0o700) }
  expect(warn).toHaveBeenCalledOnce()
  expect(warn.mock.lastCall![0]).toMatch(/^\[formulacms\] Changes in site\/ may need a restart to reach Convex: [^\n]+$/)
  warn.mockRestore()
})

test("a link in the place of the file of convex/ sends no new time outside the site", async () => {
  const { root, write, index } = site()
  write(descriptor, "export const late = 1\n")
  const outside = join(root, "outside.ts")
  renameSync(index, outside)
  symlinkSync(outside, index)
  const watcher = watchSiteModels(root)!
  try {
    write(descriptor, "export const late = 2\n")
    await wait(600)
    expect(statSync(outside).mtimeMs).toBe(1000)
  } finally { watcher.close() }
})
