// A new block with a paired link (a destination plus its separately bound
// label) cannot excuse that pair with its own coverage rows. Registered
// definitions and ordinary updates are not judged again.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { emitBlock } from "./code/emit"
import { parseBlockHtml } from "./code/parse-html"
import { fieldCoverageInventory } from "./field-coverage"
import {
  parseBlockSpecJson,
  parseProposedBlockSpecJson,
  persistBlockSpec,
  previewBlockSpecPersistence,
} from "./persist"
import { validateRendererBindings } from "./renderer-binding-rule"
import { scaffoldBlock, specToPrimitive, type BlockSpec, type FieldSpec } from "./scaffold"

const identity = { type: "sales-links", label: "Sales links" }
// From code output: link1, its label link1Label and the exact destination row.
const sales = emitBlock(parseBlockHtml("<section><a>Contact sales</a></section>"), identity)
const body = sales.rendererBody.replace(/<\/section>$/,
  '<Buttons fields={fields} fieldPath="primary.actions" ctx={ctx} /></section>')
const withButtons = (): BlockSpec => {
  const spec = structuredClone(sales.spec)
  spec.primary.fields.actions = { kind: "list", item: { kind: "ref", ref: "button" } }
  spec.preview = { primary: { ...spec.preview!.primary as object, actions: [
    { label: "Call us", link: { type: "external", url: "https://example.org" }, withIcon: false, enabled: true },
  ] } }
  return spec
}
const declared = (path: string): BlockSpec => {
  const spec = withButtons()
  spec.coverage = [...spec.coverage!, { path, status: "structural", reason: "Excused." }]
  return spec
}
// Week 1 fix 1 (release 0.5.4): the same button list written as an inline
// group. Field coverage recognizes a button list by its shape, so creation does too.
const inlineButton: FieldSpec = { kind: "group", fields: {
  label: { kind: "text" },
  link: { kind: "link", config: { pairsWith: "label" } },
  variant: { kind: "select", config: { options: ["primary", "outline"], default: "primary" } },
  withIcon: { kind: "boolean", config: { default: false } },
  icon: { kind: "icon" },
  iconPlacement: { kind: "select", config: { options: ["left", "right"], default: "left" } },
  enabled: { kind: "boolean", config: { default: true } },
} }
const inlineRow = { variant: "primary", icon: "ArrowRight", iconPlacement: "left" }
const withInlineButtons = (): BlockSpec => {
  const spec = withButtons()
  spec.primary.fields.actions = { kind: "list", item: structuredClone(inlineButton) }
  const sample = spec.preview!.primary as { actions: object[] }
  sample.actions = sample.actions.map(row => ({ ...row, ...inlineRow }))
  return spec
}
const declaredInline = (path: string): BlockSpec => {
  const spec = withInlineButtons()
  spec.coverage = [...spec.coverage!, { path, status: "structural", reason: "Excused." }]
  return spec
}
const refusals = [
  ["wildcard", "*", "wildcard"],
  ["unknown path", "primary.missing", "unknown"],
  ["whole button list", "primary.actions", "whole button list"],
  ["visible label", "primary.link1Label", "visible field"],
] as const
const refusal = (path: string, what: string) =>
  `field coverage sales-links: ${path}: ${what} coverage cannot excuse a paired link on a new block`

describe("case 3: declarations on a new paired-link spec", () => {
  it("accepts the exact destination row From code writes and the automatic Buttons controls", () => {
    expect(sales.spec.coverage).toEqual([expect.objectContaining({ path: "primary.link1", status: "structural" })])
    const spec = parseBlockSpecJson(JSON.stringify(withButtons()), { newBlock: true })
    expect(spec.coverage).toEqual(sales.spec.coverage)
    const inventory = fieldCoverageInventory(spec.type, { primary: specToPrimitive(spec.primary), coverage: spec.coverage })
    expect(inventory.filter(row => row.path.startsWith("primary.actions[]")).map(row => [row.path, row.status]))
      .toContainEqual(["primary.actions[].label", "bound"])
  })

  it.each(refusals)("refuses a %s declaration", (_, path, what) => {
    expect(() => parseBlockSpecJson(JSON.stringify(declared(path)), { newBlock: true })).toThrow(refusal(path, what))
  })
})

describe("case 4: every creation entry point refuses, registered and update paths do not", () => {
  let root: string | undefined
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })
  async function fixture() {
    root = await mkdtemp(join(tmpdir(), "paired-link-"))
    await mkdir(join(root, ".formulacms"))
    await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
    await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir")
    for (const path of [
      "package.json", "tsconfig.json", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts",
      "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts",
      "lib/blocks/blocks.manifest.json", "components/blocks/block-registry.tsx",
      "components/blocks/block-styles.css",
    ]) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await cp(path, join(root, path), { recursive: true })
    }
    return root
  }
  async function files(at: string) {
    const entries = await readdir(at, { recursive: true, withFileTypes: true })
    return Promise.all(entries.filter(e => e.isFile() && !e.parentPath.includes("node_modules"))
      .map(async e => [join(e.parentPath, e.name), await readFile(join(e.parentPath, e.name), "utf8")]))
  }

  it.each(refusals)("refuses a %s declaration in proposal parsing", (_, path, what) => {
    expect(() => parseProposedBlockSpecJson(JSON.stringify(declared(path)))).toThrow(refusal(path, what))
  })

  it.each(refusals)("refuses a %s declaration in a direct preview", async (_, path, what) => {
    await expect(previewBlockSpecPersistence(declared(path), { rendererBody: body })).rejects.toThrow(refusal(path, what))
  })

  it("accepts the exact declaration in a direct preview", async () => {
    await expect(previewBlockSpecPersistence(withButtons(), { rendererBody: body }))
      .resolves.toMatchObject({ type: "sales-links", unrenderedFields: [] })
  })

  it("refuses every declaration in final persistence without writing, then saves the exact one", async () => {
    const at = await fixture()
    const before = await files(at)
    for (const [, path, what] of refusals)
      await expect(persistBlockSpec(declared(path), { root: at, rendererBody: body })).rejects.toThrow(refusal(path, what))
    expect(await files(at)).toEqual(before)
    await expect(persistBlockSpec(withButtons(), { root: at, rendererBody: body })).resolves.toMatchObject({ type: "sales-links" })
  }, 30000)

  it("refuses a whole inline button list declaration in proposal parsing and a direct preview", async () => {
    const message = refusal("primary.actions", "whole button list")
    expect(() => parseProposedBlockSpecJson(JSON.stringify(declaredInline("primary.actions")))).toThrow(message)
    expect(() => parseBlockSpecJson(JSON.stringify(declaredInline("primary.actions")), { newBlock: true })).toThrow(message)
    await expect(previewBlockSpecPersistence(declaredInline("primary.actions"), { rendererBody: sales.rendererBody }))
      .rejects.toThrow(message)
  })

  it("refuses a whole inline button list declaration in final persistence without writing, then saves the list Buttons renders", async () => {
    const at = await fixture()
    const before = await files(at)
    await expect(persistBlockSpec(declaredInline("primary.actions"), { root: at, rendererBody: sales.rendererBody }))
      .rejects.toThrow(refusal("primary.actions", "whole button list"))
    expect(await files(at)).toEqual(before)
    await expect(previewBlockSpecPersistence(withInlineButtons(), { rendererBody: body }))
      .resolves.toMatchObject({ type: "sales-links", unrenderedFields: [] })
    await expect(persistBlockSpec(withInlineButtons(), { root: at, rendererBody: body })).resolves.toMatchObject({ type: "sales-links" })
  }, 30000)

  it("refuses a new button list whose labels are drawn without a Buttons host, in both representations", async () => {
    const message = "primary.actions[].link: missing kit binding (link)"
    // The default renderer of an inline button group maps its labels as Text and draws no destination.
    const only: BlockSpec = {
      ...identity, description: "Buttons only.", icon: "Link", group: "misc",
      primary: { kind: "group", fields: { actions: { kind: "list", item: structuredClone(inlineButton) } } },
      preview: { primary: { actions: [{ label: "Call us", link: { type: "external", url: "https://example.org" },
        withIcon: false, enabled: true, ...inlineRow }] } },
    }
    const inline = scaffoldBlock(only).rendererSource
    const descriptor = { primary: specToPrimitive(only.primary) }
    expect(validateRendererBindings(inline, "sales-links", descriptor, true)).toEqual([`field coverage sales-links: ${message}`])
    await expect(previewBlockSpecPersistence(only)).rejects.toThrow(message)
    // No list host at all: the reference and the inline group are refused alike.
    for (const spec of [withButtons(), withInlineButtons()])
      await expect(previewBlockSpecPersistence(spec, { rendererBody: sales.rendererBody })).rejects.toThrow(message)
    // The registered check keeps its earlier result: no diagnostic, prefixed or not (week 1 fix 2).
    expect(validateRendererBindings(inline, "sales-links", descriptor, false)).toEqual([])
  })

  it("accepts the button classes that the block editor saves in a created block", () => {
    const spec = withButtons()
    const { rendererSource } = scaffoldBlock(spec, { customRendererBody: body })
    const saved = rendererSource.replace("<Buttons ", '<Buttons buttonClassName="lg:[&&&]:text-[24px]" ')
    expect(saved).not.toBe(rendererSource)
    const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
    for (const newBlock of [true, false])
      expect(validateRendererBindings(saved, spec.type, descriptor, newBlock)).toEqual(validateRendererBindings(rendererSource, spec.type, descriptor, newBlock))
  })

  it("does not judge the same rows in an ordinary update parse or a registered inventory", () => {
    expect(parseBlockSpecJson(JSON.stringify(declaredInline("primary.actions"))).coverage?.map(row => row.path))
      .toEqual(["primary.link1", "primary.actions"])
    const spec = parseBlockSpecJson(JSON.stringify(declared("primary.link1Label")))
    expect(spec.coverage?.map(row => row.path)).toEqual(["primary.link1", "primary.link1Label"])
    const descriptor = {
      primary: specToPrimitive(spec.primary), coverage: spec.coverage,
      preview: { primary: { link1Label: "Contact sales", link1: { type: "external", url: "https://example.org" } } },
    }
    expect(fieldCoverageInventory(spec.type, descriptor).find(row => row.path === "primary.link1Label")?.status)
      .toBe("structural")
    // The registered check (verify) keeps the sample-gated proof.
    const label = sales.rendererBody.slice(sales.rendererBody.indexOf("<Text"), sales.rendererBody.indexOf("</a>"))
    const { rendererSource } = scaffoldBlock(sales.spec, { customRendererBody: `<section>${label}</section>` })
    const registered = { ...descriptor, primary: specToPrimitive(sales.spec.primary), coverage: sales.spec.coverage }
    expect(validateRendererBindings(rendererSource, "sales-links", registered, false)).toEqual([])
    expect(validateRendererBindings(rendererSource, "sales-links", registered, true)).toEqual([
      "field coverage sales-links: primary.link1 needs content unless its label and destination share one canonical link or button",
    ])
  })
})

describe("case 1: a paired link the Block creator cannot prove", () => {
  const spec: BlockSpec = {
    type: "row-links", label: "Row links", description: "Rows that each link somewhere.", icon: "Link", group: "misc",
    coverage: [{ path: "primary.rows[].link", status: "structural", reason: "Row destination." }],
    primary: { kind: "group", fields: { rows: { kind: "list", item: { kind: "group", fields: {
      linkLabel: { kind: "text" }, link: { kind: "link", config: { pairsWith: "linkLabel" } },
    } } } } },
  }
  it("refuses a repeated pair on a new block instead of skipping its proof; verify is unchanged", () => {
    const { rendererSource } = scaffoldBlock(spec)
    const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
    const message = "field coverage row-links: primary.rows[].link needs content unless its label and destination share one canonical link or button"
    expect(validateRendererBindings(rendererSource, spec.type, descriptor, true)).toContain(message)
    expect(validateRendererBindings(rendererSource, spec.type, descriptor, false)).not.toContain(message)
  })
})
