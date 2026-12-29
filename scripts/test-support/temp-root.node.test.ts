import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import setup from "./temp-root.global-setup"

let previousExitCode: typeof process.exitCode
beforeEach(() => {
  previousExitCode = process.exitCode
})
afterEach(() => {
  process.exitCode = previousExitCode
})

test("isolates temp files and removes its root even when teardown rejects a leak", () => {
  const previous = {
    TMPDIR: process.env.TMPDIR,
    TMP: process.env.TMP,
    TEMP: process.env.TEMP,
  }
  const teardown = setup()
  const root = tmpdir()
  try {
    expect(basename(root)).toMatch(/^formulacms-vitest-/)
    for (const key of ["TMPDIR", "TMP", "TEMP"] as const)
      expect(process.env[key]).toBe(root)
    mkdtempSync(join(root, "planted-leak-"))
  } finally {
    expect(teardown).toThrow(
      /Leaked test temporary paths \(1\):\nplanted-leak-/
    )
  }
  expect(existsSync(root)).toBe(false)
  expect(process.exitCode).toBe(1)
  for (const key of ["TMPDIR", "TMP", "TEMP"] as const)
    expect(process.env[key]).toBe(previous[key])
})

test("allows only the named Node and tsx runtime caches and removes them", () => {
  const teardown = setup()
  const root = tmpdir()
  mkdirSync(join(root, "node-compile-cache"))
  mkdirSync(join(root, "tsx-1000"))
  teardown()
  expect(existsSync(root)).toBe(false)
})

test("rejects cache lookalikes", () => {
  const teardown = setup()
  const root = tmpdir()
  mkdirSync(join(root, "tsx-fixture"))
  expect(teardown).toThrow(/tsx-fixture/)
  expect(existsSync(root)).toBe(false)
  expect(process.exitCode).toBe(1)
})

// Real case: a closed terminal or a stopped job ends the run without teardown.
test.each([
  ["a closed terminal", 'process.kill(process.pid, "SIGHUP"); setInterval(() => {}, 1000)', 129],
  ["process.exit()", "process.exit(143)", 143],
])("removes its root after %s", (_label, end, status) => {
  const base = mkdtempSync(join(tmpdir(), "temp-root-end-"))
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `const m = await import("./scripts/test-support/temp-root.global-setup.ts"); (m.default.default ?? m.default)(); ${end}`,
      ],
      { encoding: "utf8", env: { ...process.env, TMPDIR: base }, timeout: 20_000 }
    )
    expect(result.stdout).toContain("[temp-root] created")
    expect(result.status, result.stderr).toBe(status)
    expect(
      readdirSync(base).filter((name) => name.startsWith("formulacms-vitest-"))
    ).toEqual([])
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
