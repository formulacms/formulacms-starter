import { writeFixturePlace, writeFixtureBlockList } from "@/test-utils/fixture-place"
import { blockProfile } from "@/test-utils/block-profile"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, expect, test, vi } from "vitest"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { readRegisteredVerificationCatalog } from "@/lib/blocks/authoring/verification-catalog"
import { lintRendererSource } from "@/lib/blocks/authoring/verify"
import { FIXTURE_PROSE_TYPE } from "@/test-utils/fixture-blocks"
import { rmSync as removeTempDirectory } from "node:fs"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

// Own every fixture created in this file, including assertion/setup failures.
const tempDirectories: string[] = []
function trackTempDirectory(directory: string): string {
  tempDirectories.push(directory)
  return directory
}
afterAll(() => {
  for (const directory of tempDirectories.splice(0).reverse()) {
    removeTempDirectory(directory, { recursive: true, force: true })
  }
})

const fields: Record<string, string> = {
  "hero": "primary.description",
  "rich-text": "primary.body",
}
const families = [
  "as-h2",
  "literal-h2-nested",
  "role-heading-aria-level",
] as const
type Family = (typeof families)[number]

function mutate(source: string, field: string, family: Family): string {
  // Select the existing field host in the real renderer, not a synthetic
  // registry replacement. The CLI's lint reads this isolated source copy.
  const host = [
    ...source.matchAll(/<(?:RichText|RichTextContent|Text)\b[\s\S]*?\/>/g),
  ].find(
    ([tag]) =>
      tag.includes(`fieldPath="${field}"`) ||
      tag.includes(`value={${field}}`) ||
      tag.includes(`value={block.${field}}`)
  )
  if (!host || host.index === undefined)
    throw new Error(`Missing actual host for ${field}`)
  let output: string
  if (family === "as-h2") {
    const withoutAs = host[0].replace(/\bas=(?:"[^"]*"|'[^']*'|\{[^}]*\})/, "")
    output = withoutAs.replace(/\/>$/, 'as="h2" />')
  } else if (family === "literal-h2-nested") {
    output = `<h2><div>{true && <>${host[0]}</>}</div></h2>`
  } else {
    output = `<div role="heading" aria-level={2}><span>${host[0]}</span></div>`
  }
  return (
    source.slice(0, host.index) +
    output +
    source.slice(host.index + host[0].length)
  )
}

async function sourceCli(type: string, relative: string, family?: Family) {
  const root = trackTempDirectory(mkdtempSync(join(tmpdir(), "rf4d-source-policy-")))
  writeFixturePlace(root)
  writeFixtureBlockList(root)
  const defaultSource = `components/blocks/${type}.tsx`
  const catalog = await readRegisteredVerificationCatalog()
  const sources = new Set([
    defaultSource,
    ...catalog.entries
      .filter((entry) => entry.type === type)
      .map((entry) => entry.rendererSource),
  ])
  for (const source of sources) {
    const target = join(root, source)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, readFileSync(resolve(source), "utf8"))
  }
  const source = readFileSync(resolve(relative), "utf8")
  const target = join(root, relative)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, family ? mutate(source, fields[type]!, family) : source)
  const cli = resolve("scripts/verify-block.ts")
  // Load the real CLI/modules from the checkout, but make its source reader
  // inspect our isolated source root. Runtime fixture output is unmodified.
  const bootstrap = `process.chdir(${JSON.stringify(root)});
    process.argv = [process.execPath, ${JSON.stringify(cli)}, ${JSON.stringify(type)}, "--no-fidelity"];
    await import(${JSON.stringify(pathToFileURL(cli).href)});`
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "--eval", bootstrap],
    {
      encoding: "utf8",
      timeout: 20_000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: resolve("tsconfig.json"),
        BLOCK_FIDELITY: "off",
      },
    }
  )
}

function headingPolicy(type: string, source: string): string {
  const root = trackTempDirectory(mkdtempSync(join(tmpdir(), "rf4d-policy-")))
  writeFixturePlace(root)
  writeFixtureBlockList(root)
  const relative = `components/blocks/${type}.tsx`
  mkdirSync(join(root, "components/blocks"), { recursive: true })
  writeFileSync(join(root, relative), source)
  return lintRendererSource(type, root, [relative]).failures.join("\n")
}

function expectRefusal(type: string, source: string, field: string, family: Family) {
  expect(headingPolicy(type, source)).not.toContain("renderer heading policy:")
  const refused = headingPolicy(type, mutate(source, field, family))
  expect(refused).toContain("renderer heading policy:")
  expect(refused).toContain(field)
}

// The same rule for a block that a site owner made, whatever shipped blocks the site still has.
test.each(families)("RF4d source policy refuses %s on a non-title field of the site owner's block", (family) => {
  expectRefusal(FIXTURE_PROSE_TYPE, `export function FixtureProse({ block, ctx }) {
  const fields = bindBlockFields(fixtureProseDef, block)
  return (
    <section>
      <RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />
      <RichText fields={fields} fieldPath="primary.body" ctx={ctx} />
    </section>
  )
}
`, "primary.body", family)
})

const shipped = INSTALLED_BLOCK_TYPES.filter(type => type in fields)
for (const profileRow of shipped.flatMap((type) => families.map((family) => ({ type, family })))) {
  test.each([profileRow])("RF4d source policy refuses $type $family on a non-title field", blockProfile([profileRow.type]),
    ({ type, family }) => {
      expectRefusal(type, readFileSync(resolve(`components/blocks/${type}.tsx`), "utf8"), fields[type]!, family)
    }
  )
}

// One block is enough for the command line: it prints the refusal of the same check and ends with 1.
for (const type of shipped.slice(0, 1)) {
  test.each([{ type, family: families[0] }])("RF4d source CLI rejects $type $family on a non-title field", blockProfile([type]),
    async ({ type, family }) => {
      const result = await sourceCli(
        type,
        `components/blocks/${type}.tsx`,
        family
      )
      expect(result.error).toBeUndefined()
      expect(result.status, result.stderr).toBe(1)
      expect(result.stderr).toContain("renderer heading policy:")
      expect(result.stderr).toContain(fields[type])
    }
  )
}

test.each(
  [
    "scripts/starter/overlay/components/blocks/hero.tsx",
  ].filter((relative) => existsSync(resolve(relative)))
)(
  "RF4d source CLI checks declared presentation or overlay %s", { ...blockProfile(["hero"]), timeout: 60_000 },
  async (relative) => {
    const positive = await sourceCli("hero", relative)
    expect(positive.error).toBeUndefined()
    expect(positive.status, positive.stderr).toBe(0)
    const result = await sourceCli(
      "hero",
      relative,
      "literal-h2-nested"
    )
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain("renderer heading policy:")
    expect(result.stderr).toContain(relative)
  }
)
