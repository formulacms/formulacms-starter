/// <reference types="vite/client" />

import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, test, vi } from "vitest"
import { convexTest } from "convex-test"
import schema from "../../schema"
import { validate } from "convex-helpers/validators"
import { ConvexError } from "convex/values"
import * as lucide from "lucide-react"
import { SYSTEM_ICON_NAMES, isSystemIconName } from "./iconNames"
import { BLOCK_ICON_NAMES } from "@/lib/blocks/icon-names"
import { MENU_ICON_NAMES } from "../menu"
import { SYSTEM_BRAND_ICONS, SYSTEM_ICON_GROUPS } from "@/lib/blocks/system-icon-data"
import { BRAND_ICON_COMPONENTS } from "@/components/blocks/brand-icons"
import { icon, image, isUploadedIconValue, isPrimitiveValueEmpty, text } from "./primitives"
import { blockFieldGaps } from "./requiredFields"
import {
  ICON_NAME_UNKNOWN,
  ICON_MEDIA_INVALID,
  assertIconValueAcceptable,
  storedContentPreservation,
  validateBlocksIcons,
  validateBlocksRichText,
} from "./validate"
import { createSampleBlock } from "./sample"
import { ICON_CARD_DEF, iconCardBlock } from "@/test-utils/icon-card-fixture"
import { asFixtureProse, fixtureProseType } from "@/test-utils/fixture-blocks"
import type { Block } from "./index"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/convex/lib/blocks")>()
  const fixture = await import("@/test-utils/icon-card-fixture")
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const blocks = withFixtureBlocks(actual, { definitions: ALL_FIXTURE_BLOCK_DEFS })
  return {
    ...blocks,
    readBlockDefinition: (type: string) =>
      type === fixture.ICON_CARD_TYPE
        ? fixture.ICON_CARD_DEF
        : blocks.readBlockDefinition(type),
  }
})

const t = convexTest(schema, import.meta.glob("../../**/*.ts"))
const checkIcons = (...args: Parameters<typeof validateBlocksIcons> extends [unknown, ...infer Rest] ? Rest : never) =>
  t.run((ctx) => validateBlocksIcons(ctx, ...args))
const asBlocks = (...blocks: ReturnType<typeof iconCardBlock>[]) =>
  blocks as unknown as Block[]
const write = (primary: Record<string, unknown>) =>
  checkIcons(asBlocks(iconCardBlock({ title: "T", ...primary })))

async function refusal(fn: () => Promise<void>): Promise<unknown> {
  try {
    await fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError)
    return (error as { data: unknown }).data
  }
  throw new Error("expected the write to be refused")
}

describe("system icon list (decided list 1, 2, 4)", () => {
  test("holds 311 unique names: 297 Lucide then 14 Brand<Name>", () => {
    expect(SYSTEM_ICON_NAMES).toHaveLength(311)
    expect(new Set(SYSTEM_ICON_NAMES).size).toBe(311)
    const brands = SYSTEM_ICON_NAMES.filter((n) => n.startsWith("Brand"))
    expect(brands).toHaveLength(14)
    expect(SYSTEM_ICON_NAMES.slice(297)).toEqual(brands)
  })

  test("seam: every Lucide name is a real lucide-react export, every brand a copied component", () => {
    for (const name of SYSTEM_ICON_NAMES.slice(0, 297))
      expect(lucide, name).toHaveProperty(name)
    for (const name of SYSTEM_ICON_NAMES.slice(297))
      expect(BRAND_ICON_COMPONENTS, name).toHaveProperty(name)
  })

  test("the picker data keeps the approved groups and order and names each icon once", () => {
    const grouped = SYSTEM_ICON_GROUPS.flatMap((g) => g.items.map((i) => i.name))
    expect(grouped).toEqual(SYSTEM_ICON_NAMES.slice(0, 297))
    expect(SYSTEM_BRAND_ICONS.map((b) => b.name)).toEqual(SYSTEM_ICON_NAMES.slice(297))
    for (const g of SYSTEM_ICON_GROUPS)
      for (const i of g.items) {
        expect(i.en, i.name).not.toBe("")
        expect(i.fr, i.name).not.toBe("")
      }
  })

  test("isSystemIconName is exact: case, kebab-case, aliases and inherited keys are refused", () => {
    expect(isSystemIconName("Mail")).toBe(true)
    expect(isSystemIconName("BrandGithub")).toBe(true)
    for (const bad of ["mail", "cloud-upload", "HelpCircle", "NotAnIcon", "", " Mail", "constructor", "__proto__", "toString", undefined, null, 3])
      expect(isSystemIconName(bad), String(bad)).toBe(false)
  })

  test("today's 12 block names stay valid system names (stored values keep working)", () => {
    for (const name of BLOCK_ICON_NAMES) expect(isSystemIconName(name), name).toBe(true)
  })

  test("45 menu names: 39 are system names, the other 6 are the renderer's aliases", () => {
    const outside = MENU_ICON_NAMES.filter((n) => !isSystemIconName(n))
    expect(outside).toEqual(["Music", "HelpCircle", "AlertCircle", "CheckCircle", "Home", "Unlock"])
  })
})

describe("icon() field kind (decided list 5; case 6)", () => {
  test("reuses the image object validator alongside every stored string", () => {
    expect(icon().validator.kind).toBe("union")
    expect(icon().validator.members[0].kind).toBe("string")
    const { textColour, ...file } = icon().validator.members[1].fields
    expect(file).toEqual(image().validator.fields)
    expect(textColour.isOptional).toBe("optional")
    expect(icon().default).toBe("")
  })

  test("optional through the descriptor only", () => {
    expect(icon().validator.isOptional).toBe("required")
    expect(icon().optional().validator.isOptional).toBe("optional")
  })

  test.each([undefined, null, "", "   "])("%j is empty", (value) => {
    expect(isPrimitiveValueEmpty(icon(), value)).toBe(true)
  })

  test("a name is not empty, and a text field keeps its own rule", () => {
    expect(isPrimitiveValueEmpty(icon(), "Mail")).toBe(false)
    expect(isPrimitiveValueEmpty(text(), "")).toBe(true)
  })

  test("2026-12-06: storage-optional icons and lists also require editorial content", () => {
    const gaps = blockFieldGaps(ICON_CARD_DEF, iconCardBlock({ title: "T", badge: "", decoration: "" }), { optional: true })
    expect(gaps.map((g) => [g.code, g.path, g.kind])).toEqual([
      ["required_empty", "items", "list"],
      ["required_empty", "primary.badge", "icon"],
      ["required_empty", "primary.decoration", "icon"],
    ])
    expect(
      blockFieldGaps(ICON_CARD_DEF, iconCardBlock({ title: "T", badge: "Mail", decoration: "Mail" }, "card-1", [{ label: "Row", glyph: "Mail" }]))
    ).toEqual([])
  })
})

describe("write check (decided list 6; cases 1, 2, 5)", () => {
  test("case 1: a system name passes, for a Lucide icon and a brand logo", async () => {
    await expect(write({ badge: "Mail", decoration: "BrandGithub" })).resolves.toBeNull()
  })

  test("case 2: No icon (undefined, empty or missing) passes on an optional field", async () => {
    await expect(write({ badge: "Mail", decoration: "" })).resolves.toBeNull()
    await expect(write({ badge: "Mail", decoration: undefined })).resolves.toBeNull()
    await expect(write({ badge: "Mail" })).resolves.toBeNull()
  })

  test("case 5: an unknown name is refused with the specific code", async () => {
    for (const bad of ["NotAnIcon", "cloud-upload", "mail", "HelpCircle", "Mail ", "constructor"])
      expect(await refusal(() => write({ badge: "Mail", decoration: bad })), bad).toBe(ICON_NAME_UNKNOWN)
  })

  test("case 5: a non-string value is refused too", async () => {
    await expect(write({ badge: "Mail", decoration: 7 })).rejects.toThrow(ConvexError)
    await expect(write({ badge: "Mail", decoration: { name: "Mail" } })).rejects.toThrow(ConvexError)
  })

  test("case 5: the same unknown value, unchanged from the stored page, passes; any change is refused", async () => {
    const stored = iconCardBlock({ title: "T", badge: "Mail", decoration: "OldName" })
    const preservation = storedContentPreservation("en", { blocks: [stored] }, "draft-1", 4)
    const incoming = (decoration: string, id = "card-1") =>
      asBlocks(iconCardBlock({ title: "T", badge: "Mail", decoration }, id))
    await expect(checkIcons(incoming("OldName"), preservation)).resolves.toBeNull()
    // changed to another unknown name
    await expect(checkIcons(incoming("OtherName"), preservation)).rejects.toThrow(ConvexError)
    // the same bytes on a different block do not borrow the exemption
    await expect(checkIcons(incoming("OldName", "card-2"), preservation)).rejects.toThrow(ConvexError)
    // another language's stored value is not a source for this language
    const other = storedContentPreservation("fr", { blocks: [stored] }, "draft-1", 4)
    await expect(checkIcons(incoming("OldName"), { ...other!, locale: "en" })).rejects.toThrow(ConvexError)
    // no stored content means no exemption
    expect(storedContentPreservation("en", undefined, undefined, undefined)).toBeUndefined()
    await expect(checkIcons(incoming("OldName"))).rejects.toThrow(ConvexError)
  })

  test("a stored unknown value is replaced by a system name without trouble", async () => {
    const stored = iconCardBlock({ title: "T", badge: "Mail", decoration: "OldName" })
    const preservation = storedContentPreservation("en", { blocks: [stored] }, "draft-1", 4)
    await expect(checkIcons(asBlocks(iconCardBlock({ title: "T", badge: "Mail", decoration: "Star" })), preservation)).resolves.toBeNull()
  })

  test("case 5: an icon inside a list row is checked, and an unchanged stored row passes", async () => {
    const rows = (glyph: string) => [
      { label: "A", glyph: "Mail" },
      { label: "B", glyph },
    ]
    const incoming = (glyph: string) =>
      asBlocks(iconCardBlock({ title: "T", badge: "Mail" }, "card-1", rows(glyph)))
    expect(await refusal(() => checkIcons(incoming("Gone")))).toBe(ICON_NAME_UNKNOWN)
    await expect(checkIcons(incoming("BrandX"))).resolves.toBeNull()
    const stored = iconCardBlock({ title: "T", badge: "Mail" }, "card-1", rows("Gone"))
    const preservation = storedContentPreservation("en", { blocks: [stored] }, "draft-1", 2)
    await expect(checkIcons(incoming("Gone"), preservation)).resolves.toBeNull()
    await expect(checkIcons(incoming("Gone2"), preservation)).rejects.toThrow(ConvexError)
  })

  test("the rich-text gate ignores icon values: an unknown name passes validateBlocksRichText on both tiers", async () => {
    const blocks = asBlocks(iconCardBlock({ title: "T", badge: "NotAnIcon" }))
    expect(() => validateBlocksRichText(blocks)).not.toThrow()
    expect(() => validateBlocksRichText(blocks, "legacy")).not.toThrow()
  })

  test("a rich-text violation is still refused by validateBlocksRichText, whatever the icons hold", async () => {
    const body = asFixtureProse(createSampleBlock(fixtureProseType))
    const bad = { ...body, primary: { ...body.primary, body: "<p>x</p>" } } as unknown as Block
    expect(() => validateBlocksRichText([bad, ...asBlocks(iconCardBlock({ title: "T", badge: "Mail" }))])).toThrow()
  })

  test("assertIconValueAcceptable is the one decision: empty, system name or unchanged", async () => {
    const def = icon()
    const assert = (value: unknown, unchanged = false) =>
      t.run((ctx) => assertIconValueAcceptable(ctx, def, value, { unchanged }))
    await expect(assert("")).resolves.toBeNull()
    await expect(assert("Mail")).resolves.toBeNull()
    await expect(assert("Nope")).rejects.toThrow(ConvexError)
    await expect(assert("Nope", true)).resolves.toBeNull()
  })
})

describe("uploaded icon values", () => {
  async function upload(kind?: "icon" | "image", deletedAt?: number) {
    return t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["icon"], { type: "image/png" }))
      const value = { storageId, url: (await ctx.storage.getUrl(storageId))!, width: 64, height: 64 }
      const mediaId = await ctx.db.insert("media", {
        ...value, filename: "badge.png", mimeType: "image/png", size: 4,
        uploadedAt: 1, ...(kind ? { kind } : {}), ...(deletedAt ? { deletedAt } : {}),
      })
      return { value, mediaId }
    })
  }

  test("real image-shaped uploaded icons validate, count as filled and save", async () => {
    const { value } = await upload("icon")
    expect(validate(icon().validator, value)).toBe(true)
    expect(validate(icon().validator, { ...value, extra: true })).toBe(false)
    expect(validate(icon().validator, "Mail")).toBe(true)
    expect(validate(icon().validator, "")).toBe(true)
    expect(validate(icon().validator, null)).toBe(false)
    expect(isUploadedIconValue(value)).toBe(true)
    expect(isPrimitiveValueEmpty(icon(), value)).toBe(false)
    expect(blockFieldGaps(ICON_CARD_DEF, // Owner 2026-12-06: fill siblings and one row for a complete publication fixture.
      iconCardBlock({ title: "T", badge: value, decoration: "Mail" }, "card-1", [{ label: "Row", glyph: "Mail" }]))).toEqual([])
    await expect(write({ badge: value })).resolves.toBeNull()
  })

  test.each([["icon", 1], ["image", undefined], [undefined, undefined]] as const)(
    "rejects new icons with Kind %s and trashed timestamp %s", async (kind, deletedAt) => {
      const { value } = await upload(kind, deletedAt)
      await expect(write({ badge: value })).rejects.toThrow(ICON_MEDIA_INVALID)
    }
  )

  test("rejects a storage file with no Media row", async () => {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["orphan"])))
    await expect(write({ badge: { storageId, url: "https://files.test/orphan.png", width: 64, height: 64 } }))
      .rejects.toThrow(ICON_MEDIA_INVALID)
  })

  test("unchanged objects survive Kind changes; changed metadata, field, block or locale cannot borrow preservation", async () => {
    const { value, mediaId } = await upload("icon")
    const stored = // Owner 2026-12-06: fill siblings and one row for a complete publication fixture.
      iconCardBlock({ title: "T", badge: value, decoration: "Mail" }, "card-1", [{ label: "Row", glyph: "Mail" }])
    const preservation = storedContentPreservation("en", { blocks: [stored] }, "draft", 1)!
    await t.run((ctx) => ctx.db.patch("media", mediaId, { kind: "image" }))
    const incoming = (badge: unknown, id = "card-1") => asBlocks(iconCardBlock({ title: "T", badge }, id))
    await expect(checkIcons(incoming(structuredClone(value)), preservation)).resolves.toBeNull()
    await expect(checkIcons(incoming({ height: 64, width: 64, url: value.url, storageId: value.storageId }), preservation)).resolves.toBeNull()
    for (const patch of [{ url: "https://other.test/icon.png" }, { width: 32 }, { alt: "Changed" }, { crop: { x: 0, y: 0, width: 32, height: 32 } }])
      await expect(checkIcons(incoming({ ...value, ...patch }), preservation)).rejects.toThrow(ICON_MEDIA_INVALID)
    await expect(checkIcons(incoming(value, "other"), preservation)).rejects.toThrow(ICON_MEDIA_INVALID)
    await expect(checkIcons(asBlocks(iconCardBlock({ title: "T", badge: "Mail", decoration: value })), preservation)).rejects.toThrow(ICON_MEDIA_INVALID)
    await expect(checkIcons(incoming(value), { ...preservation, locale: "fr" })).rejects.toThrow(ICON_MEDIA_INVALID)
    await expect(checkIcons(incoming(value), storedContentPreservation("en", { blocks: [stored, stored] }, "draft", 1))).rejects.toThrow(ICON_MEDIA_INVALID)
    expect(stored.primary.badge).toEqual(value)
  })

  test("nested list icons use object equality and still enforce new uploads", async () => {
    const { value } = await upload("image")
    const stored = iconCardBlock({ title: "T", badge: "Mail" }, "card-1", [{ label: "A", glyph: value }])
    const blocks = asBlocks(structuredClone(stored))
    await expect(checkIcons(blocks)).rejects.toThrow(ICON_MEDIA_INVALID)
    await expect(checkIcons(blocks, storedContentPreservation("en", { blocks: [stored] }, "draft", 1))).resolves.toBeNull()
  })
})

describe("save mutations keep main's rich-text call and add the icon check (guard for the repair rule)", () => {
  const source = readFileSync(
    path.resolve(__dirname, "../../cms/publication.ts"),
    "utf8"
  )
  // From the declaration to the next top-level one, exported or not.
  const declaration = (opening: string) => {
    const start = source.indexOf(opening)
    expect(start, opening).toBeGreaterThanOrEqual(0)
    const rest = source.slice(start)
    const next = rest.search(/\n(?:export |async |function |const |let |class |type |interface )/)
    return next < 0 ? rest : rest.slice(0, next)
  }
  const handler = (name: string) => {
    const body = declaration(`export const ${name} = mutation(`)
    if (name !== "saveEditorDraft") return body
    // Its body is the function it shares with the save of an accepted AI job.
    expect(body).toContain("handler: (ctx, args) => writeEditorDraft(ctx, args),")
    return declaration("async function writeEditorDraft(")
  }

  test.each(["saveLocaleDraft", "saveEditorDraft"])(
    "%s calls validateBlocksRichText with the fields of today only, and checks icons against the stored content",
    (name) => {
      const body = handler(name)
      expect(body).toMatch(/validateBlocksRichText\(currentBlocks\(incomingBlocks, (?:args\.)?locale\)\)/)
      expect(body.match(/validateBlocksRichText\(/g)).toHaveLength(1)
      const richText = body.indexOf("validateBlocksRichText(")
      const icons = body.indexOf("validateBlocksIcons(")
      expect(icons).toBeGreaterThan(body.indexOf("presentationWorkingContent("))
      expect(icons).toBeGreaterThan(richText)
      expect(body).toMatch(/await validateBlocksIcons\(\s*ctx,\s*currentBlocks\(incomingBlocks, (?:args\.)?locale\),\s*storedContentPreservation\(/)
    }
  )
})
