/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { ConvexError } from "convex/values"
import type { PaginationResult } from "convex/server"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api, internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

const OWNER = { subject: "media-kind-owner", tokenIdentifier: "media-kind-owner" }
const SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="96" height="96" viewBox="0 0 96 96" onload="alert('owner file')">
  <!-- Preserve metadata, whitespace and active content verbatim. -->
  <metadata>Owner's illustration — café</metadata>
  <script>console.log('original')</script>
  <defs><path id="mark" d="M12 48h72"/></defs>
  <use xlink:href="#mark"/>
  <foreignObject x="0" y="0" width="24" height="24"><div xmlns="http://www.w3.org/1999/xhtml">Hi</div></foreignObject>
  <a href="javascript:alert('hello')"><path d="M0 0h24v24z"/></a>
</svg>`

function mediaTest() {
  return convexTest({ schema, modules, ownerIdentity: OWNER })
}

async function storedSvg(t: ReturnType<typeof mediaTest>, contentType = "image/svg+xml") {
  return t.run((ctx) => ctx.storage.store(new Blob([SVG], { type: contentType })))
}

async function listAllPages(
  t: ReturnType<typeof mediaTest>,
  kind?: Doc<"media">["kind"],
  folder?: string
) {
  const rows: Doc<"media">[] = []
  let cursor: string | null = null
  let emptyPages = 0
  // A cap makes a broken cursor fail this test instead of looping forever.
  for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
    const result: PaginationResult<Doc<"media">> = await t.withIdentity(OWNER).query(api.cms.media.listPaginated, {
      kind, folder, paginationOpts: { numItems: 2, cursor },
    })
    rows.push(...result.page)
    if (result.page.length === 0) emptyPages++
    if (result.isDone) return { rows, emptyPages }
    expect(result.continueCursor).not.toBe(cursor)
    cursor = result.continueCursor
  }
  throw new Error("Pagination did not finish")
}

describe("picked icon file lookup", () => {
  test("returns only the picked file metadata, including after changing it back to Image", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const owner = t.withIdentity(OWNER)
    const id = await owner.mutation(api.cms.media.create, {
      filename: "picked.svg", storageId, mimeType: "image/svg+xml", size: 1, kind: "icon",
      width: 96, height: 96,
    })
    const expected = {
      _id: id, filename: "picked.svg", mimeType: "image/svg+xml", kind: "icon", width: 96, height: 96,
    }
    await expect(owner.query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toEqual(expected)

    await owner.mutation(api.cms.media.update, { id, kind: "image" })
    await expect(owner.query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toEqual({
      ...expected, kind: "image",
    })
  })

  test("returns legacy Image rows without Kind or dimensions", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const id = await t.run((ctx) => ctx.db.insert("media", {
      filename: "legacy.svg", storageId, url: "https://example.com/legacy.svg",
      mimeType: "image/svg+xml", size: 1, uploadedAt: 1,
    }))
    await expect(t.withIdentity(OWNER).query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toEqual({
      _id: id, filename: "legacy.svg", mimeType: "image/svg+xml",
    })
  })

  test("returns null when the stored file has no Media row", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    await expect(t.withIdentity(OWNER).query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toBeNull()
  })

  test("returns null when the only Media row is trashed", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    await t.run((ctx) => ctx.db.insert("media", {
      filename: "trashed.svg", storageId, url: "https://example.com/trashed.svg",
      mimeType: "image/svg+xml", size: 1, kind: "icon", uploadedAt: 1, deletedAt: 2,
    }))
    await expect(t.withIdentity(OWNER).query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toBeNull()
  })

  test("finds a live alias after a trashed alias for the same storageId", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const id = await t.run(async (ctx) => {
      const fields = {
        storageId, url: "https://example.com/alias.svg", mimeType: "image/svg+xml", size: 1, uploadedAt: 1,
      }
      await ctx.db.insert("media", { ...fields, filename: "trashed.svg", deletedAt: 2 })
      return ctx.db.insert("media", { ...fields, filename: "live.svg", kind: "icon" })
    })
    await expect(t.withIdentity(OWNER).query(api.cms.media.iconFileByStorageId, { storageId })).resolves.toEqual({
      _id: id, filename: "live.svg", mimeType: "image/svg+xml", kind: "icon",
    })
  })

  test.each([
    ["unauthenticated", "UNAUTHENTICATED"],
    ["non-owner", "CMS_OWNER_REQUIRED"],
  ])("refuses %s callers just like getById", async (actor, error) => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const id = await t.withIdentity(OWNER).mutation(api.cms.media.create, {
      filename: "private.svg", storageId, mimeType: "image/svg+xml", size: 1, kind: "icon",
    })
    const caller = actor === "unauthenticated" ? t : t.withIdentity({ subject: "outsider" })
    await expect(caller.query(api.cms.media.getById, { id })).rejects.toThrow(error)
    await expect(caller.query(api.cms.media.iconFileByStorageId, { storageId })).rejects.toThrow(error)
  })
})

describe("media Kind and truthful storage metadata", () => {
  test("create records stored SVG metadata despite hostile claims, preserving SHA256 and every byte", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const before = await t.run((ctx) => ctx.db.system.get("_storage", storageId))
    expect(before).toMatchObject({ contentType: "image/svg+xml", size: new TextEncoder().encode(SVG).byteLength })
    expect(before?.sha256).toBeTruthy()

    const id = await t.withIdentity(OWNER).mutation(api.cms.media.create, {
      filename: "original.svg", storageId, mimeType: "image/png", size: 1,
      width: 96, height: 96, folder: "Artwork", tags: ["Original"],
    })
    const row = await t.withIdentity(OWNER).query(api.cms.media.getById, { id })
    expect(row).toMatchObject({
      filename: "original.svg", storageId, mimeType: "image/svg+xml", size: before?.size,
      width: 96, height: 96, folder: "Artwork", tags: ["original"], uploadedBy: OWNER.subject,
    })
    expect(row?.kind).toBeUndefined()
    const after = await t.run((ctx) => ctx.db.system.get("_storage", storageId))
    expect(after).toEqual(before)
    const storedBytes = await t.run(async (ctx) => {
      const blob = await ctx.storage.get(storageId)
      return blob!.arrayBuffer()
    })
    expect(new Uint8Array(storedBytes)).toEqual(new TextEncoder().encode(SVG))
  })

  test("create accepts optional Icon Kind and keeps client-read dimensions", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const id = await t.withIdentity(OWNER).mutation(api.cms.media.create, {
      filename: "icon.svg", storageId, mimeType: "image/svg+xml", size: 0,
      kind: "icon", width: 48, height: 64,
    })
    expect(await t.run((ctx) => ctx.db.get("media", id)))
      .toMatchObject({ kind: "icon", width: 48, height: 64 })
    expect((await listAllPages(t, "icon")).rows.map((m) => m._id)).toEqual([id])
  })

  test("missing stored content type falls back to the caller while size stays truthful", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t, "")
    const metadata = await t.run((ctx) => ctx.db.system.get("_storage", storageId))
    expect(metadata?.contentType).toBeUndefined()
    const id = await t.withIdentity(OWNER).mutation(api.cms.media.create, {
      filename: "no-type.svg", storageId, mimeType: "image/svg+xml", size: 999,
    })
    expect(await t.run((ctx) => ctx.db.get("media", id)))
      .toMatchObject({ mimeType: "image/svg+xml", size: metadata?.size })
  })

  test("missing storage rejects with ConvexError before creating a media row or tags", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    await t.run((ctx) => ctx.storage.delete(storageId))
    const result = t.withIdentity(OWNER).mutation(api.cms.media.create, {
      filename: "missing.svg", storageId, mimeType: "image/svg+xml", size: 1, tags: ["Never written"],
    })
    await expect(result).rejects.toBeInstanceOf(ConvexError)
    await expect(result).rejects.toThrow("Stored file not found")
    expect(await t.run((ctx) => ctx.db.query("media").take(1))).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("tags").take(1))).toEqual([])
  })

  test("owner changes a legacy Image to Icon and back, and omitted Kind preserves the whole row", async () => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const owner = t.withIdentity(OWNER)
    const id = await owner.mutation(api.cms.media.create, {
      filename: "roundtrip.svg", storageId, mimeType: "image/svg+xml", size: 0, folder: "Artwork",
    })
    const original = await t.run((ctx) => ctx.db.get("media", id))
    expect((await listAllPages(t, "image")).rows.map((m) => m._id)).toEqual([id])
    expect((await listAllPages(t, "icon")).rows).toEqual([])
    await owner.mutation(api.cms.media.update, { id, kind: "icon" })
    const icon = await t.run((ctx) => ctx.db.get("media", id))
    expect(icon).toEqual({ ...original, kind: "icon" })
    expect((await listAllPages(t, "icon")).rows.map((m) => m._id)).toEqual([id])
    expect((await listAllPages(t, "image")).rows).toEqual([])
    await owner.mutation(api.cms.media.update, { id })
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual(icon)
    await owner.mutation(api.cms.media.update, { id, folder: "Moved" })
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual({ ...icon, folder: "Moved" })
    await owner.mutation(api.cms.media.update, { id, kind: "image", folder: "Artwork" })
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual({ ...original, kind: "image" })
    expect((await listAllPages(t, "image")).rows.map((m) => m._id)).toEqual([id])
    expect((await listAllPages(t, "icon")).rows).toEqual([])
  })

  test.each([undefined, "Artwork"])("Kind pagination preserves native order/deleted rule and all legacy rows, folder=%s", async (folder) => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const entries = [
      { kind: undefined, folder: "Artwork", uploadedAt: 6 },
      { kind: "image", folder: "Artwork", uploadedAt: 5 },
      { kind: "icon", folder: "Artwork", uploadedAt: 4 },
      { kind: undefined, folder: "Other", uploadedAt: 3 },
      { kind: "icon", folder: "Artwork", uploadedAt: 2, deletedAt: 123 },
      { kind: undefined, folder: "Artwork", uploadedAt: 1 },
    ] as const
    const seeded = await t.run(async (ctx) => {
      const rows: Doc<"media">[] = []
      for (const [index, entry] of entries.entries()) {
        const id = await ctx.db.insert("media", {
          filename: `asset-${index}.svg`, storageId, url: "https://example.com/asset.svg",
          mimeType: "image/svg+xml", size: 1, ...entry,
        })
        rows.push((await ctx.db.get("media", id))!)
      }
      return rows
    })
    const visible = seeded.filter((m) => m.deletedAt === undefined && (!folder || m.folder === folder))
    visible.sort((a, b) => folder ? b.uploadedAt - a.uploadedAt : b._creationTime - a._creationTime)
    for (const kind of [undefined, "image", "icon"] as const) {
      const actual = await listAllPages(t, kind, folder)
      expect(actual.rows.map((m) => m._id)).toEqual(visible
        .filter((m) => kind === undefined || (m.kind ?? "image") === kind)
        .map((m) => m._id))
      if (kind === "icon") expect(actual.emptyPages).toBeGreaterThan(0)
    }
  })

  test.each([null, "other"])("invalid Kind %s is rejected at every write/filter boundary without changing the row", async (kind) => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const owner = t.withIdentity(OWNER)
    const args = { filename: "original.svg", storageId, mimeType: "image/svg+xml", size: 1 }
    const id = await owner.mutation(api.cms.media.create, args)
    const before = await t.run((ctx) => ctx.db.get("media", id))
    await expect(owner.mutation(api.cms.media.update, { id, kind: kind as never })).rejects.toThrow()
    await expect(owner.mutation(api.cms.media.create, { ...args, kind: kind as never })).rejects.toThrow()
    await expect(owner.query(api.cms.media.listPaginated, {
      kind: kind as never, paginationOpts: { numItems: 2, cursor: null },
    })).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual(before)
    expect(await t.run((ctx) => ctx.db.query("media").take(2))).toHaveLength(1)
  })

  test.each(["unauthenticated", "non-owner"])("%s cannot update Kind, create, or list icons", async (actor) => {
    const t = mediaTest()
    const storageId = await storedSvg(t)
    const args = { filename: "owner.svg", storageId, mimeType: "image/svg+xml", size: 1 }
    const id = await t.withIdentity(OWNER).mutation(api.cms.media.create, args)
    const before = await t.run((ctx) => ctx.db.get("media", id))
    const caller = actor === "unauthenticated" ? t : t.withIdentity({ subject: "outsider" })
    await expect(caller.mutation(api.cms.media.update, { id, kind: "icon" })).rejects.toThrow()
    await expect(caller.mutation(api.cms.media.create, { ...args, kind: "icon" })).rejects.toThrow()
    await expect(caller.query(api.cms.media.listPaginated, {
      kind: "icon", paginationOpts: { numItems: 2, cursor: null },
    })).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual(before)
    expect(await t.run((ctx) => ctx.db.query("media").take(2))).toHaveLength(1)
  })

  test("URL import accepts an SVG with code and stores it unchanged through create", async () => {
    const t = mediaTest()
    rateLimiterTest.register(t)
    vi.stubGlobal("fetch", vi.fn(async () => new Response(SVG, {
      headers: { "content-type": "image/svg+xml; charset=utf-8" },
    })))
    try {
      const id = await t.withIdentity(OWNER).action(api.cms.media.importFromUrl, {
        url: "https://example.com/original.svg",
      })
      const row = await t.run((ctx) => ctx.db.get("media", id))
      expect(row).toMatchObject({ mimeType: "image/svg+xml", width: 96, height: 96 })
      expect(row?.kind).toBeUndefined()
      await t.withIdentity(OWNER).mutation(api.cms.media.update, { id, kind: "icon" })
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour).toEqual({ one: false })
      expect(await t.run(async (ctx) => (await ctx.storage.get(row!.storageId))!.text())).toBe(SVG)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})


describe("C2 server-proven Icon colour persistence", () => {
  const safe = '<svg xmlns="http://www.w3.org/2000/svg"><g fill="#123"><path d="M0 0h24v24z"/></g></svg>'
  async function fixture(xml = safe, type = "image/svg+xml", kind?: "image" | "icon") {
    const t = mediaTest()
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([xml], { type })))
    const owner = t.withIdentity(OWNER)
    const id = await owner.mutation(api.cms.media.create, {
      filename: "stored.svg", storageId, mimeType: "image/svg+xml", size: 0, kind,
      tags: ["Owner"], folder: "Icons", width: 24, height: 24,
    })
    return { t, owner, id, storageId }
  }
  const drain = (t: ReturnType<typeof mediaTest>) => t.finishAllScheduledFunctions(vi.runAllTimers)
  test.each(["create", "save"])("%s classifies stored bytes, preserves metadata and APIs", async (mode) => {
    const { t, owner, id, storageId } = await fixture(safe, "image/svg+xml", mode === "create" ? "icon" : undefined)
    const before = await t.run((ctx) => ctx.db.system.get("_storage", storageId))
    const original = await t.run((ctx) => ctx.db.get("media", id))
    expect(original?.iconColour).toBeUndefined()
    if (mode === "save") await owner.mutation(api.cms.media.update, { id, kind: "icon" })
    await drain(t)
    const row = await owner.query(api.cms.media.getById, { id })
    expect(row).toEqual({ ...original, kind: "icon", iconColour: { one: true, light: expect.stringMatching(/^#[0-9a-f]{6}$/) } })
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).toEqual(before)
    const bytes = await t.run(async (ctx) => (await ctx.storage.get(storageId))!.arrayBuffer())
    expect(new Uint8Array(bytes)).toEqual(new TextEncoder().encode(safe))
    // Classified unchanged rows need no repeat action, including a negative result.
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
    await owner.mutation(api.cms.media.update, { id, kind: "icon" })
    await owner.mutation(api.cms.media.update, { id, folder: "Moved" })
    expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toEqual(jobs)
    expect((await owner.query(api.cms.media.getById, { id }))?.iconColour).toEqual(row?.iconColour)
    await owner.mutation(api.cms.media.update, { id, kind: "image" })
    expect((await owner.query(api.cms.media.getById, { id }))?.iconColour).toBeUndefined()
  })

  test.each(["create", "save"])("%s persists no for unsafe/mixed/oversized content without changing bytes", async (mode) => {
    const inputs = [SVG, safe.replace('fill="#123"', 'stroke="#123"'),
      safe.replace('<g ', '<script/> <g '), safe.replace('<g ', '<linearGradient/> <g '),
      safe.replace('<g ', '<unknown/> <g '), safe.slice(0, -3), safe.replace('<g ', '&amp;<g '),
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+safe,
      safe+' '.repeat(65_537), safe.replace('<g ', '<use href="https://evil.test/a"/> <g ')]
    for (const xml of inputs) {
      const { t, owner, id, storageId } = await fixture(xml, "image/svg+xml", mode === "create" ? "icon" : undefined)
      const before = await t.run((ctx) => ctx.db.system.get("_storage", storageId))
      if (mode === "save") await owner.mutation(api.cms.media.update, { id, kind: "icon" })
      await drain(t)
      expect((await owner.query(api.cms.media.getById, { id }))?.iconColour).toEqual({ one: false })
      expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).toEqual(before)
      const bytes = await t.run(async (ctx) => (await ctx.storage.get(storageId))!.arrayBuffer())
      expect(new Uint8Array(bytes)).toEqual(new TextEncoder().encode(xml))
      const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
      await owner.mutation(api.cms.media.update, { id, kind: "icon" })
      expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toEqual(jobs)
    }
  })

  test.each(["", "image/png", "text/xml", "image/svg+xml; charset=utf-8"])("authoritative MIME %j denies classification before blob read", async (type) => {
    const { t, id } = await fixture(safe, type, "icon")
    const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(new Error("must not read"))
    await drain(t)
    expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour).toEqual({ one: false })
    expect(read).not.toHaveBeenCalled()
  })

  test("oversized authoritative metadata skips byte access", async () => {
    const { t, id } = await fixture(safe+' '.repeat(65_537), "image/svg+xml", "icon")
    const read = vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(new Error("must not read"))
    await drain(t)
    expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour).toEqual({ one: false })
    expect(read).not.toHaveBeenCalled()
  })

  test.each(["size", "type", "read failure"])("blob %s fails closed after trusted metadata", async (failure) => {
    const { t, id } = await fixture(safe, "image/svg+xml", "icon")
    if (failure === "size") vi.spyOn(Blob.prototype, "size", "get").mockReturnValue(65_537)
    if (failure === "type") vi.spyOn(Blob.prototype, "type", "get").mockReturnValue("image/png")
    if (failure === "read failure") vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(new Error("read failure"))
    await drain(t)
    expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour).toEqual({ one: false })
  })

  test.each(["create", "save"])("%s persists neutral, explicit, inherited and gamut-clipped yes at the size boundary", async (mode) => {
    for (const fill of ["#000", "currentColor", "#1f2937", "#ff0000", "#0000ff"]) {
      const xml = safe.replace("#123", fill)
      const exact = xml+' '.repeat(65_536-new TextEncoder().encode(xml).length)
      const { t, owner, id } = await fixture(exact, "image/svg+xml", mode === "create" ? "icon" : undefined)
      if (mode === "save") await owner.mutation(api.cms.media.update, { id, kind: "icon" })
      await drain(t)
      const colour = (await t.run((ctx) => ctx.db.get("media", id)))?.iconColour
      expect(colour).toMatchObject({ one: true, light: expect.stringMatching(/^#[0-9a-f]{6}$/) })
      if (["#000", "currentColor"].includes(fill)) expect(colour).toEqual({ one: true, light: "#ffffff" })
      else if (colour?.one) expect(colour.light).not.toBe("#ffffff")
    }
  })

  test("real URL import stores raw SVG as Image, then owner retag persists yes without fetching its URL again", async () => {
    const t = mediaTest()
    rateLimiterTest.register(t)
    const xml = safe.replace('<svg ', '<svg width="24" height="24" ')
    const fetch = vi.fn(async () => new Response(xml, { headers: { "content-type": "image/svg+xml" } }))
    vi.stubGlobal("fetch", fetch)
    try {
      const owner = t.withIdentity(OWNER)
      const id = await owner.action(api.cms.media.importFromUrl, { url: "https://example.com/icon.svg" })
      const before = await owner.query(api.cms.media.getById, { id })
      expect(before?.kind).toBeUndefined()
      expect(before?.iconColour).toBeUndefined()
      const calls = fetch.mock.calls.length
      await owner.mutation(api.cms.media.update, { id, kind: "icon" })
      await drain(t)
      expect((await owner.query(api.cms.media.getById, { id }))?.iconColour?.one).toBe(true)
      expect(fetch).toHaveBeenCalledTimes(calls)
      expect(await t.run(async (ctx) => (await ctx.storage.get(before!.storageId))!.text())).toBe(xml)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test("legacy rows load absent; URL-import style Image can be retagged; omitted Kind preserves absence", async () => {
    const { t, owner, id } = await fixture()
    expect((await owner.query(api.cms.media.getById, { id }))?.iconColour).toBeUndefined()
    await owner.mutation(api.cms.media.update, { id, tags: ["Changed"] })
    expect((await owner.query(api.cms.media.getById, { id }))?.iconColour).toBeUndefined()
    await owner.mutation(api.cms.media.update, { id, kind: "icon" })
    await drain(t)
    expect((await owner.query(api.cms.media.getById, { id }))?.iconColour?.one).toBe(true)
  })

  test.each(["retag", "soft delete", "hard delete", "storage changed"])("stale %s jobs and commits never patch the row or its alias", async (race) => {
    const { t, owner, id, storageId } = await fixture(safe, "image/svg+xml", "icon")
    const original = await t.run((ctx) => ctx.db.get("media", id))
    const alias = await t.run((ctx) => {
      const { _id, _creationTime, ...fields } = original!
      void _id; void _creationTime
      return ctx.db.insert("media", { ...fields, filename: "alias.svg" })
    })
    expect(await t.query(internal.cms.media.iconColourSource, { mediaId: id, storageId })).not.toBeNull()
    if (race === "retag") await owner.mutation(api.cms.media.update, { id, kind: "image" })
    if (race === "soft delete") await owner.mutation(api.cms.media.softDelete, { id })
    if (race === "hard delete") await t.run((ctx) => ctx.db.delete("media", id))
    if (race === "storage changed") await t.run(async (ctx) => {
      const other = await ctx.storage.store(new Blob([safe], { type: "image/svg+xml" }))
      await ctx.db.patch("media", id, { storageId: other })
    })
    const before = await t.run((ctx) => ctx.db.get("media", id))
    await t.mutation(internal.cms.media.applyIconColour, { mediaId: id, storageId, iconColour: { one: true, light: "#ffffff" } })
    await drain(t)
    expect(await t.run((ctx) => ctx.db.get("media", id))).toEqual(before)
    expect((await t.run((ctx) => ctx.db.get("media", alias)))?.iconColour).toBeUndefined()
  })

  test("classifies only its exact alias, and missing blob stays no", async () => {
    const { t, id, storageId } = await fixture(safe, "image/svg+xml", "icon")
    const alias = await t.run((ctx) => ctx.db.insert("media", {
      filename: "alias", storageId, mimeType: "image/svg+xml", size: 1, uploadedAt: 1,
      kind: "icon", url: "https://example.test/not-fetched",
    }))
    await drain(t)
    expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour?.one).toBe(true)
    expect((await t.run((ctx) => ctx.db.get("media", alias)))?.iconColour).toBeUndefined()
    const missing = await fixture(safe, "image/svg+xml", "icon")
    await missing.t.run((ctx) => ctx.storage.delete(missing.storageId))
    await drain(missing.t)
    expect((await missing.t.run((ctx) => ctx.db.get("media", missing.id)))?.iconColour).toBeUndefined()
  })

  test("clients cannot forge derived verdicts; authorization remains owner-only", async () => {
    const { t, owner, id, storageId } = await fixture()
    await expect(owner.mutation(api.cms.media.create, {
      filename: "forged", storageId, size: 1, mimeType: "image/svg+xml", kind: "icon",
      iconColour: { one: true, light: "#ffffff" },
    } as never)).rejects.toThrow()
    await expect(owner.mutation(api.cms.media.update, { id, iconColour: { one: true, light: "#ffffff" } } as never)).rejects.toThrow()
    for (const caller of [t, t.withIdentity({ subject: "outsider" })]) {
      await expect(caller.mutation(api.cms.media.update, { id, kind: "icon" })).rejects.toThrow()
      await expect(caller.mutation(api.cms.media.create, { filename: "x", storageId, size: 1, mimeType: "image/svg+xml", kind: "icon" })).rejects.toThrow()
    }
    expect((await t.run((ctx) => ctx.db.get("media", id)))?.iconColour).toBeUndefined()
  })
})
