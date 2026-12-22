import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, test } from "vitest"

/**
 * Guard for decided-list item 10 (Icons B1): the system icon map and the brand
 * logos stay out of the public client bundle. A "use client" module pulls in
 * everything it imports, so no client module under components/blocks or
 * app/(public) may reach `system-icon-map` or `brand-icons`, directly or
 * through other repository files.
 *
 * Covers: static `import ... from` / `export ... from` and `import("...")`
 * specifiers that are relative or use the "@/" alias, followed transitively
 * through repository files.
 * Misses: client modules outside those two folders (the admin editor imports
 * render-helpers from components/admin, so the admin client bundle does carry
 * the map; only the public bundle is guarded); specifiers built at run time;
 * other path aliases; what the bundler finally emits (check the build output
 * for that).
 */
const root = path.resolve(__dirname, "../..")
const TARGETS = ["components/blocks/system-icon-map", "components/blocks/brand-icons"]
const SCOPES = ["components/blocks", "app/(public)"]
const EXT = [".ts", ".tsx"]

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (EXT.includes(path.extname(name)) && !/\.(test|d)\.tsx?$/.test(name))
      out.push(full)
  }
  return out
}

const isClient = (source: string) =>
  /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use client["']/.test(source)

function specifiers(source: string): string[] {
  const found: string[] = []
  const re = /(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g
  for (const m of source.matchAll(re)) found.push(m[1] ?? m[2] ?? m[3])
  return found
}

function resolveModule(from: string, spec: string): string | undefined {
  let base: string
  if (spec.startsWith("@/")) base = path.join(root, spec.slice(2))
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec)
  else return undefined
  for (const candidate of [base, ...EXT.map((e) => base + e), ...EXT.map((e) => path.join(base, "index" + e))])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  return undefined
}

const rel = (file: string) => path.relative(root, file).split(path.sep).join("/")

/** First import chain from `start` to a target, or undefined. */
function chainToTarget(start: string): string[] | undefined {
  const seen = new Set<string>([start])
  const queue: string[][] = [[start]]
  while (queue.length) {
    const chain = queue.shift()!
    const file = chain[chain.length - 1]
    for (const spec of specifiers(readFileSync(file, "utf8"))) {
      const next = resolveModule(file, spec)
      if (!next || seen.has(next)) continue
      const nextRel = rel(next).replace(/\.tsx?$/, "")
      if (TARGETS.includes(nextRel)) return [...chain, next]
      seen.add(next)
      queue.push([...chain, next])
    }
  }
  return undefined
}

describe("system icons stay out of the public client bundle", () => {
  const files = SCOPES.flatMap((scope) => walk(path.join(root, scope)))
  const clientFiles = files.filter((f) => isClient(readFileSync(f, "utf8")))

  test("the guard sees the repository (at least one client module is scanned)", () => {
    expect(files.length).toBeGreaterThan(10)
    expect(files.map(rel)).toContain("components/blocks/render-helpers.tsx")
    expect(files.some((f) => rel(f).startsWith("app/(public)/"))).toBe(true)
    expect(clientFiles.length).toBeGreaterThan(0)
  })

  test("the walker finds a known chain (render-helpers reaches the map)", () => {
    const chain = chainToTarget(path.join(root, "components/blocks/render-helpers.tsx"))
    expect(chain?.map(rel)).toEqual([
      "components/blocks/render-helpers.tsx",
      "components/blocks/system-icon-map.tsx",
    ])
  })

  test("no client module under components/blocks or app/(public) reaches the icon map", () => {
    const offenders = clientFiles
      .map((f) => chainToTarget(f))
      .filter((c): c is string[] => c !== undefined)
      .map((c) => c.map(rel).join(" -> "))
    expect(offenders).toEqual([])
  })

  test("BlockIcon's own module and the map are Server Components", () => {
    for (const f of ["components/blocks/render-helpers.tsx", "components/blocks/system-icon-map.tsx", "components/blocks/brand-icons.tsx"])
      expect(isClient(readFileSync(path.join(root, f), "utf8")), f).toBe(false)
  })
})
