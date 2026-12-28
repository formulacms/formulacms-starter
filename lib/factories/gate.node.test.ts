import { execFile } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FIXTURE_PROSE_TYPE, fixtureProseType } from "@/test-utils/fixture-blocks"
import { copyLibraryPaths, writeFixturePlace } from "@/test-utils/fixture-place"
import { RELEASE_GENERATED_FILES } from "../modules/generated-files"
import { CREATION_RECORD_PATH } from "../content-types/authoring/recovery"
import { definitionProblemLines } from "./definitions"
import { factoryChecksReport, runFactoryChecks, siteFilesFailureMessage } from "./gate"
import * as despec from "../blocks/authoring/despec"
import { admitBlockSpec } from "../blocks/authoring/factory-policy"
import { parseBlockSpecJson, persistBlockSpec, updateBlockType } from "../blocks/authoring/persist"
import { scaffoldBlock, type BlockSpec, type FieldSpec } from "../blocks/authoring/scaffold"
import { verifyBlock } from "../blocks/authoring/verify"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

// The gate runs on a temporary copy of the files it reads, so no test edits
// the real tree.
const repo = join(import.meta.dirname, "../..")
const { sharedRegistries } = JSON.parse(
  readFileSync(join(repo, "engine.manifest.json"), "utf8")
) as { sharedRegistries: { manifest: string; generated: string[] }[] }
const FILES = [
  "package.json",
  "tsconfig.json",
  "engine.manifest.json",
  ...RELEASE_GENERATED_FILES,
  // The block style index lists the style files that exist, so the copy needs them.
  ...readdirSync(join(repo, "components/blocks")).filter((name) => name.endsWith(".custom.css")).map((name) => `components/blocks/${name}`),
  ...sharedRegistries.flatMap(({ manifest, generated }) => [
    manifest,
    ...generated,
  ]),
]

// The definitions row imports both registries from the copy, so it also
// needs their import closure and a resolvable convex package.
const REGISTRY_CLOSURE = [
  "lib/modules/catalog.ts",
  "lib/modules/catalog-validation.ts",
  "lib/modules/types.ts",
  "convex/lib/blocks",
  "convex/lib/contentTypes",
  "convex/lib/definitions",
  "convex/lib/richtext",
  "convex/lib/pages/storageFields.ts",
  "convex/lib/pages/types.ts",
  "lib/forms/contact.ts",
]

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true })
})

async function copyOfTree(more: string[] = []): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "factory-gate-")))
  roots.push(root)
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "dir")
  // The files of formulacms: a site has its own lists beside them, and generated files that follow those.
  await copyLibraryPaths(root, [...REGISTRY_CLOSURE, ...FILES, ...more])
  writeFixturePlace(root)
  return root
}

/** A text section that the site owner made, whatever shipped blocks the site still has. */
const TEXT_SPEC = parseBlockSpecJson(JSON.stringify({
  type: FIXTURE_PROSE_TYPE, label: "Long text", description: "A long text", icon: "FileText", group: "body-copy",
  primary: { kind: "group", fields: {
    heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } },
    body: { kind: "richText", config: { profile: "full" } },
  } },
}))
const TEXT_PATH = "convex/lib/blocks/fixtureProse.ts"
async function copyWithText(): Promise<string> {
  const root = await copyOfTree()
  await persistBlockSpec(TEXT_SPEC, { root })
  return root
}

function edit(root: string, file: string, from: string, to: string) {
  const path = join(root, file)
  const text = readFileSync(path, "utf8")
  expect(text).toContain(from)
  writeFileSync(path, text.replace(from, to))
}

function snapshot(root: string) {
  return FILES.map((file) => existsSync(join(root, file))
    ? readFileSync(join(root, file), "utf8")
    : null)
}

describe("factory gate", () => {
  it("refuses a hand-written parent outside a named repeated item", async () => {
    const root = await copyWithText()
    const path = TEXT_PATH
    edit(root, path, 'import { group, richText } from "./primitives"', 'import { group, list, richText } from "./primitives"')
    edit(root, path, 'const primary = group({', 'const primary = group({\n  cards: list(group({ title: richText({ contract: "title", heading: { role: "itemTitle" } }) }), { max: 4 }),')
    edit(root, path, 'heading: { role: "blockTitle" }', 'heading: { role: "blockTitle", parent: "primary.cards.title" }')
    const checks = await runFactoryChecks(root)
    const failure = checks.find(({ name }) => name === "Content-type and block definitions")?.failure
    expect(failure).toContain("parent outside repeated item")
  })
  it("recommends typecheck after content-type sync, before commit, and keeps block repair unchanged", () => {
    const contentTypes = siteFilesFailureMessage("content-types", ["example.ts"])
    expect(contentTypes).toMatch(/Run pnpm content-types:sync\.[\s\S]*Run pnpm typecheck\.[\s\S]*Review the changes, then commit/)
    expect(siteFilesFailureMessage("blocks", ["example.ts"])).toContain(
      "  1. Run pnpm blocks:sync.\n  2. Review the changes, then commit them.\n  3. Run pnpm check:factories again."
    )
    expect(siteFilesFailureMessage("blocks", ["example.ts"])).not.toContain("typecheck")
  })

  it.each(["sharedFieldKeys", "localizedFieldKeys", "pathPrefix"] as const)(
    "fails the definitions row for manifest %s drift while registration stays current",
    async (property) => {
      const root = await copyOfTree()
      const path = join(root, "convex/lib/contentTypes/content-types.manifest.json")
      const manifest = JSON.parse(readFileSync(path, "utf8")) as Array<{
        type: string; sharedFieldKeys: string[]; localizedFieldKeys: string[]; pathPrefix?: string
      }>
      const entry = manifest.find(({ type }) => type === "page")!
      if (property !== "pathPrefix") entry[property].push("venueNote")
      else entry.pathPrefix = "unique-page-prefix"
      writeFileSync(path, JSON.stringify(manifest, null, 2))
      const before = snapshot(root)
      const checks = await runFactoryChecks(root)
      const failure = checks.find(({ name }) => name === "Content-type and block definitions")?.failure
      expect(failure).toContain(property !== "pathPrefix"
        ? `${property === "sharedFieldKeys" ? "shared" : "localized"} validator fields do not match manifest.`
        : "descriptor pathPrefix does not match manifest.")
      expect(failure).toContain('Content type "page"')
      expect(failure).toContain(property === "pathPrefix" ? 'field "pathPrefix"' : 'field "venueNote"')
      expect(checks.find(({ name }) => name === "Content-type registration")?.failure).toBeUndefined()
      expect(snapshot(root)).toEqual(before)
    }
  )

  it("reports a missing generated registry as stale with sync repair and writes nothing", async () => {
    const root = await copyOfTree()
    const missing = "convex/lib/contentTypes/registry.generated.ts"
    rmSync(join(root, missing), { force: true })
    const before = snapshot(root)
    const checks = await runFactoryChecks(root)
    const failure = checks.find(({ name }) => name === "Content-type registration")?.failure
    expect(failure).toContain(missing)
    expect(failure).toContain("Run pnpm content-types:sync.")
    expect(failure).not.toContain("could not run")
    expect(failure).not.toContain("ENOENT")
    expect(existsSync(join(root, missing))).toBe(false)
    expect(snapshot(root)).toEqual(before)
  })

  it("sync --check reports a missing generated registry with repair guidance", async () => {
    const root = await copyOfTree()
    const missing = "convex/lib/contentTypes/registry.generated.ts"
    rmSync(join(root, missing), { force: true })
    const before = snapshot(root)
    const result = await promisify(execFile)(process.execPath, [
      "--import", "tsx", join(repo, "scripts/sync-content-type-registration.ts"), "--check",
    ], { cwd: root }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error: { code: number; stdout: string; stderr: string }) => error
    )
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(missing)
    expect(result.stderr).toContain("Run pnpm content-types:sync.")
    expect(result.stderr).toContain("Run pnpm typecheck.")
    expect(result.stderr).not.toContain("ENOENT")
    expect(existsSync(join(root, missing))).toBe(false)
    expect(snapshot(root)).toEqual(before)
  })

  it("refuses an unknown module requirement through the copied registry loader", async () => {
    const root = await copyOfTree()
    const path = "convex/lib/blocks/index.ts"
    const registry = readFileSync(join(root, path), "utf8")
    const entry = registry.match(/^  "[a-z0-9-]+": [A-Za-z0-9_]+Def,\n/m)
    expect(entry).not.toBeNull()
    edit(root, path, entry![0], entry![0].replace(/: ([A-Za-z0-9_]+Def),/, ': { ...$1, requiresModule: "unknown-module" },'))
    const checks = await runFactoryChecks(root)
    const failure = checks.find((check) => check.name === "Content-type and block definitions")?.failure
    expect(failure).toContain("requiresModule")
    expect(failure).toContain("module-requirement")
  })

  it("passes on the clean tree", async () => {
    const report = factoryChecksReport(await runFactoryChecks(await copyOfTree()))
    expect(report).toEqual({
      passed: true,
      text: "Factory checks passed: Release-owned generated files, Interrupted content-type creation, Content-type and block definitions, Block registration, Content-type registration, Interrupted block change.",
    })
  })

  it("runs every check, reports every failure with its repair, and writes nothing", async () => {
    const root = await copyOfTree()
    // Remove the first registered block, whatever its name: shipped blocks
    // are examples an owner may delete or replace.
    const registry = readFileSync(
      join(root, "convex/lib/blocks/index.ts"),
      "utf8"
    )
    const entry = registry.match(/^  "[a-z0-9-]+": [A-Za-z0-9_]+Def,\n/m)
    expect(entry).not.toBeNull()
    edit(root, "convex/lib/blocks/index.ts", entry![0], "")
    edit(root, "convex/lib/pages/pageTypes.generated.ts", '  "page",\n', "")
    edit(
      root,
      "lib/modules/catalog.generated.ts",
      "\n",
      "\n// edited by hand\n"
    )
    const before = snapshot(root)

    const checks = await runFactoryChecks(root)
    const { passed, text } = factoryChecksReport(checks)

    expect(snapshot(root)).toEqual(before)
    expect(passed).toBe(false)
    expect(checks.map(({ name, failure }) => [name, !!failure])).toEqual([
      ["Release-owned generated files", true],
      ["Interrupted content-type creation", false],
      ["Content-type and block definitions", false],
      ["Block registration", true],
      ["Content-type registration", true],
      ["Interrupted block change", false],
    ])
    const [release, , , blocks, contentTypes] = checks.map(
      ({ failure }) => failure!
    )
    // Release class: restore from the release tag.
    expect(release).toContain(
      "lib/modules/catalog.generated.ts (changed by hand)"
    )
    expect(release).toContain(
      "git checkout <release-tag> -- lib/modules/catalog.generated.ts"
    )
    // Site class: regenerate with the registry's command; never restore.
    expect(blocks).toContain("  convex/lib/blocks/index.ts")
    expect(blocks).toContain("Run pnpm blocks:sync.")
    expect(blocks).toContain("Never restore these files from a release tag.")
    expect(blocks).not.toContain("git checkout")
    expect(contentTypes).toContain("  convex/lib/pages/pageTypes.generated.ts")
    expect(contentTypes).toContain("Run pnpm content-types:sync.")
    expect(contentTypes).toContain("own content types.")
    expect(text).toContain(
      "3 of 6 factory checks failed: Release-owned generated files, Block registration, Content-type registration."
    )
  })

  it("reports a check that cannot run as a failure", async () => {
    const root = await copyOfTree()
    writeFileSync(join(root, "lib/blocks/blocks.manifest.json"), "{}")
    const checks = await runFactoryChecks(root)
    expect(checks.map(({ failure }) => !!failure)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
    ])
    expect(checks[3]!.failure).toContain(
      "lib/blocks/blocks.manifest.json is not a valid block manifest."
    )
  })

  it("names the manifest and its repair when a manifest holds conflict markers", async () => {
    const root = await copyOfTree()
    const manifest = join(root, "lib/blocks/blocks.manifest.json")
    writeFileSync(manifest, `<<<<<<< HEAD\n${readFileSync(manifest, "utf8")}`)
    const [, , , blocks] = await runFactoryChecks(root)
    expect(blocks!.failure).toContain(
      "Could not read lib/blocks/blocks.manifest.json:"
    )
    expect(blocks!.failure).toContain(
      "keeping both sides' entries, then run pnpm blocks:sync."
    )
  })

  // The command loads more modules than the gate; none may read a manifest while it loads.
  it.each([
    ["lib/blocks/blocks.manifest.json", "pnpm blocks:sync"],
    ["convex/lib/contentTypes/content-types.manifest.json", "pnpm content-types:sync"],
  ])("the shipped command names %s and its repair when it holds conflict markers", async (path, repair) => {
    const root = await copyOfTree(["components", "convex", "lib", "messages"])
    mkdirSync(join(root, "scripts"))
    copyFileSync(join(repo, "scripts/check-factories.ts"), join(root, "scripts/check-factories.ts"))
    writeFileSync(join(root, path), `<<<<<<< HEAD\n${readFileSync(join(root, path), "utf8")}`)
    const run = promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/check-factories.ts"], { cwd: root })
    // The second one is the site folder, which this copy does not have.
    await expect(run).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(new RegExp(`Could not read ${path}: [^]*then run ${repair}\\.[^]*2 of 7 factory checks failed`)),
    })
  })

  it("names --recover while a content-type creation is interrupted", async () => {
    const root = await copyOfTree()
    mkdirSync(join(root, ".formulacms/local"), { recursive: true })
    writeFileSync(
      join(root, CREATION_RECORD_PATH),
      JSON.stringify({ type: "event", startedAt: "", files: [] })
    )
    const checks = await runFactoryChecks(root)
    expect(checks[1]!.name).toBe("Interrupted content-type creation")
    expect(checks[1]!.failure).toContain(
      "Run pnpm content-type:new -- --recover."
    )
    expect(checks[1]!.failure).toContain(CREATION_RECORD_PATH)
    expect(factoryChecksReport(checks).passed).toBe(false)
  })

  it("fails the definitions row on a broken descriptor and still runs the other rows", async () => {
    const root = await copyOfTree()
    edit(
      root,
      "convex/lib/contentTypes/page.ts",
      "  sharedValidator: v.object({}),\n",
      "  sharedValidator: v.object({ status: v.optional(v.string()) }),\n"
    )
    const checks = await runFactoryChecks(root)
    expect(checks.map(({ name, failure }) => [name, !!failure])).toEqual([
      ["Release-owned generated files", false],
      ["Interrupted content-type creation", false],
      ["Content-type and block definitions", true],
      ["Block registration", false],
      ["Content-type registration", false],
      ["Interrupted block change", false],
    ])
    expect(checks[2]!.failure).toContain(
      'Content type "page", field "status": reserved-field'
    )
  })

  it("catches a duplicate manifest row that the registry cannot see", async () => {
    const root = await copyOfTree()
    const path = join(root, "lib/blocks/blocks.manifest.json")
    const manifest = JSON.parse(readFileSync(path, "utf8")) as unknown[]
    writeFileSync(path, JSON.stringify([...manifest, manifest[0]], null, 2))
    const [, , definitions] = await runFactoryChecks(root)
    expect(definitions!.failure).toContain("duplicate-type")
    expect(definitions!.failure).toContain("the manifest lists")
  })
})

describe("registered block admission", () => {
  it.each(['heading-as', 'title-contract', 'heading-floor-parent'])
  ('factory check refuses the non-exemptable recorded rule %s', async (rule) => {
    const root = await copyWithText()
    const file = join(root, 'lib/blocks/blocks.manifest.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Array<{ type: string; admission: { exempt: string[] } }>
    manifest.find((entry) => entry.type === FIXTURE_PROSE_TYPE)!.admission.exempt = [rule]
    writeFileSync(file, JSON.stringify(manifest))
    const checks = await runFactoryChecks(root)
    expect(checks.map((check) => check.failure).filter(Boolean).join('\n')).toMatch(/not exemptable/i)
  })
  it.each([
    ["heading as", 'heading: { role: "blockTitle" } }', 'heading: { role: "blockTitle" }, as: "h2" }', /config\.as is not supported/],
  ])("factory gate refuses a hand-written descriptor with %s", async (_name, from, to, expected) => {
    const root = await copyWithText()
    edit(root, TEXT_PATH, from, to)
    const checks = await runFactoryChecks(root)
    const failure = checks.find((check) => check.name === "Content-type and block definitions")?.failure
    expect(failure).toMatch(expected)
  })
})

describe('admission consumer parity', () => {
  const group = (fields: Record<string, FieldSpec>): FieldSpec => ({ kind: 'group', fields })
  const atom = group({ value: { kind: 'text' } })
  const cases: Array<{ name: string; diagnostic: RegExp; change: (spec: BlockSpec) => void; rawAs?: 'root' | 'root-config' | 'nested' | 'nested-field' }> = [
    { name: 'top-level items', diagnostic: /cannot use top-level "items"/, change: (s) => { s.items = { item: atom, max: 2 } } },
    { name: 'root as', diagnostic: /primary\.as is not supported/, rawAs: 'root', change: (s) => { Reflect.set(s.primary, 'as', 'section') } },
    { name: 'root config.as', diagnostic: /primary\.config\.as is not supported/, rawAs: 'root-config', change: (s) => { Reflect.set(s.primary, 'config', { as: 'section' }) } },
    { name: 'nested field as', diagnostic: /heading\.as is not supported/, rawAs: 'nested-field', change: (s) => { Reflect.set(s.primary.fields.heading, 'as', 'h2') } },
    { name: 'nested config.as', diagnostic: /config\.as is not supported/, rawAs: 'nested', change: (s) => { Reflect.set((s.primary.fields.heading as { config: object }).config, 'as', 'h2') } },
    { name: 'heading parent', diagnostic: /must resolve to a title field/, change: (s) => { s.primary.fields.subtitle = { kind: 'richText', config: { contract: 'title', heading: { role: 'itemTitle', parent: 'primary.absent' } } } } },
  ]

  it.each(cases.flatMap((item) => [false, true].map((invalid) => ({ ...item, invalid }))))
  ('$name: parser/update, admission, verify and factories agree (invalid=$invalid)', async ({ diagnostic, change, rawAs, invalid }) => {
    const sourceSpec = structuredClone(TEXT_SPEC)
    if (invalid) change(sourceSpec)
    const root = await copyWithText()
    const capture = async (fn: () => unknown | Promise<unknown>) => {
      try { await fn(); return '' } catch (error) { return error instanceof Error ? error.message : String(error) }
    }
    const admission = await capture(() => admitBlockSpec(sourceSpec))
    const parsedUpdate = await capture(async () => updateBlockType(parseBlockSpecJson(JSON.stringify(sourceSpec)), { usageCount: 0 }, root))
    if (!invalid) expect(parsedUpdate, 'valid parsed update').toBe('')
    const spy = vi.spyOn(despec, 'blockTypeToSpec').mockReturnValue(sourceSpec)
    let verify = ''
    try { verify = (await verifyBlock(fixtureProseType, { root, skipFidelity: true })).failures.join('\n') }
    finally { spy.mockRestore() }

    let descriptor = scaffoldBlock(sourceSpec).descriptorSource
    if (invalid && rawAs) {
      const target = rawAs === 'nested' ? 'primary.config.fields.heading.config' : rawAs === 'nested-field' ? 'primary.config.fields.heading' : rawAs === 'root-config' ? 'primary.config' : 'primary'
      descriptor += `\n;(${target} as Record<string, unknown>).as = "h2"\n`
    }
    writeFileSync(join(root, TEXT_PATH), descriptor)
    const factory = (await runFactoryChecks(root)).map((check) => check.failure).filter(Boolean).join('\n')
    for (const [consumer, output] of Object.entries({ admission, parsedUpdate, verify, factory })) {
      expect(diagnostic.test(output), `${consumer} admission diagnostic: ${output}`).toBe(invalid)
    }
  }, 30000)

  it.each(['heading-as', 'title-contract', 'heading-floor-parent'])
  ('verify and update refuse a recorded non-exemptable rule %s', async (rule) => {
    const root = await copyWithText()
    const file = join(root, 'lib/blocks/blocks.manifest.json')
    const rows = JSON.parse(readFileSync(file, 'utf8')) as Array<{ type: string; admission: { exempt: string[] } }>
    rows.find((entry) => entry.type === FIXTURE_PROSE_TYPE)!.admission.exempt = [rule]
    writeFileSync(file, JSON.stringify(rows))
    const spec = structuredClone(TEXT_SPEC)
    await expect(updateBlockType(spec, { usageCount: 0 }, root)).rejects.toThrow(/not exemptable/i)
    const spy = vi.spyOn(despec, 'blockTypeToSpec').mockReturnValue(spec)
    const diagnostic = await verifyBlock(fixtureProseType, { root, skipFidelity: true }).then(
      (result) => result.failures.join('\n'),
      (error: unknown) => error instanceof Error ? error.message : String(error)
    ).finally(() => spy.mockRestore())
    expect(diagnostic).toMatch(/not exemptable/i)
  })
})

it("factory admission re-reads a descriptor after an earlier check", async () => {
  const root = await copyWithText()
  const first = await runFactoryChecks(root)
  expect(first.find((check) => check.name === "Content-type and block definitions")?.failure).toBeUndefined()
  edit(root, TEXT_PATH, 'heading: { role: "blockTitle" } }', 'heading: { role: "blockTitle" }, as: "h2" }')
  const second = await runFactoryChecks(root)
  expect(second.find((check) => check.name === "Content-type and block definitions")?.failure)
    .toContain("config.as is not supported")
})

const missingPageMessage = "site/content-types.manifest.json has no Page content type (`page`). Every site needs it. Put back its entry in that file and the folder site/content-types/page, for example from a Git commit that still has them."

it.each([false, true])("factory definitions report the Page refusal before loading a stale registry (other type=%s)", async (otherType) => {
  const root = await copyOfTree()
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  mkdirSync(join(root, "site"))
  writeFileSync(join(root, "site/blocks.manifest.json"), JSON.stringify({ $format: 1, blocks: [] }))
  const entries = JSON.parse(readFileSync(join(root, "convex/lib/contentTypes/content-types.manifest.json"), "utf8"))
  writeFileSync(join(root, "site/content-types.manifest.json"), JSON.stringify({ $format: 1, contentTypes: otherType ? entries.filter((entry: { type: string }) => entry.type !== "page").slice(0, 1) : [] }))
  // Removing the descriptor must not replace the useful refusal with an import error.
  rmSync(join(root, "convex/lib/contentTypes/page.ts"))
  const checks = await runFactoryChecks(root)
  expect(await definitionProblemLines(root)).toEqual([missingPageMessage])
  expect(checks.find(({ name }) => name === "Content-type and block definitions")?.failure).toContain(missingPageMessage)
  expect(factoryChecksReport(checks)).toEqual(expect.objectContaining({ passed: false, text: expect.stringContaining(missingPageMessage) }))
})

it.each(["mother", "child"] as const)("factory definitions keep the missing-library-manifest fallback for %s without site", async (place) => {
  const root = await copyOfTree()
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place }))
  expect(await definitionProblemLines(root)).toEqual([])
  rmSync(join(root, "convex/lib/contentTypes/content-types.manifest.json"))
  expect(await definitionProblemLines(root)).toEqual([])
})
