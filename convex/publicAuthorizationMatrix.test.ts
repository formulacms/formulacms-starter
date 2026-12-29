/// <reference types="vite/client" />
import { existsSync } from "node:fs"
import { stderr } from "node:process"
import { afterEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"
import { readReleaseFacts, type ReleaseFacts } from "../lib/site/release-facts"
import { SOURCE_REPOSITORY_MARKER } from "../scripts/lib/source-repository"
import { coreRows } from "../test-utils/authorization-matrix/core"
import { coreLanguageRows } from "../test-utils/authorization-matrix/core_language"
import { coreMultilingualRows } from "../test-utils/authorization-matrix/core_multilingual"
import { contentRows } from "../test-utils/authorization-matrix/content"
import { integrationsRows } from "../test-utils/authorization-matrix/integrations"
import { defineRow, MATRIX_STATES, setupModuleLanguageState, stateLabel } from "../test-utils/authorization-matrix/harness"
import type {
  AuthorizationRow,
  FunctionKind,
} from "../test-utils/authorization-matrix/harness"

/**
 * Vite resolves the actual modules in this checkout, including non-ignored
 * untracked source modules. In a generated app it resolves that app's own
 * present modules. The API proxy and generated declarations are not an
 * inventory; exported registrations in loaded function modules are.
 */
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})
// Generic presentation coverage uses a test catalog and test blocks, not a shipped one.
vi.mock("./lib/blocks/presentations", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentations")>()
  const { testPresentationReaders } = await import("../test-utils/presentation-catalog")
  return testPresentationReaders(actual, "fixture-hero")
})

vi.mock("./lib/blocks/presentationRendererInventory", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentationRendererInventory")>()
  return {
    ...actual,
    hasOwnedBlockPresentationRenderer: (type: string, id: string) =>
      (type === "fixture-hero" && id === "centered") ||
      actual.hasOwnedBlockPresentationRenderer(type, id),
  }
})

const functionModules = import.meta.glob([
  "./**/*.ts",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
  "!./_generated/**",
  "!./**/convex.config.ts",
  "!./auth.config.ts",
  "!./schema.ts",
])
const testModules = import.meta.glob("./**/*.ts")

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

type Registration = ((...args: never[]) => unknown) & {
  isPublic?: boolean
  isQuery?: boolean
  isMutation?: boolean
  isAction?: boolean
}
type PublicFunction = { name: string; kind: FunctionKind }
const moduleOf = (name: string) => name.slice(0, name.lastIndexOf(":"))

/**
 * Splits off the functions that the site owner added: their file is not in the
 * release list and no row names their module. They have no row, so the owner
 * gets a message. Everything is ours, the full check, in the source repository,
 * when the list is missing or damaged, and when a function file of the list is
 * gone, because it can stand in the site under another name.
 */
function splitByOwner(
  discovered: readonly PublicFunction[],
  facts: ReleaseFacts,
  rowNames: readonly string[],
): { ours: PublicFunction[]; owners: PublicFunction[] } {
  const full = !facts.sure || facts.deleted.some((path) => /^convex\/.*(?<!\.test)\.ts$/.test(path))
  const added = new Set(full ? [] : facts.added)
  const ourModules = new Set(rowNames.map(moduleOf))
  const isOwners = ({ name }: PublicFunction) => added.has(`convex/${moduleOf(name)}.ts`) && !ourModules.has(moduleOf(name))
  return { ours: discovered.filter((entry) => !isOwners(entry)), owners: discovered.filter(isOwners) }
}

const siteFacts = (): ReleaseFacts => existsSync(SOURCE_REPOSITORY_MARKER)
  ? { sure: false, reason: "This is the source repository: every function is ours." }
  : readReleaseFacts(process.cwd())

const ownerMessage = (owners: readonly PublicFunction[]) =>
  `Anyone can call these functions of yours: ${owners.map(({ name, kind }) => `${name} (${kind})`).join(", ")}. ` +
  "Check in each one who may read or write before your site goes live."

async function discoverPublicFunctions(): Promise<PublicFunction[]> {
  const discovered: PublicFunction[] = []
  for (const [modulePath, load] of Object.entries(functionModules)) {
    const exports = (await load()) as Record<string, unknown>
    for (const [exportName, value] of Object.entries(exports)) {
      const registration = value as Registration | null
      if (typeof registration !== "function" || registration.isPublic !== true) {
        continue
      }
      const kind = registration.isQuery
        ? "query"
        : registration.isMutation
          ? "mutation"
          : registration.isAction
            ? "action"
            : null
      if (!kind) throw new Error(`Unclassified public function: ${modulePath}:${exportName}`)
      discovered.push({ name: `${modulePath.slice(2, -3)}:${exportName}`, kind })
    }
  }
  return discovered.sort((left, right) => left.name.localeCompare(right.name))
}

function assertOneExecutableRowPerPublicFunction(
  discovered: readonly PublicFunction[],
  rows: readonly Pick<AuthorizationRow, "name" | "kind">[],
): void {
  const actual = new Map(discovered.map((entry) => [entry.name, entry.kind]))
  // A generated app can omit an entire source-only module. Retain rows for
  // modules present in this checkout, so an export removed from a present
  // function module remains a stale-row failure.
  const presentModules = new Set(Object.keys(functionModules).map((path) => path.slice(2, -3)))
  const covered = new Map(rows.filter(({ name }) =>
    presentModules.has(name.slice(0, name.lastIndexOf(":")))
  ).map((entry) => [entry.name, entry.kind]))
  const missing = discovered.filter(({ name }) => !covered.has(name)).map(({ name }) => name)
  const stale = rows.filter(({ name }) =>
    presentModules.has(name.slice(0, name.lastIndexOf(":"))) && !actual.has(name)
  ).map(({ name }) => name)
  const wrongKind = rows.filter(({ name, kind }) => actual.has(name) && actual.get(name) !== kind)
    .map(({ name, kind }) => `${name}:${kind} expected ${actual.get(name)}`)
  const duplicate = rows.filter(({ name }, index) => rows.findIndex((row) => row.name === name) !== index)
    .map(({ name }) => name)
  if (missing.length || stale.length || wrongKind.length || duplicate.length) {
    throw new Error(
      `Public authorization matrix mismatch: discovered=${discovered.length}, covered=${covered.size}, ` +
      `missing=${missing.length} [${missing.join(", ")}]; stale=[${stale.join(", ")}]; ` +
      `wrongKind=[${wrongKind.join(", ")}]; duplicate=[${duplicate.join(", ")}]`,
    )
  }
}

// This setup read requires owner + enabled AI, but deliberately not readiness.
// Exercise it with the same replaced-owner actors and read-only checks as every
// other row, in all shared module/language states, both AI-off and AI-on.
const providerModelsRow = defineRow({
  name: "cms/aiSettings:providerModels",
  kind: "query",
  scenarios: MATRIX_STATES.flatMap((state) => [false, true].map((aiEnabled) => ({
    label: stateLabel(state) + (aiEnabled ? "/ai-enabled" : ""),
    setup: async (t) => {
      await setupModuleLanguageState(t, state)
      if (aiEnabled) await t.run(async (ctx) => {
        const modules = await ctx.db.query("cmsModuleState").unique()
        const enabledModules = [...(modules?.enabledModules ?? []), { moduleId: "ai", configVersion: 1 }]
        if (modules) await ctx.db.patch("cmsModuleState", modules._id, { enabledModules })
        else await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules })
      })
    },
    call: (actor) => actor.query(api.cms.aiSettings.providerModels, { provider: "openai" }),
    outcomes: {
      owner: aiEnabled ? { value: [] } : { error: "CMS_MODULE_DISABLED" },
      signedOut: { error: "UNAUTHENTICATED" },
      unrelated: { error: "CMS_OWNER_REQUIRED" },
      former: { error: "CMS_OWNER_REQUIRED" },
    },
    readOnly: true,
  }))),
})

const rows: AuthorizationRow[] = [
  ...coreRows, ...coreLanguageRows, ...coreMultilingualRows,
  ...contentRows, ...integrationsRows, providerModelsRow,
]
const presentModules = new Set(Object.keys(functionModules).map((path) => path.slice(2, -3)))
const executableRows = rows.filter(({ name }) =>
  presentModules.has(name.slice(0, name.lastIndexOf(":")))
)

test.each([
  { saved: "https://saved.example.test/", fallback: "https://env.example.test/", expected: "https://saved.example.test" },
  { saved: "", fallback: "https://env.example.test/", expected: "https://env.example.test" },
  { saved: undefined, fallback: "https://env.example.test/", expected: "https://env.example.test" },
  { saved: "", fallback: "", expected: "" },
])("admin menu origin uses saved=$saved, fallback=$fallback", async ({ saved, fallback, expected }) => {
  vi.stubEnv("SITE_URL", fallback)
  const identity = { subject: "menu-origin-owner", tokenIdentifier: "menu-origin-owner" }
  const t = convexTest({ schema, modules: testModules, ownerIdentity: identity })
  const owner = t.withIdentity(identity)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Menu origin", timezone: "UTC", defaultLocale: "en",
  })
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    if (saved === undefined) await ctx.db.delete("siteSettings", settings._id)
    else await ctx.db.patch("siteSettings", settings._id, { siteUrl: saved })
  })
  expect(await owner.query(api.cms.menus.getConfiguredSiteUrl, {})).toBe(expected)
})

describe("public Convex authorization matrix", () => {
  test("every discovered public query, mutation, and action has one executable row", async () => {
    const discovered = await discoverPublicFunctions()
    const { ours, owners } = splitByOwner(discovered, siteFacts(), rows.map(({ name }) => name))
    // Not console.warn: Vitest hides the console of a green test when an AI agent runs it.
    if (owners.length) stderr.write(`\n${ownerMessage(owners)}\n\n`)
    expect(ours.length).toBeGreaterThan(0)
    assertOneExecutableRowPerPublicFunction(ours, rows)
  })

  test("a function in a file of the site owner gives a message; one in a file of the release still needs a row", () => {
    const facts = { sure: true, added: ["convex/bookings.ts", "convex/cms/menus.ts"], deleted: ["convex/old.test.ts"], changed: ["convex/cms/pages.ts"] } as unknown as ReleaseFacts
    const seats = { name: "bookings:seatsOf", kind: "query" } as const
    const written = { name: "cms/pages:ownersNew", kind: "mutation" } as const
    const named = { name: "cms/menus:ownersNew", kind: "query" } as const
    const all = [seats, written, named]
    const split = (now: ReleaseFacts) => splitByOwner(all, now, ["cms/menus:list"])

    expect(split(facts)).toEqual({ ours: [written, named], owners: [seats] })
    expect(ownerMessage([seats])).toBe("Anyone can call these functions of yours: bookings:seatsOf (query). Check in each one who may read or write before your site goes live.")
    // The full check: a damaged or missing list, and a release file that is gone.
    expect(split({ sure: false, reason: "damaged" })).toEqual({ ours: all, owners: [] })
    expect(split({ ...facts, deleted: ["convex/cms/media.ts"] } as ReleaseFacts)).toEqual({ ours: all, owners: [] })
  })

  test("a discovered public function without a row fails closed", async () => {
    const discovered = await discoverPublicFunctions()
    const allRows = discovered.map(({ name, kind }) => ({ name, kind }))
    const omitted = allRows[0]!
    expect(() => assertOneExecutableRowPerPublicFunction(discovered, allRows.slice(1)))
      .toThrow(`missing=1 [${omitted.name}]`)
  })

  for (const row of executableRows) {
    test(row.name, async () => {
      await row.run(testModules)
    })
  }
})
