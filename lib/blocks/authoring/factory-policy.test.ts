import { mkdtemp, mkdir, writeFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { primitiveToSpec } from "./scaffold"
import { specToPrimitive } from "./scaffold"
import { button } from "@/convex/lib/blocks/fields"
import type { BlockStructure } from "@/convex/lib/blocks/identity"
import { group, link, relation } from "@/convex/lib/blocks/primitives"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { assertNewBlockPolicy, sampleFieldGaps } from "./factory-policy"
import { parseBlockSpecJson, persistBlockSpec } from "./persist"

const block = (
  primary: Record<string, unknown> = {},
  items?: unknown[]
): BlockStructure => ({
  id: "block-1",
  type: "custom",
  enabled: true,
  primary,
  ...(items === undefined ? {} : { items }),
})

describe("sampleFieldGaps", () => {
  test("only samples allow blank targets and relations, and still require paired labels", () => {
    const def = { primary: group({ action: button, target: link(), related: relation({ pageTypes: ["page"] }) }) }
    const action = { ...button.default, label: "Read", link: { type: "none" } }
    const sample = block({ action, target: link().default, related: {} })
    expect(sampleFieldGaps(def, sample)).toEqual([])
    expect(blockFieldGaps(def, sample)).toHaveLength(3)
    expect(sampleFieldGaps(def, block({
      ...sample.primary, action: { ...action, label: "" }, target: { type: "external", url: " " },
    })).map(gap => gap.path)).toEqual(["primary.action.link", "primary.target"])
  })
})

test("a new block's sample with one empty card title is refused, though a page with it publishes", () => {
  const heading = (words: string) => JSON.stringify({
    type: "doc", content: [{ type: "heading", attrs: { level: 3 }, ...(words ? { content: [{ type: "text", text: words }] } : {}) }],
  })
  const spec = (second: string) => parse(
    { heading: blockTitle, cards: { kind: "list", config: { min: 1 }, item: { kind: "group", fields: {
      title: { kind: "richText", config: { contract: "title", heading: { role: "itemTitle", parent: "primary.heading" } } }, note: { kind: "text" },
    } } } },
    { preview: { primary: { heading: heading("Services"), cards: [
      { title: heading("Repairs"), note: "Same day" }, { title: heading(second), note: "On site" },
    ] } } }
  )
  expect(() => assertNewBlockPolicy(spec("Visits"))).not.toThrow()
  expect(() => assertNewBlockPolicy(spec(""))).toThrow("Invalid BlockSpec: preview.primary.cards.1.title needs content")
  const saved = spec("")
  expect(blockFieldGaps({ primary: specToPrimitive(saved.primary) }, block(saved.preview!.primary as Record<string, unknown>))).toEqual([])
})

const roots: string[] = []

async function assertNoAdmissionWrite(spec: Parameters<typeof persistBlockSpec>[0], causeCode: string) {
  const root = await mkdtemp(join(tmpdir(), "b512-refusal-"))
  roots.push(root)
  await mkdir(join(root, ".formulacms", "local"), { recursive: true })
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  await expect(persistBlockSpec(spec, root)).rejects.toMatchObject({ causeCode })
  expect(await readdir(root)).toEqual([".formulacms"])
  expect(await readdir(join(root, ".formulacms/local"))).toEqual([])
}

function parse(primaryFields: Record<string, unknown>, extra = {}) {
  return parseBlockSpecJson(
    JSON.stringify({
      type: "policy-fixture",
      label: "Policy fixture",
      description: "Factory policy test fixture",
      icon: "Layers",
      group: "misc",
      primary: { kind: "group", fields: primaryFields },
      ...extra,
    })
  )
}

const blockTitle = {
  kind: "richText",
  config: {
    contract: "title",
    heading: { role: "blockTitle" },
  },
}
const titleUnder = (parent: string) => ({
  kind: "richText",
  config: { contract: "title", heading: { role: "itemTitle", parent } },
})

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

describe("new Block Type factory policy", () => {
  test("refuses top-level items before persistence writes", async () => {
    const root = await mkdtemp(join(tmpdir(), "factory-policy-"))
    roots.push(root)
    await mkdir(join(root,".formulacms"))
    await writeFile(join(root,".formulacms/place.json"),JSON.stringify({format:1,place:"mother"}))
    const spec = parse(
      { title: blockTitle },
      { items: { item: { kind: "ref", ref: "button" }, max: 2 } }
    )

    await expect(persistBlockSpec(spec, root)).rejects.toThrow(
      /named repeating list under "primary"/
    )
    expect(await readdir(root)).toEqual([".formulacms"])
    expect(await readdir(join(root,".formulacms"))).toEqual(["local","place.json"])
    expect(await readdir(join(root,".formulacms/local"))).toEqual([])
  })

  test("admits a blank sample destination only with its paired label", () => {
    const proposal = (label: string) => parse({
      label: { kind: "text" },
      destination: { kind: "link", config: { pairsWith: "label" } },
    }, { preview: { primary: { label, destination: { type: "none" } } } })
    expect(() => assertNewBlockPolicy(proposal("Read"))).not.toThrow()
    expect(() => assertNewBlockPolicy(proposal(""))).toThrow("preview.primary.destination needs content")
  })

  test("accepts named primary lists and explicit title roles", () => {
    const spec = parse({
      title: blockTitle,
      ctas: {
        kind: "list",
        item: { kind: "ref", ref: "button" },
        config: { max: 4 },
      },
    })

    expect(() => assertNewBlockPolicy(spec)).not.toThrow()
  })

  test("requires title roles and a heading parent that is a title of the block", () => {
    const accepted = parse({
      cards: {
        kind: "list",
        item: {
          kind: "group",
          fields: {
            title: {
              kind: "richText",
              config: {
                contract: "title",
                heading: { role: "itemTitle" },
              },
            },
            subtitle: titleUnder("primary.cards[3].title"),
          },
        },
        config: { max: 4 },
      },
    })
    expect(() => assertNewBlockPolicy(accepted)).toThrow(/invalid heading parent/)

    const missingRole = parse({
      title: { kind: "richText", config: { contract: "title" } },
    })
    expect(() => assertNewBlockPolicy(missingRole)).toThrow(/heading\.role/)

    const unknownParent = parse({
      title: blockTitle,
      subtitle: titleUnder("primary.missing"),
    })
    expect(() => assertNewBlockPolicy(unknownParent)).toThrow(
      /must resolve to a title field/
    )
  })

  test("rejects raw rich-text config.as while legacy items still round-trip", () => {
    expect(() =>
      parse({
        title: {
          kind: "richText",
          config: { profile: "inline", as: "h2" },
        },
      })
    ).toThrow(/config\.as is not supported/)

    const legacy = parse(
      { quote: { kind: "richText", config: { profile: "inline" } } },
      {
        items: {
          item: { kind: "group", fields: { author: { kind: "text" } } },
          max: 3,
        },
      }
    )
    expect(legacy.items).toBeDefined()
    expect(primitiveToSpec(specToPrimitive(legacy.primary))).toEqual(
      legacy.primary
    )
    expect(JSON.stringify(legacy)).not.toContain("newCreation")
  })
})

test("factory policy refuses conflicting contract/profile through the sole resolver", () => {
  const body = {
    kind: "richText",
    config: {
      contract: "basic",
      profile: "inline",
    },
  }
  expect(() =>
    assertNewBlockPolicy(parse({ title: blockTitle, body }))
  ).toThrow(/conflicts/)
  const spec = parse({
    title: blockTitle,
    body: {
      kind: "richText",
      config: { contract: "basic" },
    },
  })
  const parsedBody = spec.primary.fields.body
  if (parsedBody.kind !== "richText") throw new Error("Expected rich text body")
  parsedBody.config.profile = "inline"
  expect(() => assertNewBlockPolicy(spec)).toThrow(/conflicts/)
})

test("every stable rule id identifies its violation and retains only a prior violation", async () => {
  const { admitBlockSpec, BlockAdmissionError, existingAdmissionExemptions } = await import("./factory-policy")
  const base = parse({ quote: { kind: "text" } })
  const group = (fields: Record<string, unknown>) => ({ kind: "group", fields })
  const withFields = (fields: Record<string, unknown>) => ({ ...base, primary: group(fields) }) as typeof base
  const cases = [
    ["top-level-items", { ...base, items: { item: { kind: "ref", ref: "button" } } }],
    ["heading-as", withFields({ title: { kind: "text", config: { as: "h2" } } })],
    ["title-contract", withFields({ title: { kind: "richText", config: { contract: "title" } } })],
    ["heading-floor-parent", withFields({ title: titleUnder("primary.absent") })],
  ] as const
  for (const [rule, spec] of cases) {
    try {
      admitBlockSpec(spec as typeof base)
      throw new Error(`Expected a ${rule} refusal`)
    } catch (error) {
      expect(error).toBeInstanceOf(BlockAdmissionError)
      expect(error).toMatchObject({ rule, causeCode: expect.any(String) })
      await assertNoAdmissionWrite(spec as typeof base, (error as { causeCode: string }).causeCode)
    }
    expect(existingAdmissionExemptions(spec as typeof base, [rule])).toEqual([rule])
    expect(existingAdmissionExemptions(base, [rule])).toEqual([])
  }
})

test.each([
  ['root as', { as: 'section' }, /primary\.as is not supported/],
  ['root config.as', { config: { as: 'section' } }, /primary\.config\.as is not supported/],
])('admission refuses %s on the primary group', (_name, extra, diagnostic) => {
  const base = parse({ quote: { kind: 'text' } })
  const spec = { ...base, primary: { ...base.primary, ...extra } }
  expect(() => assertNewBlockPolicy(spec)).toThrow(diagnostic)
})

test('admission inspects a forbidden as in exempt legacy items', () => {
  const base = parse({ quote: { kind: 'text' } })
  const spec = { ...base, items: { item: { kind: 'group', fields: { label: { kind: 'text', as: 'h2' } } } } } as typeof base
  expect(() => assertNewBlockPolicy(spec, ['top-level-items']))
    .toThrow(/items\[\]\.label\.as is not supported/)
})

test('shared rule helpers preserve parser diagnostics', () => {
  try {
    parse({ heading: { kind: 'richText', config: { profile: 'inline', as: 'h2' } } })
    throw new Error('expected parser refusal')
  } catch (error) {
    expect((error as Error).message).toBe('Invalid BlockSpec: primary.fields.heading.config.as is not supported; use a rich-text heading contract')
  }
})

// B512 case 1: distinct causes remain machine-readable, including parser errors.
test.each([
  ["title-role", { title: { kind: "richText", config: { contract: "title" } } }, {}],
  ["parent-invalid", { title: titleUnder("primary.absent") }, {}],
  ["parent-invalid", { title: { ...blockTitle, config: { ...blockTitle.config, heading: { role: "blockTitle", parent: "page.heading" } } } }, {}],
  ["outline-cycle", { a: { ...blockTitle, config: { contract: "title", heading: { role: "blockTitle", parent: "primary.b" } } }, b: { ...blockTitle, config: { contract: "title", heading: { role: "blockTitle", parent: "primary.a" } } } }, {}],
])("B512 cause %s", async (causeCode, fields, extra) => {
  const spec = parse(fields, extra)
  try {
    assertNewBlockPolicy(spec)
    throw new Error("Expected refusal")
  } catch (error) {
    expect(error).toMatchObject({ causeCode })
  }
  await assertNoAdmissionWrite(spec, causeCode)
})

// B512 case 1: remaining outline causes preserve the old string API and policy.
test("B512 finite outline causes and both heading-tag placements", async () => {
  const { validateOutlineDescriptor, validateOutlineIssues } = await import("@/lib/blocks/outline-descriptor")
  const { assertFieldHasNoAs } = await import("./factory-policy")
  for (const field of [{ as: "h2" }, { config: { as: "h2" } }]) {
    expect(() => assertFieldHasNoAs(field, "primary.title", "parser"))
      .toThrowError(expect.objectContaining({ rule: "heading-as", causeCode: "heading-tag" }))
  }
  const outlines = [
    ["outline-parent", { fields: { a: { parent: "absent" } } }],
    ["outline-item", { repeatedPaths: ["primary.cards"], fields: { a: { parent: "primary.cards.title" }, "primary.cards.title": {} } }],
    ["outline-cycle", { fields: { a: { parent: "b" }, b: { parent: "a" } } }],
  ] as const
  for (const [cause, fields] of outlines) {
    const descriptor: import("@/lib/blocks/outline-descriptor").BlockOutlineDescriptor = { fields: fields.fields, ...("repeatedPaths" in fields ? { repeatedPaths: [...fields.repeatedPaths] } : {}) }
    expect(validateOutlineIssues(descriptor)[0]).toMatchObject({ cause })
    expect(validateOutlineDescriptor(descriptor)).toEqual(validateOutlineIssues(descriptor).map((issue) => issue.message))
  }
  // Exercise the admission throw site, including a repeated-item sibling.
  const itemTitle = { kind: "richText", config: { contract: "title", heading: { role: "itemTitle" } } }
  const cards = { kind: "list", item: { kind: "group", fields: { title: itemTitle } }, config: { max: 2 } }
  const cases = [
    ["outline-item", parse({ cards, title: { ...blockTitle, config: { contract: "title", heading: { role: "blockTitle", parent: "primary.cards.title" } } } })],
    ["outline-parent", parse({ cards, title: titleUnder("primary.cards[0].title") })],
  ] as const
  for (const [causeCode, spec] of cases) {
    expect(() => assertNewBlockPolicy(spec)).toThrowError(expect.objectContaining({ causeCode }))
    await assertNoAdmissionWrite(spec, causeCode)
  }
})

test("R1 checks proposal content before renderer generation", () => {
  const spec = parse({ heading: { kind: "text" }, count: { kind: "number", config: { default: 0 } }, visible: { kind: "boolean", config: { default: false } } })
  expect(() => assertNewBlockPolicy(spec)).not.toThrow()
  expect(() => assertNewBlockPolicy({ ...spec, localizedSample: { fr: { heading: "  " } } })).toThrow("localizedSample.fr.heading")
  expect(() => assertNewBlockPolicy(parse({
    cards: { kind: "list", item: { kind: "group", fields: { copy: { kind: "text", optional: true } } } },
  }))).toThrow("primary.cards[].copy must be required")
})
