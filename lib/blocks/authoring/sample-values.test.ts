// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { afterEach, expect, test, vi } from "vitest"
import { patchSampleValues, sampleValueChanges } from "./sample-values"
import {
  applyClassOperationFileBatch,
  undoClassOperationCheckpoint,
} from "../visual-tweak/class-operation-files"
import { hashTweakSource } from "../visual-tweak/class-operations"
import { enumerateTweakLocations } from "../visual-tweak/tweak-loc-core.cjs"

const failure = vi.hoisted(() => ({ definition: false }))
vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>()
  return {
    ...actual,
    renameSync: ((from, to) => {
      if (
        failure.definition &&
        String(to).endsWith("/convex/lib/blocks/hero.ts")
      ) {
        failure.definition = false
        throw new Error("injected definition promotion failure")
      }
      return actual.renameSync(from, to)
    }) as typeof actual.renameSync,
  }
})
const source = `// keep this comment and whitespace\nconst previewPrimary = { eyebrow: "Hello", description: bodyDoc("Body") }\nconst previewItems = [{ label: "Go" }]\nexport const heroDef = { type: "hero", primary, preview: { primary: previewPrimary, items: previewItems, pageHeading: { en: titleDoc("Title"), fr: titleDoc("Titre") } }, localizedSample: { fr: { "primary.eyebrow": "Bonjour", "primary.description": bodyDoc("Corps"), "items[0].label": "Allez" } }, aiHint: "Hello" }\n`
const edit = (locale = "en", path = "primary.eyebrow", value = "Changed") => ({
  locale,
  path,
  value,
})
test.each([
  [edit(), 'eyebrow: "Hello"', 'eyebrow: "Changed"'],
  [edit("fr"), '"primary.eyebrow": "Bonjour"', '"primary.eyebrow": "Changed"'],
  [edit("en", "items.0.label"), 'label: "Go"', 'label: "Changed"'],
  [
    edit("fr", "items.0.label"),
    '"items[0].label": "Allez"',
    '"items[0].label": "Changed"',
  ],
])("patches only the edited EN/FR literal %j", (input, before, after) => {
  expect(patchSampleValues(source, [input])).toBe(source.replace(before, after))
})
test("rich text and synthetic heading replace only the sample value expression", () => {
  const value = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: 'Quoted \\" text', marks: [{ type: "bold" }] },
        ],
      },
    ],
  })
  expect(
    patchSampleValues(source, [edit("fr", "primary.description", value)])
  ).toBe(source.replace('bodyDoc("Corps")', JSON.stringify(value)))
  expect(patchSampleValues(source, [edit("en", "page.heading", value)])).toBe(
    source.replace('titleDoc("Title")', JSON.stringify(value))
  )
})
test("refuses non-sample, absent locale and duplicate paths without changing source", () => {
  for (const inputs of [[edit("en", "aiHint")], [edit("de")], [edit(), edit()]])
    expect(() => patchSampleValues(source, inputs)).toThrow()
})
test.each(["en", "fr"])("inserts indexed %s keys and reads both stored key forms", locale => {
  const input = edit(locale, "items.0.label")
  const empty = 'const def = { type: "custom", primary }'
  expect(patchSampleValues(empty, [input])).toContain('"items[0].label": "Changed"')
  expect(sampleValueChanges(empty, [input])).toEqual({
    insertions: [input],
    localizedValues: [{ locale, key: "items[0].label", value: "Changed" }],
  })
  for (const key of ["items[0].label", "items.0.label"]) {
    const stored = `const def = { type: "custom", primary, localizedSample: { ${locale}: { "${key}": "Before" } } }`
    expect(patchSampleValues(stored, [{ ...input, expected: "Before" }])).toBe(stored.replace('"Before"', '"Changed"'))
    expect(sampleValueChanges(stored, [input]).localizedValues).toEqual([{ locale, key, value: "Changed" }])
  }
})
test("localized change planning preserves flat keys and excludes preview replacements", () => {
  const flat = source.replace('"primary.eyebrow": "Bonjour"', 'eyebrow: "Bonjour"')
  expect(sampleValueChanges(flat, [edit(), edit("fr")])).toEqual({
    insertions: [],
    localizedValues: [{ locale: "fr", key: "eyebrow", value: "Changed" }],
  })
})
let root: string
const renderer =
  'export const Hero = () => <section className="lg:[&&&]:py-section">Hello</section>\n'
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})
async function fixture() {
  root = await mkdtemp(join(tmpdir(), "bb3-sample-"))
  for (const dir of ["convex/lib/blocks", "components/blocks", ".formulacms"])
    await mkdir(join(root, dir), { recursive: true })
  await writeFile(
    join(root, ".formulacms/place.json"),
    JSON.stringify({ format: 1, place: "mother" })
  )
  await writeFile(join(root, "convex/lib/blocks/hero.ts"), source)
  await writeFile(join(root, "components/blocks/hero.tsx"), renderer)
}
test("text-only Save and Undo restore definition and renderer bytes", async () => {
  await fixture()
  const result = await applyClassOperationFileBatch({
    root,
    type: "hero",
    operations: [],
    samples: {
      sourceHash: hashTweakSource(source),
      edits: [edit(), edit("fr")],
    },
  })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(
    patchSampleValues(source, [edit(), edit("fr")])
  )
  expect(
    (
      await undoClassOperationCheckpoint({
        root,
        type: "hero",
        checkpointId: result.checkpointId,
      })
    ).ok
  ).toBe(true)
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(
    source
  )
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(
    renderer
  )
})
test("stale definition refuses combined Save before renderer changes", async () => {
  await fixture()
  const target = enumerateTweakLocations(
    renderer,
    "components/blocks/hero.tsx"
  )[0]
  const result = await applyClassOperationFileBatch({
    root,
    type: "hero",
    operations: [
      {
        kind: "class.replace",
        target: target.loc,
        tag: target.tag,
        scope: "desktop",
        group: "spacing:py",
        expected: "lg:[&&&]:py-section",
        next: "lg:[&&&]:py-16",
        sourceHash: hashTweakSource(renderer),
        postcondition: { kind: "class-token", value: "lg:[&&&]:py-16" },
      },
    ],
    samples: { sourceHash: hashTweakSource("stale"), edits: [edit()] },
  })
  expect(result.ok).toBe(false)
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(
    renderer
  )
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(
    source
  )
})
test("Undo refuses a stale definition without restoring the renderer", async () => {
  await fixture()
  const target = enumerateTweakLocations(
    renderer,
    "components/blocks/hero.tsx"
  )[0]
  const result = await applyClassOperationFileBatch({
    root,
    type: "hero",
    operations: [
      {
        kind: "class.replace",
        target: target.loc,
        tag: target.tag,
        scope: "desktop",
        group: "spacing:py",
        expected: "lg:[&&&]:py-section",
        next: "lg:[&&&]:py-16",
        sourceHash: hashTweakSource(renderer),
        postcondition: { kind: "class-token", value: "lg:[&&&]:py-16" },
      },
    ],
    samples: { sourceHash: hashTweakSource(source), edits: [edit()] },
  })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  await writeFile(
    join(root, "convex/lib/blocks/hero.ts"),
    "// external\n" + source
  )
  expect(
    (
      await undoClassOperationCheckpoint({
        root,
        type: "hero",
        checkpointId: result.checkpointId,
      })
    ).ok
  ).toBe(false)
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(
    renderer.replace("lg:[&&&]:py-section", "lg:[&&&]:py-16")
  )
})

test("a failed definition promotion rolls back a combined Save", async () => {
  await fixture()
  const target = enumerateTweakLocations(
    renderer,
    "components/blocks/hero.tsx"
  )[0]
  failure.definition = true
  const result = await applyClassOperationFileBatch({
    root,
    type: "hero",
    operations: [
      {
        kind: "class.replace",
        target: target.loc,
        tag: target.tag,
        scope: "desktop",
        group: "spacing:py",
        expected: "lg:[&&&]:py-section",
        next: "lg:[&&&]:py-16",
        sourceHash: hashTweakSource(renderer),
        postcondition: { kind: "class-token", value: "lg:[&&&]:py-16" },
      },
    ],
    samples: { sourceHash: hashTweakSource(source), edits: [edit()] },
  })
  expect(result.ok).toBe(false)
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(
    renderer
  )
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(
    source
  )
})

test("a failed definition Undo rolls back both files and retains the checkpoint", async () => {
  await fixture()
  const target = enumerateTweakLocations(
    renderer,
    "components/blocks/hero.tsx"
  )[0]
  const result = await applyClassOperationFileBatch({
    root,
    type: "hero",
    operations: [
      {
        kind: "class.replace",
        target: target.loc,
        tag: target.tag,
        scope: "desktop",
        group: "spacing:py",
        expected: "lg:[&&&]:py-section",
        next: "lg:[&&&]:py-16",
        sourceHash: hashTweakSource(renderer),
        postcondition: { kind: "class-token", value: "lg:[&&&]:py-16" },
      },
    ],
    samples: { sourceHash: hashTweakSource(source), edits: [edit()] },
  })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  failure.definition = true
  expect(
    (
      await undoClassOperationCheckpoint({
        root,
        type: "hero",
        checkpointId: result.checkpointId,
      })
    ).ok
  ).toBe(false)
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(
    renderer.replace("lg:[&&&]:py-section", "lg:[&&&]:py-16")
  )
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(
    patchSampleValues(source, [edit()])
  )
  expect(
    (
      await undoClassOperationCheckpoint({
        root,
        type: "hero",
        checkpointId: result.checkpointId,
      })
    ).ok
  ).toBe(true)
})

test.each(["en", "fr"])("repair2 %s: every restored sample kind refuses changed source, preserves bytes and allows unrelated changes", async locale => {
  const { buildPMDocForContract } = await import("@/convex/lib/richtext/build")
  const definition = source.replace("const previewPrimary", 'const bodyDoc = (text: string) => JSON.stringify(buildPMDocForContract(text, { contract: "full" })); const titleDoc = (text: string) => JSON.stringify(buildPMDocForContract(text, { contract: "title" }));\nconst previewPrimary')
  const values = [
    ["primary.eyebrow", locale === "en" ? "Hello" : "Bonjour"],
    ["items.0.label", locale === "en" ? "Go" : "Allez"],
    ["primary.description", JSON.stringify(buildPMDocForContract(locale === "en" ? "Body" : "Corps", { contract: "full" }))],
    ["page.heading", JSON.stringify(buildPMDocForContract(locale === "en" ? "Title" : "Titre", { contract: "title" }))],
  ]
  for (const [path, expected] of values) {
    const input = { locale, path, value: "Recovered", expected }
    const changed = patchSampleValues(definition, [{ locale, path, value: "Changed elsewhere" }])
    expect(() => patchSampleValues(changed, [input])).toThrow("The sample source changed. Reload before saving.")
    await fixture(); await writeFile(join(root, "convex/lib/blocks/hero.ts"), changed)
    const refused = await applyClassOperationFileBatch({ root, type: "hero", operations: [], samples: { sourceHash: hashTweakSource(changed), edits: [input] } })
    expect(refused.ok).toBe(false)
    expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(changed)
    await rm(root, { recursive: true, force: true })
    await fixture(); const unrelated = definition.replace('aiHint: "Hello"', 'aiHint: "Unrelated edit"')
    await writeFile(join(root, "convex/lib/blocks/hero.ts"), unrelated)
    const saved = await applyClassOperationFileBatch({ root, type: "hero", operations: [], samples: { sourceHash: hashTweakSource(unrelated), edits: [input] } })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    if (!saved.ok) throw Error(saved.error)
    expect((await undoClassOperationCheckpoint({ root, type: "hero", checkpointId: saved.checkpointId })).ok).toBe(true)
    expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(unrelated)
    expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(renderer)
    await rm(root, { recursive: true, force: true })
  }
})

test.each(["en", "fr"])("repair2 %s: alternating file Saves and Undo retain exact definitions", async first => {
  await fixture()
  let current = source
  const other = first === "en" ? "fr" : "en"
  const initial = (locale: string) => locale === "en" ? "Hello" : "Bonjour"
  const values: Record<string, string> = { [first]: initial(first), [other]: initial(other) }
  const checkpoints: { id: string; before: string }[] = []
  for (const [index, locale] of [first, other, first].entries()) {
    const before = current, value = `Alternating ${index}`
    const saved = await applyClassOperationFileBatch({ root, type: "hero", operations: [], samples: { sourceHash: hashTweakSource(current), edits: [{ locale, path: "primary.eyebrow", value, expected: values[locale] }] } })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    if (!saved.ok) throw Error(saved.error)
    checkpoints.push({ id: saved.checkpointId, before })
    values[locale] = value
    current = await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")
  }
  for (const checkpoint of checkpoints.reverse()) {
    const undone = await undoClassOperationCheckpoint({ root, type: "hero", checkpointId: checkpoint.id })
    expect(undone.ok).toBe(true)
    expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(checkpoint.before)
    expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(renderer)
  }
})

// Reviewer's English preview literal bypasses localizedSample admission.
test.each(["en", "fr"])("review2 case 1: whitespace sample text refuses every writer path in %s", locale => {
  const input = { ...edit(locale, "primary.eyebrow", "   "), expected: locale === "en" ? "Hello" : "Bonjour" }
  expect(() => sampleValueChanges(source, [input])).toThrow("Invalid sample value")
  expect(() => patchSampleValues(source, [input])).toThrow("Invalid sample value")
  const noPreview = 'const def = { type: "custom", primary }'
  expect(() => patchSampleValues(noPreview, [input])).toThrow("Invalid sample value")
})

test.each(["en", "fr"])("review2 case 1: atomic sample writer refuses whitespace without changing files in %s", async locale => {
  await fixture()
  const result = await applyClassOperationFileBatch({ root, type: "hero", operations: [], samples: {
    sourceHash: hashTweakSource(source), edits: [edit(locale, "primary.eyebrow", "   ")],
  } })
  expect(result).toMatchObject({ ok: false, code: "invalid-sample" })
  expect(await readFile(join(root, "convex/lib/blocks/hero.ts"), "utf8")).toBe(source)
  expect(await readFile(join(root, "components/blocks/hero.tsx"), "utf8")).toBe(renderer)
})
