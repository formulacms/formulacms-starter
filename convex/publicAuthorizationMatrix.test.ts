/// <reference types="vite/client" />
import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"
import { isActiveContentType } from "./lib/contentTypes"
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
// Generic presentation coverage uses a test catalog, not a shipped Hero style.
vi.mock("./lib/blocks/presentations", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentations")>()
  const { testPresentationReaders } = await import("../test-utils/presentation-catalog")
  return testPresentationReaders(actual, "hero-with-image")
})

vi.mock("./lib/blocks/presentationRendererInventory", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentationRendererInventory")>()
  return {
    ...actual,
    hasOwnedBlockPresentationRenderer: (type: string, id: string) =>
      (type === "hero-with-image" && id === "centered") ||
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
    expect(discovered.length).toBeGreaterThan(0)
    assertOneExecutableRowPerPublicFunction(discovered, rows)
  })

  test("a discovered public function without a row fails closed", async () => {
    const discovered = await discoverPublicFunctions()
    const allRows = discovered.map(({ name, kind }) => ({ name, kind }))
    const omitted = allRows[0]!
    expect(() => assertOneExecutableRowPerPublicFunction(discovered, allRows.slice(1)))
      .toThrow(`missing=1 [${omitted.name}]`)
  })

  for (const row of executableRows) {
    // These rows assert the owned Hero presentation/installed authoring contract.
    const needsHero = [
      "cms/blocks:getPresentationCatalog",
      "cms/blocks:setPresentationArchived",
      "cms/blocks:getBlockAuthoringState",
    ].includes(row.name)
    const profile = blockProfile(needsHero ? ["hero-with-image"] : [])
    test(row.name, {
      ...profile,
      skip: profile.skip || (row.name === "cms/pages:getPublicByline" && !isActiveContentType("author")),
    }, async () => {
      await row.run(testModules)
    })
  }
})
