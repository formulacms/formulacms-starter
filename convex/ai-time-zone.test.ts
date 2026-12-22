/// <reference types="vite/client" />
import { expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import { currentMonth } from "./cms/ai"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "ai-time-owner", tokenIdentifier: "ai-time-owner" }
function app() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  return { t }
}

test("a missing site zone refuses month creation; a frozen month retains its explicit zone", async () => {
  const { t } = app()
  const now = Date.parse("2026-12-04T04:00Z")
  await expect(t.run((ctx) => currentMonth(ctx, now))).rejects.toThrow("SITE_TIMEZONE_REQUIRED")
  expect(await t.run((ctx) => ctx.db.query("aiSpendingMonths").collect())).toEqual([])
  await t.run(async (ctx) => {
    await ctx.db.insert("aiSpendingMonths", { siteKey: "installation", monthKey: "2026-12", timeZone: "America/Toronto", periodEndMs: now + 1000, spentMicros: 0, reservedMicros: 0 })
  })
  expect(await t.run((ctx) => currentMonth(ctx, now))).toMatchObject({ timeZone: "America/Toronto", monthKey: "2026-12" })
  await expect(t.run((ctx) => currentMonth(ctx, now + 1000))).rejects.toThrow("SITE_TIMEZONE_REQUIRED")
})
