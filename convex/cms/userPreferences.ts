import { ConvexError, v } from "convex/values"
import { getActor } from "../lib/access/actor"
import { mutation, query } from "../_generated/server"
import { requireOperationAccess } from "../lib/access/policy"
import { resolveOwnerPrincipal } from "../lib/access/owner"
import { hasAdminDictionary } from "../../lib/i18n/admin-dictionaries"
import { isValidTimeZone } from "../../lib/i18n/time-zone"

/**
 * The signed-in caller's stored admin-UI language preference, or `null` if they
 * have never set one. The (core)/layout uses this to pick the next-intl bundle;
 * unset → fall back to siteSettings.defaultLocale → "en".
 */
export const getAdminLocale = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    const actor = await getActor(ctx)
    if (!actor) return null
    try {
      const owner = await resolveOwnerPrincipal(ctx)
      if (!owner) return null
    } catch {
      return null
    }
    const row = await ctx.db
      .query("userPreferences")
      .withIndex("by_authId", (q) => q.eq("authId", actor.userId))
      .unique()
    return row?.adminLocale ?? null
  },
})

/**
 * Persist the caller's admin-UI language only when its dictionary ships.
 * Existing unsupported saved values remain readable until the owner changes
 * the preference; new writes cannot select an untranslated admin UI.
 */
export const setAdminLocale = mutation({
  args: { locale: v.string() },
  returns: v.null(),
  handler: async (ctx, { locale }) => {
    const owner = await requireOperationAccess(ctx)
    if (!hasAdminDictionary(locale)) {
      throw new ConvexError(`Unsupported locale: ${locale}`)
    }
    const row = await ctx.db
      .query("userPreferences")
      .withIndex("by_authId", (q) => q.eq("authId", owner.authId))
      .unique()
    if (row) {
      await ctx.db.patch("userPreferences", row._id, { adminLocale: locale })
    } else {
      await ctx.db.insert("userPreferences", {
        authId: owner.authId,
        adminLocale: locale,
      })
    }
    return null
  },
})

const clock = v.union(v.literal("h23"), v.literal("h12"))
const dateStyle = v.union(v.literal("short"), v.literal("medium"), v.literal("long"))

/** Language, display preferences and site defaults in one request. */
export const getAdminPreferences = query({
  args: {},
  returns: v.union(v.null(), v.object({
    adminLocale: v.union(v.string(), v.null()),
    timeZone: v.union(v.string(), v.null()),
    clock: v.union(clock, v.null()),
    dateStyle: v.union(dateStyle, v.null()),
    siteTimeZone: v.union(v.string(), v.null()),
    siteLocale: v.union(v.string(), v.null()),
  })),
  handler: async (ctx) => {
    const actor = await getActor(ctx)
    if (!actor) return null
    try {
      if (!(await resolveOwnerPrincipal(ctx))) return null
    } catch {
      return null
    }
    const row = await ctx.db.query("userPreferences")
      .withIndex("by_authId", (q) => q.eq("authId", actor.userId)).unique()
    const site = await ctx.db.query("siteSettings").first()
    return {
      adminLocale: row?.adminLocale ?? null,
      timeZone: row?.timeZone ?? null,
      clock: row?.clock ?? null,
      dateStyle: row?.dateStyle ?? null,
      siteTimeZone: site?.timezone ?? null,
      siteLocale: site?.defaultLocale ?? null,
    }
  },
})

/**
 * The Account screen's one Save: admin language (only when it changed) and the
 * display preferences. Null clears the display-zone override; it never
 * changes the site zone.
 */
export const setAdminPreferences = mutation({
  args: {
    adminLocale: v.optional(v.string()),
    timeZone: v.union(v.string(), v.null()),
    clock,
    dateStyle,
  },
  returns: v.null(),
  handler: async (ctx, { adminLocale, ...display }) => {
    const owner = await requireOperationAccess(ctx)
    if (adminLocale !== undefined && !hasAdminDictionary(adminLocale)) {
      throw new ConvexError(`Unsupported locale: ${adminLocale}`)
    }
    if (display.timeZone !== null && !isValidTimeZone(display.timeZone)) {
      throw new ConvexError({ code: "TIME_ZONE_INVALID" })
    }
    const row = await ctx.db.query("userPreferences")
      .withIndex("by_authId", (q) => q.eq("authId", owner.authId)).unique()
    const values = {
      ...display,
      timeZone: display.timeZone ?? undefined,
      ...(adminLocale !== undefined && { adminLocale }),
    }
    if (row) {
      await ctx.db.patch("userPreferences", row._id, values)
    } else {
      await ctx.db.insert("userPreferences", { authId: owner.authId, ...values })
    }
    return null
  },
})
