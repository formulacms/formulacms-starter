/// <reference types="vite/client" />
import { expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import { namedFields } from "./lib/namedFields"
import type { TableNames } from "./_generated/dataModel"
import schema, { pageDocValidator } from "./schema"

/**
 * A site owner goes back to an older version. A later version may have added a
 * field to a stored row: the older code must still open the admin.
 */
const modules = import.meta.glob("./**/*.ts")
const owner = { subject: "older-code-owner", tokenIdentifier: "older-code-owner" }
const paginationOpts = { numItems: 10, cursor: null }

// The older code reads rows that its own schema does not describe.
const lenient: typeof schema = Object.assign(Object.create(schema), { schemaValidation: false })

async function site() {
  const t = convexTest({ schema: lenient, modules, ownerIdentity: owner, publicationAuthority: "missing" })
  const as = t.withIdentity(owner)
  await as.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Older code", timezone: "UTC", defaultLocale: "en" })
  /** Leaves every row of a table as a later version would: with one more field. */
  const widen = (table: TableNames) => t.run(async (ctx) => {
    const rows = await ctx.db.query(table).collect()
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) await ctx.db.patch(table, row._id, { laterField: "later" } as object)
  })
  const stored = (table: TableNames) => t.run((ctx) => ctx.db.query(table).collect())
  return { t, as, widen, stored }
}

test("Settings opens and saves, and the later field stays in the row", async () => {
  const { as, widen, stored } = await site()
  await widen("siteSettings")
  const settings = await as.query(api.cms.settings.getSettings, {})
  expect(settings).toMatchObject({ siteName: "Older code" })
  expect(settings).not.toHaveProperty("laterField")
  await as.mutation(api.cms.settings.updateSettings, { siteName: "Saved by older code" })
  expect(await stored("siteSettings")).toMatchObject([{ siteName: "Saved by older code", laterField: "later" }])
})

test("Media opens: the lists and one file", async () => {
  const { t, as, widen } = await site()
  const id = await t.run(async (ctx) => ctx.db.insert("media", {
    storageId: await ctx.storage.store(new Blob(["x"])), filename: "photo.png", mimeType: "image/png",
    size: 1, url: "https://files.example.test/photo.png", uploadedAt: 1,
  }))
  await widen("media")
  const rows = [
    await as.query(api.cms.media.getById, { id }),
    await as.query(api.cms.media.getByName, { name: "photo.png" }),
    ...(await as.query(api.cms.media.list, {})),
    ...(await as.query(api.cms.media.listPaginated, { paginationOpts })).page,
  ]
  expect(rows).toHaveLength(4)
  for (const row of rows) {
    expect(row).toMatchObject({ _id: id, filename: "photo.png" })
    expect(row).not.toHaveProperty("laterField")
  }
})

test("Inbox opens: the lists and one message", async () => {
  const { t, as, widen } = await site()
  const id = await t.run(async (ctx) => {
    const state = await ctx.db.query("cmsModuleState").first()
    const enabledModules = ["email", "inbox"].map((moduleId) => ({ moduleId, configVersion: 1 }))
    if (state) await ctx.db.patch("cmsModuleState", state._id, { enabledModules })
    else await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules })
    return ctx.db.insert("formSubmissions", {
      form: "contact", payload: { name: "Ada", email: "ada@example.test", message: "Hello" },
      notifyStatus: "failed", notifyAttempts: 1, schemaVersion: 1, createdAt: 1,
    })
  })
  await widen("formSubmissions")
  const rows: unknown[] = [await as.query(api.cms.formSubmissions.getForAdmin, { id })]
  for (const status of ["all", "unread", "failed"] as const) {
    rows.push(...(await as.query(api.cms.formSubmissions.listForAdmin, { status })))
    rows.push(...(await as.query(api.cms.formSubmissions.listForAdminPaginated, { status, paginationOpts })).page)
  }
  expect(rows).toHaveLength(7)
  expect(rows[0]).toMatchObject({ lines: [{ name: "name", value: "Ada" }, { name: "email" }, { name: "message" }] })
  for (const row of rows) {
    expect(row).toMatchObject({ _id: id, form: "contact" })
    expect(row).not.toHaveProperty("laterField")
  }
})

test("the page editor opens: presence, the editor lock and the preview", async () => {
  const { as, widen } = await site()
  const pageId = await as.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "about", title: "About", content: { en: { title: "About", blocks: [] } },
  })
  await as.mutation(api.cms.pages.heartbeatPageEditor, { pageId })
  for (const table of ["pages", "pagePresence", "pageEditorLocks"] as const) await widen(table)
  expect(await as.query(api.cms.pages.getForEdit, { id: pageId })).toMatchObject({ page: { _id: pageId } })
  expect(await as.query(api.cms.pages.listActiveEditors, { pageId })).toMatchObject([{ pageId }])
  expect(await as.query(api.cms.pages.getPageEditorLock, { pageId })).toMatchObject({ status: "locked", isMine: true })
  expect(await as.mutation(api.cms.pages.acquirePageEditorLock, { pageId })).toMatchObject({ status: "acquired" })
  expect(await as.mutation(api.cms.pages.heartbeatPageEditor, { pageId })).toMatchObject({ status: "acquired" })
  const { sessionToken } = await as.mutation(api.cms.preview.createPreviewSession, { pageId, locale: "en" })
  expect(await as.mutation(api.cms.preview.getPreviewPage, { sessionToken })).toMatchObject({ page: { _id: pageId } })
})

test("a page keeps only the fields of its own content type", async () => {
  const { t, as, widen } = await site()
  const pageId = await as.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "about", title: "About", content: { en: { title: "About", blocks: [] } },
  })
  await widen("pages")
  const page = await t.run(async (ctx) => {
    await ctx.db.patch("pages", pageId, { website: "https://example.test" } as object)
    return (await ctx.db.get("pages", pageId))!
  })
  const named = namedFields(pageDocValidator, page)
  expect(named).toMatchObject({ _id: pageId, pageType: "page", slug: page.slug })
  expect(named).not.toHaveProperty("website")
  expect(named).not.toHaveProperty("laterField")
})
