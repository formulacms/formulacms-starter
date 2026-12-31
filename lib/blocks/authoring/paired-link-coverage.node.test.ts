// A new block with a paired link (a destination plus its separately bound
// label) cannot excuse that pair with its own coverage rows. Registered
// definitions and ordinary updates are not judged again.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { convertedBlock } from "@/test-utils/converted-blocks"
import { anchor, destination, listOf, none, pair, rows, words } from "@/test-utils/link-blocks"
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
// Written by the converter of From code: link1, its label link1Label and the exact destination row.
const sales = convertedBlock("link")
const body = sales.body.replace(/<\/section>$/,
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
    await expect(previewBlockSpecPersistence(declaredInline("primary.actions"), { rendererBody: sales.body }))
      .rejects.toThrow(message)
  })

  it("refuses a whole inline button list declaration in final persistence without writing, then saves the list Buttons renders", async () => {
    const at = await fixture()
    const before = await files(at)
    await expect(persistBlockSpec(declaredInline("primary.actions"), { root: at, rendererBody: sales.body }))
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
      await expect(previewBlockSpecPersistence(spec, { rendererBody: sales.body })).rejects.toThrow(message)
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
    const label = sales.body.slice(sales.body.indexOf("<Text"), sales.body.indexOf("</a>"))
    const { rendererSource } = scaffoldBlock(sales.spec, { customRendererBody: `<section>${label}</section>` })
    const registered = { ...descriptor, primary: specToPrimitive(sales.spec.primary), coverage: sales.spec.coverage }
    expect(validateRendererBindings(rendererSource, "sales-links", registered, false)).toEqual([])
    expect(validateRendererBindings(rendererSource, "sales-links", registered, true)).toEqual([
      expect.stringContaining("field coverage sales-links: primary.link1 needs content unless its label and destination share one canonical link or button"),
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
    expect(validateRendererBindings(rendererSource, spec.type, descriptor, true).join("\n")).toContain(message)
    expect(validateRendererBindings(rendererSource, spec.type, descriptor, false).join("\n")).not.toContain(message)
  })
})

// `<Button asChild>` gives its look to its only child and draws no tag of its own, so the link in it is as
// proven as a link that stands directly in the section or in a row.
describe("a link in a button of the site", () => {
  const part = 'import { Button } from "@/site/parts/ui/button"\nimport { Badge } from "@/site/parts/ui/badge"\nimport Link from "next/link"\n'
  const places = {
    "the section": { block: "linkInTag", path: "primary.link1" },
    "a list row": { block: "linkInRows", path: "primary.list1[].link1" },
  } as const
  const message = (path: string) => `${path} needs content unless its label and destination share one canonical link or button`
  const check = (place: keyof typeof places, change: (link: string) => string, { factory = true, address = false, imports = part, target = "site/blocks/sales-links/renderer.tsx" } = {}) => {
    const { spec, body: rendererBody } = convertedBlock(places[place].block)
    const changed = rendererBody.replace(/<a[\s\S]*<\/a>/, change)
    expect(changed).not.toBe(rendererBody)
    const preview = JSON.parse(JSON.stringify(spec.preview), (_, value) =>
      address && value?.type === "none" ? { type: "external", url: "https://example.org" } : value)
    expect(JSON.stringify(preview).includes('"none"')).toBe(!address)
    const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage, preview }
    const { rendererSource } = scaffoldBlock(spec, { customRendererBody: changed })
    return validateRendererBindings(`${imports}${rendererSource}`, spec.type, descriptor, factory, target)
  }
  const each = Object.keys(places) as (keyof typeof places)[]

  it.each(each)("is proven in %s, with and without an address in the example, for a copy and for verify-block", place => {
    for (const factory of [true, false])
      for (const address of [true, false]) {
        expect.soft(check(place, link => `<Button asChild size="lg">${link}</Button>`, { factory, address })).toEqual([])
        expect.soft(check(place, link => `<Button size={"lg"} variant="outline" className="mt-4" asChild>\n  ${link}\n</Button>`, { factory, address })).toEqual([])
      }
  })

  it("the message says what to do; an address in the example helps a block of the site, not a new block", () => {
    const loose = (link: string) => `<Button size="lg">${link}</Button>`
    const advice = "Put the label and the address in one <a>, directly in the section"
    const start = `field coverage sales-links: ${message("primary.link1")}. ${advice} or in the button of the site (site/parts/ui/button) with asChild`
    expect(check("the section", loose, { factory: false })).toEqual([`${start}, or give the example link an address.`])
    expect(check("the section", loose, { factory: false, address: true })).toEqual([])
    expect(check("the section", loose, { address: true })).toContain(`${start}.`)
    expect(check("a list row", loose).join("\n")).toContain("directly in the list row or in the button of the site")
    // Outside a site there is no button of the site.
    expect(check("the section", loose, { target: "components/blocks/sales-links.tsx" })).toContain(`field coverage sales-links: ${message("primary.link1")}. ${advice}.`)
  })

  it.each([
    ["a part without asChild", (link: string) => `<Button size="lg">${link}</Button>`],
    ["asChild with a value", (link: string) => `<Button asChild={false}>${link}</Button>`],
    ["a second child", (link: string) => `<Button asChild>${link}<span>New</span></Button>`],
    ["a word beside the link", (link: string) => `<Button asChild>Go ${link}</Button>`],
    // React keeps a space on the same line as a second child, and Slot then stops the page.
    ["a space on the line of the link", (link: string) => `<Button asChild> ${link}</Button>`],
    ["a computed attribute", (link: string) => `<Button asChild size={ctx.locale === "fr" ? "sm" : "lg"}>${link}</Button>`],
    ["a spread", (link: string) => `<Button asChild {...{ size: "lg" }}>${link}</Button>`],
    // The button hands every other property on to the link: nobody could click or reach this one.
    ["inert", (link: string) => `<Button asChild inert>${link}</Button>`],
    ["aria-hidden", (link: string) => `<Button asChild aria-hidden="true">${link}</Button>`],
    ["a fixed tabIndex", (link: string) => `<Button asChild tabIndex={-1}>${link}</Button>`],
    ["a part round the part", (link: string) => `<Badge asChild><Button asChild>${link}</Button></Badge>`],
    ["a button inside a link", (link: string) => `<Link href="/"><Button asChild>${link}</Button></Link>`],
    ["a button between the link and its label", (link: string) => link.replace(/<Text[\s\S]*\/>/, "<Button asChild>$&</Button>")],
  ])("stays refused with %s", (_, change) => {
    for (const place of each) expect.soft(check(place, change).join("\n"), place).toContain(message(places[place].path))
  })

  // Any other component may take asChild and ignore it. Then the page shows a button that has lost its address.
  it.each([
    ["the button of a package", 'import { Button } from "some-ui"\n'],
    // Without "@/" this is the name of a package, not a path of the site.
    ["a package with the path of the button", 'import { Button } from "site/parts/ui/button"\n'],
    ["a package with the path of the list of parts", 'import { Button } from "lib/site/parts.generated"\n'],
    ["another part of the site under the same name", 'import { Button } from "@/site/parts/cards"\n'],
    ["another export of the button part", 'import { buttonVariants as Button } from "@/site/parts/ui/button"\n'],
  ])("stays refused with %s", (_, imports) => {
    for (const place of each) expect.soft(check(place, link => `<Button asChild>${link}</Button>`, { imports }).join("\n"), place).toContain(message(places[place].path))
  })

  it.each([
    ["another name", 'import { Button as Cta } from "@/site/parts/ui/button"\n', "Cta"],
    ["a relative path", 'import { Button } from "../../parts/ui/button"\n', "Button"],
    ["the list of parts that FormulaCMS makes", 'import { Button } from "@/lib/site/parts.generated"\n', "Button"],
  ])("is proven when the button of the site comes in with %s", (_, imports, name) => {
    for (const place of each) expect.soft(check(place, link => `<${name} asChild>${link}</${name}>`, { imports }), place).toEqual([])
  })

  it("stays refused with a component that the site may not import, and outside a site", () => {
    const own = (link: string) => `<Button asChild>${link}</Button>`
    for (const place of each) {
      for (const options of [{ imports: part.replace("site/parts", "components") }, { target: "components/blocks/sales-links.tsx" }]) {
        const failures = check(place, own, options).join("\n")
        expect.soft(failures).toContain("unsupported renderer output component <Button>")
        expect.soft(failures).toContain(message(places[place].path))
      }
    }
  })
})

// A site owner puts <MoveCards> from site/parts/ round linked cards to move them with a library.
// The links stay in the renderer, so the part does not change their proof.
describe("links inside a part of the site", () => {
  const imports = 'import { MoveCards } from "@/site/parts/move-cards"\nimport { Button } from "@/site/parts/ui/button"\n'
  const refusal = (path: string) => `${path} needs content unless its label and destination share one canonical link or button`
  const inner = { ...pair(1), days: listOf(pair(1)) }
  const spec: BlockSpec = {
    type: "race-links", label: "Race links", description: "Races with their days.", icon: "Map", group: "misc",
    coverage: ["primary.link1", "primary.races[].link1", "primary.races[].days[].link1"].map(destination),
    primary: { kind: "group", fields: { ...pair(1), races: listOf(inner) } },
    preview: { primary: { link1Label: "All races", link1: none, races: ["Monza", "Spa"].map(name =>
      ({ link1Label: name, link1: none, days: [{ link1Label: `${name} Sunday`, link1: none }] })) } },
  }
  const race = "primary.races[${index0}]."
  const day = `${race}days[\${index1}].`
  const allRaces = anchor("primary", 1, "primary.")
  const oneRace = anchor("item0", 1, race)
  const body = `<section className="py-8">${allRaces}<ul className="grid">${rows(0, "primary", "races", "p-4",
    `${oneRace}<ul className="flex">${rows(1, "item0", "days", "p-1", anchor("item1", 1, day))}</ul>`)}</ul></section>`
  const check = (rendererBody: string, factory: boolean) => {
    const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
    const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage, preview: { primary: spec.preview!.primary } }
    return validateRendererBindings(imports + rendererSource, spec.type, descriptor, factory, "site/blocks/race-links/renderer.tsx").join("\n")
  }
  const round = (what: string, tag = "MoveCards", props = "") => {
    expect(body).toContain(what)
    return body.replace(what, `<${tag}${props}>${what}</${tag}>`)
  }
  const list = body.slice(body.indexOf("<ul"), body.lastIndexOf("</section>"))

  it.each([
    ["the whole list", round(list)],
    ["everything in the section", round(allRaces + list)],
    ["the link of each card", round(oneRace)],
    ["a tag that holds the list", round(list).replace("<MoveCards>", '<div className="mt-8"><MoveCards>\n  ').replace("</MoveCards>", "\n</MoveCards></div>")],
  ])("are proven with the part round %s, for a copy and for verify-block", (_, wrapped) => {
    for (const factory of [true, false]) expect.soft(check(wrapped, factory)).toBe("")
  })

  it("still need their own label and address", () => {
    const loose = round(allRaces + list).replace(allRaces, words("primary.link1Label"))
    expect(check(loose, false)).toContain(refusal("primary.link1"))
    const swapped = round(allRaces + list).replace(`\`${day}link1Label\``, `\`${race}link1Label\``)
    expect(check(swapped, false)).toContain(refusal("primary.races[].days[].link1"))
  })

  it.each([
    ["a part with a property", round(allRaces, "MoveCards", " asChild")],
    ["the button of the site without asChild", round(allRaces, "Button")],
    ["a part between the link and its label", round(words("primary.link1Label"))],
  ])("stay refused with %s", (_, wrapped) => {
    expect(check(wrapped, false)).toContain(refusal("primary.link1"))
  })
})
