/// <reference types="vite/client" />
import { describe, expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "time-owner", tokenIdentifier: "time-owner" }
function app() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  return { t, owner: t.withIdentity(OWNER) }
}

describe("owner admin preferences", () => {
  test("unset, write, reset and invalid writes preserve language and site zone", async () => {
    const { t, owner } = app()
    await owner.mutation(api.cms.userPreferences.setAdminLocale, { locale: "fr" })
    await t.run(async (ctx) => {
      await ctx.db.insert("siteSettings", { siteName: "Time", siteUrl: "https://example.test", defaultLocale: "en", enabledLocales: ["en"], timezone: "America/Toronto", updatedAt: 1 })
    })
    expect(await owner.query(api.cms.userPreferences.getAdminPreferences, {})).toMatchObject({ adminLocale: "fr", timeZone: null, clock: null, dateStyle: null, siteTimeZone: "America/Toronto" })
    const chosen = { timeZone: "Asia/Tokyo", clock: "h12", dateStyle: "long" } as const
    await owner.mutation(api.cms.userPreferences.setAdminPreferences, chosen)
    await expect(owner.mutation(api.cms.userPreferences.setAdminPreferences, { ...chosen, timeZone: "not/a-zone" })).rejects.toThrow("TIME_ZONE_INVALID")
    expect(await owner.query(api.cms.userPreferences.getAdminPreferences, {})).toMatchObject({ ...chosen, adminLocale: "fr", siteTimeZone: "America/Toronto" })
    await owner.mutation(api.cms.userPreferences.setAdminPreferences, { timeZone: null, clock: "h23", dateStyle: "medium" })
    expect(await owner.query(api.cms.userPreferences.getAdminPreferences, {})).toMatchObject({ timeZone: null, clock: "h23", dateStyle: "medium", adminLocale: "fr" })
    const before = await t.run((ctx) => ctx.db.query("userPreferences").collect())
    const stranger = t.withIdentity({ subject: "stranger" })
    expect(await stranger.query(api.cms.userPreferences.getAdminPreferences, {})).toBeNull()
    expect(await t.query(api.cms.userPreferences.getAdminPreferences, {})).toBeNull()
    await expect(stranger.mutation(api.cms.userPreferences.setAdminPreferences, chosen)).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("userPreferences").collect())).toEqual(before)
  })
  test.each(["en", "fr"] as const)("one mutation writes %s and display values, with atomic refusal", async (adminLocale) => {
    const { t, owner } = app()
    const chosen = { adminLocale, timeZone: "Europe/Paris", clock: "h12", dateStyle: "long" } as const
    await owner.mutation(api.cms.userPreferences.setAdminPreferences, chosen)
    expect(await owner.query(api.cms.userPreferences.getAdminPreferences, {})).toMatchObject(chosen)
    const before = await t.run((ctx) => ctx.db.query("userPreferences").collect())
    for (const args of [{ ...chosen, adminLocale: "de" }, { ...chosen, adminLocale: adminLocale === "en" ? "fr" : "en", timeZone: "not/a-zone" }]) {
      await expect(owner.mutation(api.cms.userPreferences.setAdminPreferences, args)).rejects.toThrow()
      expect(await t.run((ctx) => ctx.db.query("userPreferences").collect())).toEqual(before)
    }
    await expect(t.mutation(api.cms.userPreferences.setAdminPreferences, chosen)).rejects.toThrow()
    await expect(t.withIdentity({ subject: "stranger" }).mutation(api.cms.userPreferences.setAdminPreferences, chosen)).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("userPreferences").collect())).toEqual(before)
  })
  test("setup and settings refuse invalid zones before a write", async () => {
    const { t, owner } = app()
    expect((await t.query(api.cms.settings.getSiteConfig, {})).timezone).toBeNull()
    await expect(owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Time", timezone: "not/a-zone", defaultLocale: "en" })).rejects.toThrow("TIME_ZONE_INVALID")
    expect(await t.run((ctx) => ctx.db.query("siteSettings").collect())).toEqual([])
    await expect(owner.mutation(api.cms.settings.updateSettings, { timezone: "not/a-zone" })).rejects.toThrow("TIME_ZONE_INVALID")
    expect(await t.run((ctx) => ctx.db.query("siteSettings").collect())).toEqual([])
  })
})
