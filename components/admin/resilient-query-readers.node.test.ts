import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, test } from "vitest"

/**
 * B162 guard. The Convex client runs a query again only after its LAST
 * subscriber leaves, and `useResilientQuery`'s "Try again" drops only the
 * readers that go through `useResilientQuery`. So a plain `useQuery`,
 * `useQueries` or `useQuery_experimental` reader of the same query, mounted at
 * the same time, keeps the subscription alive and makes "Try again" inert
 * (Settings › AI, J6). Every reader of a query that a `useResilientQuery`
 * reader also reads must go through `useResilientQuery`.
 *
 * KNOWN lists every remaining exception, one `file → queries` row each, with
 * why it is left (follow-up row B162a). A new offender fails; so does a stale
 * row.
 */
const root = path.resolve(__dirname, "../..")

const KNOWN = Object.entries({
  // Admin shell, mounted beside the page editor: the editor's "Try again" for
  // these reads stays inert until they convert (B162a).
  "components/admin/admin-shell.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/command-palette.tsx": ["api.cms.owner.getOwnerSession", "api.cms.settings.getSiteConfig"],
  "components/admin/sidebar.tsx": ["api.cms.owner.getOwnerSession"],
  // Inside the page editor while its link dialog is open (B162a).
  "components/admin/link-picker-dialog.tsx": ["api.cms.settings.getSiteConfig"],
  // The live preview frame is its own document with its own Convex client.
  "components/admin/live-preview-frame-runtime.tsx": ["api.cms.settings.getSiteConfig"],
  // Page editor only; the resilient getSettings reader is Settings › General.
  "components/admin/ai-writing/page-jobs.tsx": ["api.cms.settings.getSettings"],
  // Screens other than the resilient readers' (page editor, Settings › General,
  // Settings › AI, the public-site update rows); each mount site is not yet
  // proven separate (B162a).
  "app/(core)/admin/(authenticated)/menus/page.tsx": ["api.cms.owner.getOwnerSession"],
  "app/(core)/admin/(authenticated)/redirects/redirects-manager.tsx": ["api.cms.settings.getSiteConfig"],
  "components/admin/ai-settings.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/ai-writing/new-page-participant.tsx": ["api.cms.settings.getSiteConfig"],
  "components/admin/ai-writing/page-wizard.tsx": ["api.cms.settings.getSettings"],
  "components/admin/archive-list.tsx": ["api.cms.settings.getSiteConfig"],
  "components/admin/blocks/block-catalog-grid.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/blocks/block-lifecycle-panel.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/blocks/block-presentation-panel.tsx": ["api.cms.blocks.getPresentationCatalog", "api.cms.owner.getOwnerSession"],
  "components/admin/content-types/content-type-languages-card.tsx": ["api.cms.settings.getSiteConfig"],
  "components/admin/content-types/content-type-lifecycle-panel.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/email-settings.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/language-transition.tsx": ["api.cms.settings.getSettings"],
  "components/admin/menu/menu-editor.tsx": ["api.cms.owner.getOwnerSession", "api.cms.settings.getSiteConfig"],
  "components/admin/multilingual-languages-settings.tsx": ["api.cms.settings.getSettings"],
  "components/admin/new-page-ai-wizard.tsx": ["api.cms.owner.getOwnerSession", "api.cms.settings.getSettings", "api.cms.settings.getSiteConfig"],
  "components/admin/new-page-form.tsx": ["api.cms.owner.getOwnerSession", "api.cms.settings.getSiteConfig"],
  "components/admin/pages-list-client.tsx": ["api.cms.owner.getOwnerSession", "api.cms.revalidate.getRevalidationHealth", "api.cms.settings.getSiteConfig"],
  "components/admin/pages-list-row-actions.ts": ["api.cms.settings.getSiteConfig"],
  "components/admin/revalidation-diagnostics.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/submissions/mark-read-button.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/submissions/notification-actions.tsx": ["api.cms.owner.getOwnerSession"],
  "components/admin/trash-list.tsx": ["api.cms.settings.getSiteConfig"],
  "components/setup/setup-wizard.tsx": ["api.cms.owner.getOwnerSession", "api.cms.settings.getSettings"],
} satisfies Record<string, string[]>)
  // The starter leaves some of these files out.
  .filter(([file]) => existsSync(path.join(root, file)))
const SOURCE_DIRS = ["app", "components", "lib", "hooks"]
const HOOK_FILE = "components/admin/use-resilient-query.ts"
const API = String.raw`(api(?:\s*\.\s*\w+)+)`

function sourceFiles(): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    let entries
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(rel)
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        files.push(rel)
      }
    }
  }
  SOURCE_DIRS.forEach(walk)
  return files.sort()
}

const normalize = (ref: string) => ref.replace(/\s+/g, "")
const matches = (source: string, pattern: string) =>
  [...source.matchAll(new RegExp(pattern, "g"))].map((match) => normalize(match[1]))

/** Plain readers: `useQuery(api.X`, and `query: api.X` in a file that calls `useQueries(` or `useQuery_experimental(`. */
function plainReads(source: string): string[] {
  const reads = matches(source, String.raw`\buseQuery\(\s*${API}`)
  if (/\b(useQueries|useQuery_experimental)\(/.test(source))
    reads.push(...matches(source, String.raw`\bquery:\s*${API}`))
  return reads
}

function auditResilientReaders(files: string[], read: (file: string) => string) {
  const sources = new Map(files.map((file) => [file, read(file)]))
  const resilient = new Set<string>()
  for (const source of sources.values())
    matches(source, String.raw`\buseResilientQuery\(\s*${API}`).forEach((ref) => resilient.add(ref))
  const offenders: string[] = []
  for (const [file, source] of sources) {
    if (file === HOOK_FILE) continue
    for (const ref of new Set(plainReads(source)))
      if (resilient.has(ref)) offenders.push(`${file} → ${ref}`)
  }
  return { resilient: [...resilient].sort(), offenders: offenders.sort() }
}

describe("B162 every reader of a resiliently read query goes through useResilientQuery", () => {
  const { resilient, offenders } = auditResilientReaders(sourceFiles(), (file) =>
    readFileSync(path.join(root, file), "utf8")
  )
  const known = KNOWN.flatMap(([file, queries]) =>
    queries.map((ref) => `${file} → ${ref}`)
  )

  test("finds the resiliently read queries", () => {
    expect(resilient).toContain("api.cms.aiSettings.status")
    expect(resilient).toContain("api.cms.settings.getSiteConfig")
  })

  test("no other plain reader of those queries exists", () => {
    expect(offenders.filter((entry) => !known.includes(entry))).toEqual([])
  })

  test("every known exception still exists (no stale row)", () => {
    expect(known.filter((entry) => !offenders.includes(entry))).toEqual([])
  })

  test("the matcher sees multi-line and object-form readers", () => {
    const { offenders: seen } = auditResilientReaders(["a.tsx", "b.tsx", "c.tsx"], (file) =>
      ({
        "a.tsx": "useResilientQuery(\n  api.cms.x.y,\n  {}\n)",
        "b.tsx": "const r = useQuery(\n  api.cms.x.y\n)",
        "c.tsx": "const R = { s: { query: api.cms.x.y, args: {} } }\nuseQueries(R)",
      })[file]!
    )
    expect(seen).toEqual(["b.tsx → api.cms.x.y", "c.tsx → api.cms.x.y"])
  })
})

/**
 * B162 fix round 5 guard: "Try again" never remounts, so the local error needs
 * no global focus hold. A focus hold moved focus by remount or by a lingering
 * hold (rounds 2-4); none may come back into part-load-error.tsx.
 */
describe("B162 part-load-error.tsx holds no focus state outside its element", () => {
  const source = readFileSync(path.join(root, "components/admin/part-load-error.tsx"), "utf8")

  test("no module-level mutable state", () => {
    expect(source.match(/^(?:export\s+)?(?:let|var)\s/gm)).toBeNull()
    // The only top-level constant is the catchError boundary.
    expect([...source.matchAll(/^(?:export\s+)?const\s+(\w+)/gm)].map(([, name]) => name)).toEqual(["Boundary"])
    expect(source).toMatch(/^const Boundary = catchError\(PartErrorFallback\)$/m)
  })

  test("no MutationObserver and no document listener", () => {
    expect(source).not.toMatch(/MutationObserver/)
    expect(source).not.toMatch(/document\s*\.\s*addEventListener/)
  })
})
