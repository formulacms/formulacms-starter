/// <reference types="vite/client" />
import { describe, expect, test, vi } from "vitest"
import { convexTest } from "convex-test"
import { validate } from "convex-helpers/validators"
import schema from "../../schema"
import { fixtureButtonsDef, fixtureButtonsType } from "@/test-utils/fixture-blocks"
import type { Infer } from "convex/values"
import { button, imageField } from "./fields"
import { icon } from "./primitives"
import { blockOutputShape } from "./requiredFields"
import { primitiveToSpec } from "@/lib/blocks/authoring/scaffold"
import type { Block } from "./index"
import { createSampleBlock } from "./sample"
import { writeBlockFields } from "../richtext/write"
import { assertIconValueAcceptable, storedContentPreservation, validateBlocksIcons } from "./validate"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})

type ButtonBlock = Infer<typeof fixtureButtonsDef.validator>
const historicalIcon = { alt: "", height: 800, url: "/block-placeholders/placeholder.png", width: 1200 }

const row = (icon: ButtonBlock["items"][number]["icon"], identity: Record<string, string> = {}) => ({
  label: "Contact", link: { type: "external" as const, url: "https://example.com/contact" },
  withIcon: true, icon, enabled: true, ...identity,
})
const buttons = (items: ButtonBlock["items"]): ButtonBlock => ({ ...(createSampleBlock(fixtureButtonsType) as unknown as ButtonBlock), id: "button-fixture", items })
// Test-only descriptors are registered by the mock, outside the shipped union.
const normalize = (block: ButtonBlock) =>
  writeBlockFields(block as unknown as Block, "en").value as unknown as ButtonBlock
const specimen = buttons([
  { ...row(historicalIcon), id: "a", itemId: "row-a", variant: "primary", withIcon: false },
  { ...row(historicalIcon), id: "b", itemId: "row-b", variant: "primary", withIcon: false },
])
const check = (incoming: ButtonBlock, stored: ButtonBlock, locale = "en") => {
  const t = convexTest(schema, import.meta.glob("../../**/*.ts"))
  return t.run((ctx) => validateBlocksIcons(ctx, [incoming] as unknown as Block[],
    { ...storedContentPreservation("en", { blocks: [stored] as unknown as Block[] }, "draft", 1)!, locale }))
}

describe("D1a button stored-value contract", () => {
  test("button schema widens to icon union and optional placement without materializing defaults", () => {
    expect(button.config.fields.icon.kind).toBe("icon")
    expect(button.config.fields.iconPlacement.default).toBe("left")
    expect(validate(fixtureButtonsDef.validator, specimen, { throw: true })).toBe(true)
    for (const icon of ["Mail", {}, { url: "https://example.com/icon.svg", alt: "Arrow" }]) {
      const value = buttons([{ ...row(icon), iconPlacement: "right" }])
      expect(validate(fixtureButtonsDef.validator, value, { throw: true })).toBe(true)
    }
    expect(validate(fixtureButtonsDef.validator, buttons([{ ...row("Mail"), iconPlacement: "above" } as never]))).toBe(false)
    const stored = structuredClone(specimen)
    if (!validate(fixtureButtonsDef.validator, stored, { throw: true })) throw new Error("Invalid historical button list")
    const rewritten = normalize(stored)
    expect(rewritten.items).toEqual(specimen.items)
    expect(rewritten.items.every((r) => !("iconPlacement" in r))).toBe(true)
  })

  test.each([{}, { url: "https://example.com/icon.svg", alt: "Arrow" }, specimen.items[0]!.icon])(
    "unchanged historical %j survives a label edit, including hidden icons", async (icon) => {
      for (const withIcon of [true, false]) {
        const stored = buttons([{ ...row(icon), withIcon }])
        const incoming = structuredClone(stored)
        incoming.items[0]!.label = '{"looks":"structured"} <b>plain</b> **label**'
        const bytes = JSON.stringify(incoming.items[0]!.icon)
        await expect(check(incoming, stored)).resolves.toBeNull()
        expect(JSON.stringify(incoming.items[0]!.icon)).toBe(bytes)
        await expect(check(incoming, stored, "fr")).resolves.toBeNull()
      }
    }
  )

  test.each(["itemId", "id"])("reordering with %s and reusing image values remain accepted", async (key) => {
    const stored = buttons([row({ url: "https://example.com/a.svg" }, { [key]: "a" }), row({ url: "https://example.com/b.svg" }, { [key]: "b" })])
    const incoming = buttons(structuredClone([...stored.items].reverse()))
    await expect(check(incoming, stored)).resolves.toBeNull()
    incoming.items[0]!.icon = stored.items[0]!.icon
    await expect(check(incoming, stored)).resolves.toBeNull()
  })

  test("ID-less rows retain exact icons after normalizer assigns itemId and across reorder", async () => {
    const stored = buttons([row({ url: "https://example.com/a.svg" }), row("Mail", { itemId: "b" })])
    const normalized = normalize(stored)
    expect(normalized.items[0]!.itemId).toBeTruthy()
    await expect(check(normalized, stored)).resolves.toBeNull()
    const reordered = buttons([structuredClone(stored.items[1]!), structuredClone(stored.items[0]!)])
    await expect(check(reordered, stored)).resolves.toBeNull()
    // Option A accepts image values independently of newly allocated button IDs.
    await expect(check(buttons([row(stored.items[0]!.icon, { id: "new" }), stored.items[1]!]), stored)).resolves.toBeNull()
  })

  test("two ID-less rows can swap images and edit copied image metadata", async () => {
    const stored = buttons([row({ url: "https://example.com/a.svg", alt: "A" }), row({ url: "https://example.com/b.svg", alt: "B" })])
    const incoming = buttons(structuredClone([...stored.items].reverse()))
    const bytes = incoming.items.map((r) => JSON.stringify(r.icon))
    await expect(check(incoming, stored)).resolves.toBeNull()
    expect(incoming.items.map((r) => JSON.stringify(r.icon))).toEqual(bytes)
    const normalized = normalize(incoming)
    await expect(check(normalized, stored)).resolves.toBeNull()
    normalized.items[0]!.icon = { ...stored.items[1]!.icon as object, alt: "Changed" }
    await expect(check(normalized, stored)).resolves.toBeNull()
  })

  test("image acceptance is independent of duplicate or conflicting identities", async () => {
    for (const key of ["itemId", "id"]) {
      const stored = buttons([row({ url: "https://example.com/a.svg" }, { [key]: "a" }), row({ url: "https://example.com/b.svg" }, { [key]: "b" })])
      const duplicate = structuredClone(stored)
      Object.assign(duplicate.items[1]!, { [key]: "a" })
      await expect(check(duplicate, stored)).resolves.toBeNull()
      await expect(check(stored, duplicate)).resolves.toBeNull()
    }
    const stored = buttons([row({}, { itemId: "a", id: "one" }), row({}, { itemId: "b", id: "two" })])
    const conflicting = structuredClone(stored)
    conflicting.items[0]!.id = "two"
    await expect(check(conflicting, stored)).resolves.toBeNull()
  })

  test("new URL objects and changed metadata are accepted without trusted bytes", async () => {
    const stored = buttons([row({ url: "https://example.com/a.svg", alt: "Original" }, { itemId: "a" })])
    const changed = structuredClone(stored)
    changed.items[0]!.icon = { ...stored.items[0]!.icon as object, alt: "Changed" }
    await expect(check(changed, stored)).resolves.toBeNull()
    await expect(check({ ...stored, id: "other" }, stored)).resolves.toBeNull()
    await expect(check(stored, buttons([]))).resolves.toBeNull()
  })
})


test("button image acceptance is descriptor-bound, with unknown names and block Image-kind uploads still refused", async () => {
  const t = convexTest(schema, import.meta.glob("../../**/*.ts"))
  await t.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob(["old"], { type: "image/png" }))
    const url = (await ctx.storage.getUrl(storageId))!
    await ctx.db.insert("media", { storageId, url, kind: "image", filename: "old.png", mimeType: "image/png", size: 3, uploadedAt: 1 })
    for (const value of [{}, { storageId }, { storageId, url }, { url }, { url, alt: "Changed" }]) {
      expect(validate(imageField, value)).toBe(true)
      await expect(assertIconValueAcceptable(ctx, button.config.fields.icon, value, { unchanged: false })).resolves.toBeUndefined()
    }
    await expect(assertIconValueAcceptable(ctx, button.config.fields.icon, "UnknownButtonIcon", { unchanged: false })).rejects.toThrow("ICON_NAME_UNKNOWN")
    await expect(assertIconValueAcceptable(ctx, icon(), { storageId, url }, { unchanged: false })).rejects.toThrow("ICON_MEDIA_INVALID")
  })
  // The internal compatibility flag does not become creator input/output.
  expect(primitiveToSpec(button.config.fields.icon)).toEqual({ kind: "icon", optional: true })
  for (const control of ["icon", "iconPlacement", "withIcon"]) {
    expect(blockOutputShape(fixtureButtonsDef).some(field => field.writable && field.path.endsWith(`.${control}`))).toBe(false)
  }
})
