/// <reference types="vite/client" />
import { afterEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "convex-test"
import actionRetrierTest from "@convex-dev/action-retrier/test"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { seedCommunityOwner } from "../convexTestWithExplicitAdmin"
import { enableAuthSessions } from "../test-utils/convexAuthFixtures"
import { resolveEmailSendEligibility } from "./lib/email/sendEligibility"

const modules = import.meta.glob("./**/*.ts")
const owner = {
  subject: "email-module-owner",
  tokenIdentifier: "email-module-owner",
}
async function site(enabled: string[] = []) {
  const t = enableAuthSessions(convexTest(schema, modules))
  actionRetrierTest.register(t)
  await seedCommunityOwner(t, owner)
  const asOwner = t.withIdentity(owner)
  if (enabled.length)
    await asOwner.mutation(api.cms.modules.commit, {
      expectedConfigurationVersion: 0,
      changes: enabled.map((moduleId) => ({ moduleId, enabled: true })),
    })
  return { t, asOwner }
}
async function toggle(
  s: Awaited<ReturnType<typeof site>>,
  changes: Array<{ moduleId: string; enabled: boolean }>
) {
  const preview = await s.asOwner.query(api.cms.modules.preview, { changes })
  return s.asOwner.mutation(api.cms.modules.commit, {
    changes,
    expectedConfigurationVersion: preview.configurationVersion,
  })
}
async function accepted(
  s: Awaited<ReturnType<typeof site>>,
  providerId: "smtp" | "resend" = "smtp"
) {
  await s.asOwner.mutation(api.email.selectEmailProvider, { providerId })
  await s.asOwner.mutation(api.email.saveEmailProviderConfiguration, {
    senderAddress: "sender@example.test",
  })
  vi.setSystemTime(Date.now() + 1000)
  await s.t.run(async (ctx) => {
    const row = (await ctx.db.query("emailProviderState").unique())!
    await ctx.db.patch("emailProviderState", row._id, {
      provider: { kind: "active", providerId, configuration: {} },
      lastTest: {
        providerId,
        configurationVersion: row.configurationVersion,
        state: "provider_accepted",
        startedAt: Date.now(),
        updatedAt: Date.now(),
      },
    })
  })
}
afterEach(() => vi.useRealTimers())

describe("EM-1 optional Email family", () => {
  test.each(["inbox", "form", "smtp", "resend"])(
    "%s requires Email, with existing blockers",
    async (id) => {
      const s = await site()
      const changes = [{ moduleId: id, enabled: true }]
      const preview = await s.asOwner.query(api.cms.modules.preview, {
        changes,
      })
      expect(preview.blockers).toContainEqual({
        code: "DEPENDENCY_NOT_LISTED",
        moduleId: id,
        relatedModuleId: "email",
      })
      await expect(toggle(s, changes)).rejects.toThrow(
        "CMS_MODULE_TRANSITION_BLOCKED"
      )
    }
  )

  test("Email off lists every cascaded dependant; all are stored off in one revision", async () => {
    const ids = ["email", "inbox", "form", "smtp", "resend"]
    const s = await site(ids)
    const preview = await s.asOwner.query(api.cms.modules.preview, { changes: [{ moduleId: "email", enabled: false }] })
    expect(preview.blockers).toEqual([])
    expect(preview.changes.filter((c) => c.cascadeFromModuleId === "email").map((c) => c.moduleId).sort()).toEqual(["form", "inbox", "resend", "smtp"])
    await expect(toggle(s, [{ moduleId: "email", enabled: false }])).resolves.toMatchObject({ committed: true, configurationVersion: 2 })
    expect(await s.t.run((ctx) => ctx.db.query("cmsModuleState").unique())).toMatchObject({ enabledModules: [], configurationVersion: 2 })
    await expect(toggle(s, ids.map((moduleId) => ({ moduleId, enabled: false })))).resolves.toMatchObject({ committed: false, configurationVersion: 2 })
  })

  test("select refuses an off provider module; projection reports both module flags", async () => {
    const s = await site(["email"])
    await expect(
      s.asOwner.mutation(api.email.selectEmailProvider, { providerId: "smtp" })
    ).rejects.toThrow("CMS_MODULE_DISABLED")
    const settings = await s.asOwner.query(
      api.email.getEmailProviderSettings,
      {}
    )
    expect(
      settings.catalogue
        .filter((p) => p.registered)
        .map((p) => [p.id, p.moduleEnabled])
    ).toEqual([
      ["smtp", false],
      ["resend", false],
    ])
  })

  test("Email alone sends nothing and asks for selection before a notification address", async () => {
    const s = await site(["email"])
    expect(await s.asOwner.action(api.email.sendTestEmail, {})).toEqual({
      status: "blocked",
      reason: "not_configured",
    })
    expect(
      await s.t.run((ctx) => ctx.db.query("emailDeliveryEvents").collect())
    ).toEqual([])
    expect(await s.t.query(internal.email.getResolvedSettings, {})).toEqual({
      provider: "console",
    })
  })

  test.each(["smtp", "resend"] as const)(
    "%s off/on retains state, stamps only new enables and requires a new accepted test",
    async (providerId) => {
      vi.useFakeTimers()
      vi.setSystemTime(10000)
      const s = await site(["email", providerId])
      await accepted(s, providerId)
      const before = await s.t.run((ctx) =>
        ctx.db.query("emailProviderState").unique()
      )
      const first = await s.t.run((ctx) =>
        ctx.db.query("cmsModuleState").unique()
      )
      expect(
        await s.t.run(async (ctx) =>
          resolveEmailSendEligibility(
            ctx,
            (await ctx.db.query("emailProviderState").unique())!
          )
        )
      ).toMatchObject({ canSend: true })
      expect(
        (await s.asOwner.query(api.email.getEmailProviderSettings, {}))
          .activeProviderId
      ).toBe(providerId)
      vi.setSystemTime(20000)
      await toggle(s, [{ moduleId: providerId, enabled: false }])
      expect(
        await s.t.run((ctx) => ctx.db.query("emailProviderState").unique())
      ).toEqual(before)
      expect(
        (await s.asOwner.query(api.email.getEmailProviderSettings, {}))
          .activeProviderId
      ).toBeNull()
      vi.setSystemTime(30000)
      await toggle(s, [{ moduleId: providerId, enabled: true }])
      const after = await s.t.run((ctx) =>
        ctx.db.query("cmsModuleState").unique()
      )
      expect(after!.enabledModules.find((m) => m.moduleId === "email")).toEqual(
        first!.enabledModules.find((m) => m.moduleId === "email")
      )
      expect(
        after!.enabledModules.find((m) => m.moduleId === providerId)!.enabledAt
      ).toBe(30000)
      expect(await s.t.query(internal.email.getResolvedSettings, {})).toEqual({
        provider: "console",
      })
      expect(
        await s.asOwner.query(api.email.getEmailProviderSettings, {})
      ).toMatchObject({
        enabledProviderId: providerId,
        activeProviderId: null,
        testRequired: true,
      })
      expect(
        await s.t.run((ctx) => ctx.db.query("emailProviderState").unique())
      ).toEqual(before)
      await accepted(s, providerId)
      expect(
        await s.t.run(async (ctx) =>
          resolveEmailSendEligibility(
            ctx,
            (await ctx.db.query("emailProviderState").unique())!
          )
        )
      ).toMatchObject({ canSend: true })
      expect(
        (await s.asOwner.query(api.email.getEmailProviderSettings, {}))
          .activeProviderId
      ).toBe(providerId)
    }
  )

  test.each([undefined, 0, 1])(
    "missing or non-newer enable/test evidence fails closed (%s)",
    async (testAt) => {
      vi.useFakeTimers()
      vi.setSystemTime(10000)
      const s = await site(["email", "smtp"])
      await accepted(s)
      await s.t.run(async (ctx) => {
        const row = (await ctx.db.query("cmsModuleState").unique())!
        const acceptedAt = (await ctx.db.query("emailProviderState").unique())!
          .lastTest!.updatedAt
        await ctx.db.patch("cmsModuleState", row._id, {
          enabledModules: row.enabledModules.map((m) => ({
            ...m,
            enabledAt: testAt === undefined ? undefined : acceptedAt + testAt,
          })),
        })
        const state = (await ctx.db.query("emailProviderState").unique())!
        expect((await resolveEmailSendEligibility(ctx, state)).canSend).toBe(
          false
        )
      })
    }
  )

  test.each(["provider_off", "email_off", "off_on", "off_on_tested"])(
    "queued contact stops terminal with truthful reason (%s)",
    async (scenario) => {
      vi.useFakeTimers()
      vi.setSystemTime(10000)
      const s = await site(["email", "smtp"])
      await accepted(s)
      const submissionId = await s.t.run((ctx) =>
        ctx.db.insert("formSubmissions", {
          form: "contact",
          payload: {
            name: "Visitor",
            email: "visitor@example.test",
            message: "Hello",
          },
          notifyStatus: "pending",
          notifyAttempts: 0,
          schemaVersion: 7,
          createdAt: Date.now(),
        })
      )
      const queued = await s.t.mutation(internal.email.enqueueDelivery, {
        consumer: { kind: "contact", submissionId },
        idempotencyKey: "em1-queued",
        message: {
          to: "owner@example.test",
          subject: "Contact",
          text: "Hello",
        },
      })
      vi.setSystemTime(20000)
      await toggle(s, [
        { moduleId: "smtp", enabled: false },
        ...(scenario === "email_off"
          ? [{ moduleId: "email", enabled: false }]
          : []),
      ])
      if (scenario.startsWith("off_on")) {
        vi.setSystemTime(30000)
        await toggle(s, [{ moduleId: "smtp", enabled: true }])
        if (scenario === "off_on_tested") await accepted(s)
      }
      const prepared = await s.t.mutation(
        internal.email.prepareDeliveryAttempt,
        { eventId: queued.eventId }
      )
      const reason = scenario === "email_off" ? "email_off" : "provider_off"
      expect(prepared).toEqual({
        kind: "terminal",
        result: { state: "failed", reason },
      })
      if (prepared.kind !== "terminal") throw new Error("Must not dispatch")
      await s.t.mutation(internal.email._recordDeliveryResult, {
        runId: queued.runId as never,
        result: { type: "success", returnValue: prepared.result },
      })
      expect(
        await s.t.run((ctx) =>
          ctx.db.get("emailDeliveryEvents", queued.eventId)
        )
      ).toMatchObject({ state: "failed", failureReason: reason })
      expect(
        await s.t.run((ctx) => ctx.db.get("formSubmissions", submissionId))
      ).toMatchObject({ notifyStatus: "failed", notifyError: reason })
    }
  )

  test("an in-flight test from the previous enable epoch may finish but cannot authorize sending", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const s = await site(["email", "smtp"])
    await accepted(s)
    const state = (await s.t.run((ctx) =>
      ctx.db.query("emailProviderState").unique()
    ))!
    const queued = await s.t.mutation(internal.email.enqueueDelivery, {
      consumer: {
        kind: "owner_test",
        providerId: "smtp",
        configurationVersion: state.configurationVersion,
      },
      idempotencyKey: "old-epoch",
      message: { to: "owner@example.test", subject: "test", text: "test" },
    })
    expect(
      await s.t.mutation(internal.email.prepareDeliveryAttempt, {
        eventId: queued.eventId,
      })
    ).toMatchObject({ kind: "ready" })
    vi.setSystemTime(20000)
    await toggle(s, [{ moduleId: "smtp", enabled: false }])
    vi.setSystemTime(30000)
    await toggle(s, [{ moduleId: "smtp", enabled: true }])
    await s.t.mutation(internal.email._recordDeliveryResult, {
      runId: queued.runId as never,
      result: {
        type: "success",
        returnValue: { state: "provider_accepted", providerId: "smtp" },
      },
    })
    expect(
      await s.asOwner.query(api.email.getEmailProviderSettings, {})
    ).toMatchObject({ activeProviderId: null, testRequired: true })
    expect(
      await s.t.run((ctx) => ctx.db.query("emailProviderState").unique())
    ).toEqual(state)
  })

  async function ownerTest(s: Awaited<ReturnType<typeof site>>, key: string) {
    const state = (await s.t.run((ctx) =>
      ctx.db.query("emailProviderState").unique()
    ))!
    const queued = await s.t.mutation(internal.email.enqueueDelivery, {
      consumer: {
        kind: "owner_test",
        providerId: "smtp",
        configurationVersion: state.configurationVersion,
      },
      idempotencyKey: key,
      message: { to: "owner@example.test", subject: "test", text: "test" },
    })
    return queued
  }
  async function acceptOwnerTest(
    s: Awaited<ReturnType<typeof site>>,
    queued: Awaited<ReturnType<typeof ownerTest>>
  ) {
    await s.t.mutation(internal.email._recordDeliveryResult, {
      runId: queued.runId as never,
      result: {
        type: "success",
        returnValue: { state: "provider_accepted", providerId: "smtp" },
      },
    })
  }
  async function offOn(s: Awaited<ReturnType<typeof site>>) {
    vi.setSystemTime(20000)
    await toggle(s, [{ moduleId: "smtp", enabled: false }])
    vi.setSystemTime(30000)
    await toggle(s, [{ moduleId: "smtp", enabled: true }])
  }
  // Stores the race outcome the old rule accepted: started before the
  // re-enable, accepted after it.
  async function acceptedAcrossOffOn(s: Awaited<ReturnType<typeof site>>) {
    vi.setSystemTime(40000)
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("emailProviderState").unique())!
      await ctx.db.patch("emailProviderState", row._id, {
        provider: { kind: "active", providerId: "smtp", configuration: {} },
        lastTest: {
          providerId: "smtp",
          configurationVersion: row.configurationVersion,
          state: "provider_accepted",
          startedAt: 15000,
          updatedAt: 40000,
        },
      })
    })
  }

  test("F2: a test started before an off/on and accepted after it does not count", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const s = await site(["email", "smtp"])
    await accepted(s)
    vi.setSystemTime(15000)
    const queued = await ownerTest(s, "f2-race")
    await offOn(s)
    vi.setSystemTime(40000)
    await acceptOwnerTest(s, queued)
    // The stored row, even if it recorded the late acceptance, needs a new test.
    await acceptedAcrossOffOn(s)
    const settings = await s.asOwner.query(api.email.getEmailProviderSettings, {})
    // email-settings.test.tsx renders "Test again to send with SMTP" for this.
    expect(settings).toMatchObject({
      enabledProviderId: "smtp",
      activeProviderId: null,
      testRequired: true,
    })
    expect(
      await s.t.run(async (ctx) =>
        resolveEmailSendEligibility(
          ctx,
          (await ctx.db.query("emailProviderState").unique())!
        )
      )
    ).toMatchObject({ canSend: false, retestRequired: true, reason: "provider_off" })
  })

  test("F2: a queued contact across an off/on with that late acceptance ends provider_off", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const s = await site(["email", "smtp"])
    await accepted(s)
    vi.setSystemTime(15000)
    const queued = await s.t.mutation(internal.email.enqueueDelivery, {
      consumer: { kind: "contact", submissionId: await s.t.run((ctx) =>
        ctx.db.insert("formSubmissions", {
          form: "contact",
          payload: { name: "Visitor", email: "visitor@example.test", message: "Hello" },
          notifyStatus: "pending",
          notifyAttempts: 0,
          schemaVersion: 7,
          createdAt: Date.now(),
        })
      ) },
      idempotencyKey: "f2-contact",
      message: { to: "owner@example.test", subject: "Contact", text: "Hello" },
    })
    await offOn(s)
    await acceptedAcrossOffOn(s)
    const prepared = await s.t.mutation(internal.email.prepareDeliveryAttempt, {
      eventId: queued.eventId,
    })
    expect(prepared).toEqual({
      kind: "terminal",
      result: { state: "failed", reason: "provider_off" },
    })
    if (prepared.kind !== "terminal") throw new Error("Must not dispatch")
    await s.t.mutation(internal.email._recordDeliveryResult, {
      runId: queued.runId as never,
      result: { type: "success", returnValue: prepared.result },
    })
    expect(
      await s.t.run((ctx) => ctx.db.get("emailDeliveryEvents", queued.eventId))
    ).toMatchObject({ state: "failed", failureReason: "provider_off" })
  })

  test("F2: a test started after the re-enable and accepted lets the site send", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const s = await site(["email", "smtp"])
    await accepted(s)
    await offOn(s)
    vi.setSystemTime(35000)
    const queued = await ownerTest(s, "f2-fresh")
    vi.setSystemTime(36000)
    await acceptOwnerTest(s, queued)
    const row = (await s.t.run((ctx) => ctx.db.query("emailProviderState").unique()))!
    expect(row.lastTest).toMatchObject({ state: "provider_accepted", startedAt: 35000, updatedAt: 36000 })
    expect(
      await s.t.run((ctx) => resolveEmailSendEligibility(ctx, row))
    ).toMatchObject({ canSend: true, testRequired: false })
    expect(
      await s.asOwner.query(api.email.getEmailProviderSettings, {})
    ).toMatchObject({ activeProviderId: "smtp", testRequired: false })
  })

  test("F2: an accepted test without a start time fails closed", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    const s = await site(["email", "smtp"])
    await accepted(s)
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("emailProviderState").unique())!
      await ctx.db.patch("emailProviderState", row._id, {
        lastTest: {
          providerId: "smtp",
          configurationVersion: row.configurationVersion,
          state: "provider_accepted",
          updatedAt: Date.now(),
        },
      })
    })
    expect(
      await s.t.run(async (ctx) =>
        resolveEmailSendEligibility(ctx, (await ctx.db.query("emailProviderState").unique())!)
      )
    ).toMatchObject({ canSend: false, testRequired: true })
  })

  test("Email off refuses every owner surface and the queue; no row is written", async () => {
    const s = await site()
    const calls = [
      () => s.asOwner.query(api.email.getEmailProviderSettings, {}),
      () =>
        s.asOwner.query(internal.email.getOwnerEmailProviderConfiguration, {}),
      () =>
        s.asOwner.mutation(api.email.saveEmailProviderConfiguration, {
          senderAddress: "sender@example.test",
        }),
      () =>
        s.asOwner.mutation(api.email.selectEmailProvider, {
          providerId: "smtp",
        }),
      () =>
        s.asOwner.mutation(api.email.deselectEmailProvider, {
          providerId: "smtp",
        }),
      () =>
        s.asOwner.action(api.email.checkEmailProviderConfiguration, {
          providerId: "smtp",
        }),
      () => s.asOwner.action(api.email.sendTestEmail, {}),
      () =>
        s.asOwner.mutation(internal.email.enqueueOwnerTestDelivery, {
          providerId: "smtp",
          configurationVersion: 1,
          idempotencyKey: "test",
          message: { to: "owner@example.test", subject: "test", text: "test" },
        }),
      () => s.asOwner.query(api.cms.owner.getNotificationEmail, {}),
      () =>
        s.asOwner.mutation(api.cms.owner.setNotificationEmail, {
          email: "owner@example.test",
        }),
      () => s.asOwner.query(internal.email.getDurableOwnerRecipient, {}),
      () => s.asOwner.query(internal.email.assertSettingsUpdate, {}),
      () =>
        s.t.mutation(internal.email.enqueueDelivery, {
          consumer: { kind: "password_recovery" },
          idempotencyKey: "queue",
          message: { to: "owner@example.test", subject: "test", text: "test" },
        }),
    ]
    for (const call of calls)
      await expect(call()).rejects.toThrow("CMS_MODULE_DISABLED")
    expect(
      await s.t.run((ctx) => ctx.db.query("emailDeliveryEvents").collect())
    ).toEqual([])
    expect(await s.t.query(internal.email.getResolvedSettings, {})).toEqual({
      provider: "console",
    })
  })
})


test("Email switch-off cascades atomically and keeps stored settings", async () => {
  const s = await site(["email", "smtp", "resend", "inbox", "form"])
  const stored = () => s.t.run(async (ctx) => ({ settings: await ctx.db.query("siteSettings").take(10), providers: await ctx.db.query("emailProviderState").take(10), messages: await ctx.db.query("formSubmissions").take(10) }))
  const before = await stored()
  const result = await toggle(s, [{ moduleId: "email", enabled: false }])
  expect(result.changes.map((c) => c.moduleId).sort()).toEqual(["email", "form", "inbox", "resend", "smtp"])
  expect(result.configurationVersion).toBe(2)
  expect(await stored()).toEqual(before)
  await toggle(s, [{ moduleId: "email", enabled: true }])
  expect(await stored()).toEqual(before)
  const state = await s.t.run((ctx) => ctx.db.query("cmsModuleState").unique())
  expect(state!.enabledModules.map((m) => m.moduleId)).toEqual(["email"])
})


test("an explicit Email off / Form on contradiction writes nothing", async () => {
  const s = await site(["email", "inbox", "form", "smtp", "resend"])
  const rows = () => s.t.run(async (ctx) => ({ state: await ctx.db.query("cmsModuleState").collect(), provider: await ctx.db.query("emailProviderState").collect(), settings: await ctx.db.query("siteSettings").collect(), submissions: await ctx.db.query("formSubmissions").collect() }))
  const before = await rows()
  const changes = [{ moduleId: "email", enabled: false }, { moduleId: "form", enabled: true }]
  const preview = await s.asOwner.query(api.cms.modules.preview, { changes })
  expect(preview.blockers).toContainEqual({ code: "DEPENDENCY_NOT_LISTED", moduleId: "form", relatedModuleId: "email" })
  await expect(toggle(s, changes)).rejects.toThrow("CMS_MODULE_TRANSITION_BLOCKED")
  expect(await rows()).toEqual(before)
})
