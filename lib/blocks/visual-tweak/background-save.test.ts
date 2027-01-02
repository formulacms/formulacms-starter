// @vitest-environment node
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { copyLibraryPaths } from "@/test-utils/fixture-place"
import { SITE_FILE_PATHS } from "@/lib/blocks/authoring/registration"
import { blockPaths } from "../../site/paths"
import { blockTypeToCurrentSpecs, loadCurrentBlockDefinition } from "../authoring/despec"
import { parseBlockSpecJson, persistBlockSpec, setBlockArchived, updateBlockType } from "../authoring/persist"
import { readManifest } from "../authoring/registration"
import { saveBackground, undoBackground } from "./background-save"
import { applyClassOperationFileBatch } from "./class-operation-files"
import { hashTweakSource } from "./class-operations"
import { enumerateTweakLocations } from "./tweak-loc-core.cjs"

const type = "lake-banner"
let root: string
let files: { renderer: string; descriptor: string }
const read = async () => Promise.all([files.renderer, files.descriptor].map((path) => readFile(join(root, path), "utf8")))
const entry = async () => (await readManifest(root)).find((one) => one.type === type)!
/** Convex dev that takes each change of the files at once. */
let photos: boolean
const backend = {
  address: "http://127.0.0.1:3210",
  read: async (withPhotos: boolean) => ({
    fields: JSON.stringify(await loadCurrentBlockDefinition(root, await entry())),
    photos: withPhotos && photos,
  }),
}

beforeEach(async () => {
  photos = false
  root = await mkdtemp(join(tmpdir(), "background-"))
  await mkdir(join(root, ".formulacms"))
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir")
  await copyLibraryPaths(root, [
    "package.json", "tsconfig.json", "app/globals.css", "app/site.css", "app/site-styles.generated.css", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts", "convex/lib/blocks/keptFields.ts", "convex/lib/blocks/formTexts.ts", "convex/lib/blocks/formInputs.ts",
    "convex/lib/blocks/listSettings.ts", "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts",
    "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx", "components/blocks/block-styles.css", ...SITE_FILE_PATHS,
    ...["convex/lib/blocks/richText.ts", "components/blocks/rich-text.tsx", "components/blocks/rich-text.custom.css"].filter((path) => existsSync(path)),
  ])
  await persistBlockSpec(parseBlockSpecJson(JSON.stringify({
    type, label: "Lake banner", description: "A banner", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: { caption: { kind: "text" } } },
  })), { root, rendererBody: "<section className=\"p-8\"><Text fields={fields} fieldPath=\"primary.caption\" ctx={ctx} /></section>" })
  files = blockPaths(type, root)
})
afterEach(() => rm(root, { recursive: true, force: true }))

const save = async (runGate = async () => {}, line?: string) => {
  const [source] = await read()
  const target = enumerateTweakLocations(source!, files.renderer).find(({ tag }) => tag === "section")!.loc
  const sourceHash = hashTweakSource(source!)
  return saveBackground(
    { root, type, background: { target, sourceHash, strength: "50" }, operations: line ? [{ kind: "class.replace", target, tag: "section", scope: "desktop",
      group: "line:border-width", expected: null, next: line, sourceHash, postcondition: { kind: "class-token", value: line } }] : [] },
    { backend, runGate })
}

test("Save adds the picture and its field together, and Undo gives both files back", async () => {
  const before = await read()
  const gate = vi.fn(async () => {
    const [renderer, descriptor] = await read()
    expect(renderer).toContain("fieldPath=\"primary.background\"")
    expect(descriptor).toContain("background: image().optional()")
  })
  const saved = await save(gate)
  expect(saved).toMatchObject({ ok: true, applied: 1 })
  expect(gate).toHaveBeenCalledOnce()
  const { checkpointId } = saved as { checkpointId: string }
  expect(await undoBackground({ root, type, checkpointId }, backend)).toMatchObject({ ok: true })
  expect(await read()).toEqual(before)
}, 60_000)

test("a picture that takes the place of a Save without one is refused before anything is written", async () => {
  const [source] = await read()
  const edit = (next: string) => {
    const target = enumerateTweakLocations(source!, files.renderer).find(({ tag }) => tag === "section")!.loc
    return { target, sourceHash: hashTweakSource(source!), operation: { kind: "class.replace" as const, target, tag: "section", scope: "desktop" as const,
      group: "line:border-width" as const, expected: null, next, sourceHash: hashTweakSource(source!), postcondition: { kind: "class-token" as const, value: next } } }
  }
  const { target, sourceHash, operation } = edit("border")
  const saved = await applyClassOperationFileBatch({ root, type, operations: [operation] })
  expect(saved).toMatchObject({ ok: true })
  const before = await read()
  const { checkpointId } = saved as { checkpointId: string }
  const background = { target, sourceHash, strength: "50" }
  expect(await applyClassOperationFileBatch({ root, type, operations: [operation], background, instead: checkpointId })).toMatchObject({ ok: false, code: "invalid-operation" })
  expect(await read()).toEqual(before)
}, 60_000)

test("a Save without the picture cannot take the place of the Save that brought it", async () => {
  const saved = await save()
  expect(saved).toMatchObject({ ok: true })
  const before = await read()
  const { checkpointId } = saved as { checkpointId: string }
  expect(await applyClassOperationFileBatch({ root, type, operations: [], instead: checkpointId })).toMatchObject({ ok: false, code: "invalid-operation" })
  expect(await read()).toEqual(before)
}, 60_000)

test("a code error after both files are written puts both back", async () => {
  const before = await read()
  vi.spyOn(process.stderr, "write").mockReturnValue(true)
  expect(await save(async () => { throw new Error("TS2322") })).toMatchObject({ ok: false, code: "renderer-lint" })
  vi.restoreAllMocks()
  expect(await read()).toEqual(before)
}, 60_000)

test("a class of the same Save that lets a rule of custom.css reach the picture stops the Save", async () => {
  const before = await read()
  await writeFile(join(root, blockPaths(type, root).style), `[data-block="${type}"] .border > img { display: none }\n`)
  expect(await save(undefined, "border")).toMatchObject({ ok: false, error: "This part cannot take a background picture." })
  expect(await read()).toEqual(before)
  expect(await save()).toMatchObject({ ok: true })
}, 60_000)

/** `pnpm blocks:recover` in this site. */
const recover = () => spawnSync(process.execPath, ["--import", "tsx", join(process.cwd(), "scripts/recover-block-change.ts")],
  { cwd: root, encoding: "utf8", env: { ...process.env, TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json") } })

test("a file that the site owner changes by hand during the check stays, and the terminal and blocks:recover name what may not fit", async () => {
  const before = await read()
  let mine = ""
  const why = `${files.renderer} draws "primary.background", but ${files.descriptor} may not have this field.`
  await expect(save(async () => {
    mine = `${(await read())[0]}// my note\n`
    await writeFile(join(root, files.renderer), mine)
  })).rejects.toThrow(why)
  expect(await read()).toEqual([mine, before[1]])
  const done = recover()
  expect([done.status, done.stderr]).toEqual([0, ""])
  expect(done.stdout).toContain("The block lake-banner was restored")
  expect(done.stdout).toContain(why)
  expect(done.stdout).not.toContain("run pnpm blocks:recover")
  expect(await read()).toEqual([mine, before[1]])
  // The record is gone, so blocks can be changed again.
  expect([recover().stdout, await save()]).toEqual(["", expect.objectContaining({ code: "hash-mismatch" })])
}, 60_000)

test("blocks:recover says nothing of a field whose name is a constant", async () => {
  await writeFile(join(root, files.descriptor), `const CAPTION = "caption"\n${(await read())[1]!.replace("caption: text()", "[CAPTION]: text()")}`)
  await expect(save(async () => {
    await writeFile(join(root, files.renderer), `${(await read())[0]}// my note\n`)
  })).rejects.toThrow(/kept as it is now/)
  const done = recover()
  expect([done.status, done.stderr]).toEqual([0, ""])
  expect(done.stdout).not.toContain("may not have")
}, 60_000)

test("a hand change of the definition during the check keeps a field that nothing draws, and the terminal says so", async () => {
  await expect(save(async () => {
    await writeFile(join(root, files.descriptor), `${(await read())[1]}// my note\n`)
  })).rejects.toThrow(`${files.descriptor} has the field "primary.background", but ${files.renderer} may not draw it.`)
}, 60_000)

test("a file that the site owner changes by hand during Undo is refused and stays", async () => {
  const { checkpointId } = await save() as { checkpointId: string }
  const [withPicture] = await read()
  let mine = ""
  const readAndChange = async (withPhotos: boolean) => {
    const [, definition] = await read()
    // The first question after both files are back.
    if (!mine && !definition!.includes("background:")) {
      mine = `${definition}// my note\n`
      await writeFile(join(root, files.descriptor), mine)
    }
    return backend.read(withPhotos)
  }
  await expect(undoBackground({ root, type, checkpointId }, { ...backend, read: readAndChange })).rejects.toThrow(/kept as it is now/)
  expect(await read()).toEqual([withPicture, mine])
}, 60_000)

test("a file that the site owner changes by hand while Undo looks at the photos a last time is refused and stays", async () => {
  const { checkpointId } = await save() as { checkpointId: string }
  const [, withField] = await read()
  let asked = 0, mine = ""
  const readAndChange = async (withPhotos: boolean) => {
    if (withPhotos && ++asked === 2) {
      mine = `${(await read())[0]}// my note\n`
      await writeFile(join(root, files.renderer), mine)
    }
    return backend.read(withPhotos)
  }
  await expect(undoBackground({ root, type, checkpointId }, { ...backend, read: readAndChange })).rejects.toThrow(/kept as it is now/)
  expect(await read()).toEqual([mine, withField])
}, 60_000)

test("Undo keeps the field while a page has a photo in it, also one that was chosen during the Undo", async () => {
  const saved = await save() as { checkpointId: string }
  const withField = await read()
  const undo = (one = backend) => undoBackground({ root, type, checkpointId: saved.checkpointId }, one)
  photos = true
  expect(await undo()).toMatchObject({ ok: false, code: "hash-mismatch" })
  expect(await read()).toEqual(withField)
  let asked = 0
  expect(await undo({ ...backend, read: async (withPhotos) => ({ ...(await backend.read(false)), photos: withPhotos && ++asked > 1 }) }))
    .toMatchObject({ ok: false, code: "hash-mismatch" })
  expect(await read()).toEqual(withField)
}, 60_000)

test("Edit fields and archive keep the background picture and its drawing", async () => {
  await save()
  const [renderer] = await read()
  const { spec, preview } = await blockTypeToCurrentSpecs(root, await entry())
  const stored = { ...spec, preview }
  const labels = { ...spec.fieldLabels, "primary.background": { en: "Lake photo", fr: "Photo du lac" } }
  const answer = JSON.stringify({ ...stored, preview: { primary: { ...preview!.primary as object, place: "Annecy" } }, fieldLabels: labels, primary: { ...spec.primary, fields: { ...spec.primary.fields, place: { kind: "text" } } } })
  await updateBlockType(parseBlockSpecJson(answer, { stored }), root)
  const after = await blockTypeToCurrentSpecs(root, await entry())
  expect(after.spec.primary.fields.background).toEqual({ kind: "image", optional: true })
  expect(after.spec.fieldLabels).toMatchObject(labels)
  expect(after.preview?.primary).toMatchObject({ background: (preview!.primary as { background: object }).background })
  const files = await read()
  for (const isArchived of [true, false]) {
    const read = async () => (await readManifest(root)).filter(({ archived }) => archived).map(({ type }) => type)
    await setBlockArchived(type, isArchived, { address: backend.address, read, readUsage: async () => ({ complete: true, usageCount: 0 }) }, root)
  }
  expect(await read()).toEqual(files)
  expect(files[0]).toBe(renderer)
}, 60_000)

test("Edit fields without the background picture takes the picture out of the drawing", async () => {
  const [renderer] = await read()
  await save()
  const { spec } = await blockTypeToCurrentSpecs(root, await entry())
  const { background, ...fields } = spec.primary.fields
  expect(background).toEqual({ kind: "image", optional: true })
  await updateBlockType({ ...spec, primary: { ...spec.primary, fields } }, root)
  expect((await read())[0]).toBe(renderer!.replace("\"p-8\"", "\"p-8 relative isolate\""))
}, 60_000)
