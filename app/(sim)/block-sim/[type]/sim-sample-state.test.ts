import { vi } from "vitest"
import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it } from "vitest"
import { createSampleBlock } from "@/lib/blocks/sample"
import {
  sampleFields,
  projectSamples,
  validSampleValue,
  readSampleStorage,
  sampleStorageKey,
  writeSampleStorage,
} from "./sim-sample-state"

const paragraph = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  })
describe("real simulator sample contracts", () => {
  it("keeps every contact form text field editable and rejects unknown paths", blockProfile([]), () => {
    const seed = createSampleBlock(formType)
    const fields = sampleFields(seed)
    expect(fields.map(field => field.path)).toEqual(["primary.heading", "primary.submitLabel", "primary.thankYouMessage"])
    const values = Object.fromEntries(fields.map((field) => [field.path, field.value]))
    let saved = ""
    expect(writeSampleStorage({ setItem: (_key, value) => { saved = value } }, "key", values, fields)).toBe(true)
    expect(readSampleStorage({ getItem: () => saved }, "key", fields)).toEqual(values)
    expect(writeSampleStorage({ setItem: () => {} }, "key", { ...values, "primary.unknown": "bad" }, fields)).toBe(false)
  })
  it("derives at most ten text fields from each real curated descriptor", blockProfile([]), () => {
    const expected = {
      [bannerType]: 6,
      [articleType]: 2,
    }
    for (const type of [bannerType, articleType] as const) {
      const fields = sampleFields(createSampleBlock(type))
      expect(fields.length).toBeGreaterThan(0)
      expect(fields.length).toBeLessThanOrEqual(10)
      expect(fields.length).toBe(expected[type])
      expect(fields.some((field) => /\.(id|itemId)$/.test(field.path))).toBe(
        false
      )
      expect(fields.some((field) => /icon|image|url/.test(field.path))).toBe(
        false
      )
    }
  })
  it("refuses internal button ID injection through projection and storage while preserving labels and identity", blockProfile([]), () => {
    const seed = createSampleBlock(bannerType)
    const fields = sampleFields(seed)
    const values = {
      "items.0.id": "changed-identity",
      "items.0.label": "A real label",
    }
    const next = projectSamples(seed, values)
    expect(next.items[0].id).toBe(seed.items[0].id)
    expect(next.items[0].label).toBe("A real label")
    expect(next.items[0].itemId).toBe(projectSamples(seed, {}).items[0].itemId)
    expect(
      readSampleStorage(
        { getItem: () => JSON.stringify(values) },
        "key",
        fields
      )
    ).toEqual({})
  })
  it("projects real block values, retaining stable row identity", blockProfile([]), () => {
    const seed = createSampleBlock(bannerType)
    const fields = sampleFields(seed)
    const field = fields.find((field) => field.path === "items.0.label")!
    const label = "Changed"
    const next = projectSamples(seed, { [field.path]: label })
    expect(next.items[0].label).toBe(label)
    expect(next.items[0].itemId).toBe(projectSamples(seed, {}).items[0].itemId)
    expect(seed.items[0].label).not.toBe(next.items[0].label)
    expect(projectSamples(seed, { "primary.noSuchField": "bad" })).toEqual(
      projectSamples(seed, {})
    )
  })
  it("admits canonical real-profile bodies and rejects structure in inline fields", blockProfile([]), () => {
    const answer = sampleFields(createSampleBlock(articleType)).find(
      (field) => field.path === "primary.body"
    )!
    const intro = sampleFields(createSampleBlock(bannerType)).find(
      (field) => field.path === "primary.description" && field.contract === "inline"
    )!
    const doc = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Paragraph" }] },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Heading" }],
        },
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Subheading" }],
        },
        ...["bulletList", "orderedList"].map((type) => ({
          type,
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Item" }],
                },
              ],
            },
          ],
        })),
      ],
    })
    expect(validSampleValue(answer, doc)).toBe(true)
    expect(validSampleValue(intro, doc)).toBe(false)
    for (const value of [
      "not json",
      "{}",
      '{"type":"doc","content":[{"type":"text","text":"bad"}]}',
      paragraph("X").replace(
        '"type":"paragraph"',
        '"type":"paragraph","attrs":{"class":"bad"}'
      ),
    ]) {
      expect(validSampleValue(answer, value)).toBe(false)
    }
  })
  it("uses versioned storage and safely refuses malformed or blocked storage", blockProfile([]), () => {
    const fields = sampleFields(createSampleBlock(bannerType))
    expect(
      sampleStorageKey(bannerType, "default", "en", "default")
    ).toContain(":v1:")
    expect(
      readSampleStorage(
        {
          getItem() {
            throw Error("blocked")
          },
        },
        "key",
        fields
      )
    ).toEqual({})
    expect(
      readSampleStorage(
        { getItem: () => JSON.stringify({ unknown: "bad" }) },
        "key",
        fields
      )
    ).toEqual({})
  })
  it("isolates storage by block, presentation, locale and preset and refuses partial corruption", blockProfile([]), () => {
    const base = [bannerType, "default", "en", "default"] as const
    const keys = [
      sampleStorageKey(...base),
      ...base.map((_, index) =>
        sampleStorageKey(
          ...(base.map((part, at) =>
            index === at ? `${part}:different` : part
          ) as [string, string, string, string])
        )
      ),
    ]
    expect(new Set(keys).size).toBe(5)
    const fields = sampleFields(createSampleBlock(bannerType))
    const plain = fields.find((field) => field.path === "primary.eyebrow")!
    const values = { [plain.path]: '<b>{"literal":true}</b>' }
    let stored = ""
    const storage = {
      getItem: () => stored,
      setItem: (_key: string, value: string) => {
        stored = value
      },
    }
    expect(writeSampleStorage(storage, keys[0], values, fields)).toBe(true)
    expect(readSampleStorage(storage, keys[0], fields)).toEqual(values)
    expect(
      writeSampleStorage(
        storage,
        keys[0],
        { ...values, unknown: "corrupt" },
        fields
      )
    ).toBe(false)
    expect(
      readSampleStorage(
        { getItem: () => JSON.stringify({ ...values, unknown: "corrupt" }) },
        keys[0],
        fields
      )
    ).toEqual({})
    expect(
      readSampleStorage({ getItem: () => '{"bad' }, keys[0], fields)
    ).toEqual({})
    expect(
      writeSampleStorage(
        {
          setItem() {
            throw Error("blocked")
          },
        },
        keys[0],
        values,
        fields
      )
    ).toBe(false)
  })
})

for (const profileRow of [bannerType] as const) {
  it.each([profileRow])("%s simulator projects its inline description, refuses lists and reset preserves one paragraph", blockProfile([]),
    (type) => {
      const seed = createSampleBlock(type)
      const fields = sampleFields(seed).filter(
        (field) => field.path === "primary.description"
      )
      expect(fields.map((field) => field.contract)).toEqual(["inline"])
      const list = JSON.stringify({
        type: "doc",
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Item" }],
                  },
                ],
              },
            ],
          },
        ],
      })
      const value = JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "First", marks: [{ type: "bold" }] },
              { type: "hardBreak" },
              { type: "text", text: "Last" },
            ],
          },
        ],
      })
      for (const field of fields) {
        expect(validSampleValue(field, list)).toBe(false)
        expect(validSampleValue(field, value)).toBe(true)
      }
      const edited = projectSamples(
        seed,
        Object.fromEntries(fields.map((field) => [field.path, value]))
      )
      expect(edited.primary.description).toBe(value)
      expect(sampleFields(projectSamples(seed, {}))).toEqual(sampleFields(seed))
      for (const field of fields)
        expect(JSON.parse(field.value).content).toHaveLength(1)
    }
  )
}


it("reads legacy reserved metadata without writing revision metadata again", () => {
  const fields = [{ path: "primary.text", contract: "plain" as const, value: "Saved" }]
  const legacy = JSON.stringify({ "primary.text": "Draft", __sourceHash: "old-revision", __expected: { "primary.text": "Saved" } })
  expect(readSampleStorage({ getItem: () => legacy }, "key", fields)).toEqual({ "primary.text": "Draft" })
  let stored = ""
  expect(writeSampleStorage({ setItem: (_key, value) => { stored = value } }, "key", { "primary.text": "Draft" }, fields, "obsolete", { "primary.text": "Saved" })).toBe(true)
  expect(JSON.parse(stored)).toEqual({ "primary.text": "Draft", __expected: { "primary.text": "Saved" } })
})
