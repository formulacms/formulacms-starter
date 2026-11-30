/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
import actionRetrierTest from "@convex-dev/action-retrier/test"
import { enableAuthSessions } from "../test-utils/convexAuthFixtures"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { readFile } from "node:fs/promises"
import {
  expectF03cBoundary,
  RETIRED_ACCESS,
} from "../accessBoundaryTestHelpers"

/**
 * Forms (M08) boundary cases, split out of the core suites that used Forms
 * as one probe among many (FR2b row F): f03c and email. The emitted
 * blueprint excludes this file together with `convex/cms/formSubmissions.ts`.
 */

import { CONTACT_UNVERIFIED_ADDRESS, signContactIpHash } from "./lib/contactIpProof"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
  vi.stubEnv("CONTACT_IP_PROOF_SECRET", "contact-boundary-fixture")
  vi.stubEnv("RESEND_API_KEY", "contact-boundary-provider-fixture")
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs() })
async function proofArgs() {
  const proof = (await signContactIpHash(CONTACT_UNVERIFIED_ADDRESS))!
  return { ipHash: proof.ipHash, ipHashExpiresAt: proof.expiresAt, ipHashSignature: proof.signature }
}

const modules = import.meta.glob("./**/*.ts")
const owner = {
  subject: "f03c-owner",
  tokenIdentifier: "f03c-owner",
  email: "owner@example.test",
}
const unrelated = {
  subject: "f03c-unrelated",
  tokenIdentifier: "f03c-unrelated",
  email: "unrelated@example.test",
}

function makeTest() {
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  actionRetrierTest.register(t)
  return enableAuthSessions(t)
}

async function makeOwnerTest() {
  const t = makeTest()
  await t.run((ctx) =>
    ctx.db.insert("cmsOwner", {
      key: "owner",
      authId: owner.subject,
      tokenIdentifier: owner.tokenIdentifier,
      establishedAt: 1,
      updatedAt: 1,
    })
  )
  await t.run((ctx) => ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "email", configVersion: 1, enabledAt: 1 }, { moduleId: "resend", configVersion: 1, enabledAt: 1 }, { moduleId: "inbox", configVersion: 1 }, { moduleId: "form", configVersion: 1 }] }))
  return t
}

describe("Forms boundaries (split from F03c)", () => {
  test("the submissions inbox is owner-only and the contact form stays public", async () => {
    const t = await makeOwnerTest()
    await expect(
      t.withIdentity(unrelated).query(api.cms.formSubmissions.listForAdmin, {})
    ).rejects.toThrow("CMS_OWNER_REQUIRED")
    await expect(
      t.withIdentity(owner).query(api.cms.formSubmissions.listForAdmin, {})
    ).resolves.toEqual([])
    await expect(
      t.query(api.cms.formSubmissions.listForAdmin, {})
    ).rejects.toThrow(/UNAUTHENTICATED|Unauthenticated/)
    await expect(
      t.mutation(api.cms.formSubmissions.submitContact, {
        ...await proofArgs(),
        form: "contact",
        name: "A",
        email: "a@example.test",
        message: "Hello there!",
      })
    ).resolves.toBeDefined()
  })
})

describe("contact email routing (split from email)", () => {
  test("routes contact to the owner's stored notification email, independently of the sender", async () => {
    const t = await makeOwnerTest()
    await t.run(async (ctx) => {
      const owner = await ctx.db.query("cmsOwner").unique()
      await ctx.db.patch("cmsOwner", owner!._id, {
        notificationEmail: "current-owner@example.test",
      })
    })
    await t.run((ctx) =>
      ctx.db.insert("emailProviderState", {
        key: "owner",
        provider: {
          kind: "active",
          providerId: "resend",
          configuration: {},
        },
        sender: { address: "sender@example.test", name: "FormulaCMS" },
        configurationVersion: 1,
        lastTest: {providerId: "resend", configurationVersion: 1, state: "provider_accepted", startedAt: 2, updatedAt: 2},
        updatedAt: Date.now(),
      })
    )

    const result = await t.mutation(api.cms.formSubmissions.submitContact, {
        ...await proofArgs(),
        form: "contact",
      name: "Ada Lovelace",
      email: "ada@example.test",
      message: "Please send the FormulaCMS details.",
      sourcePath: "/contact",
      sourceLocale: "en",
    })
    expect(result.throttled).toBe(false)
    expect(result.submissionId).toBeDefined()

    const [event] = await t.run((ctx) =>
      ctx.db.query("emailDeliveryEvents").collect()
    )
    const submission = await t.run((ctx) => ctx.db.get("formSubmissions", result.submissionId!))
    expect(event?.consumer).toEqual({
      kind: "contact",
      submissionId: result.submissionId,
    })
    expect(event?.idempotencyKey).toBe(`contact:${result.submissionId}`)
    expect(event?.runId).toBeDefined()
    expect(event?.message?.to).toBe("current-owner@example.test")
    expect(event?.message?.to).not.toBe("former-owner@example.test")
    expect(event?.message?.to).not.toBe("sender@example.test")
    expect(submission?.notifyRunId).toBe(event?.runId)
  })
})

// FR2e (D-7): Forms source checks moved from the shipped f03c, f03verify and
// Email delivery suites.
describe("Forms source boundaries", () => {
  test("routes Forms through the F01 seam without retired access tokens", async () => {
    await expectF03cBoundary(
      "convex/cms/formSubmissions.ts",
      /requireOwnerAndOptionalModule/
    )
    expect(await readFile("convex/cms/formSubmissions.ts", "utf8")).not.toMatch(
      RETIRED_ACCESS
    )
  })

  test("the contact consumer queues through the FormulaCMS Email seam only", async () => {
    const contact = await readFile("convex/cms/formSubmissions.ts", "utf8")
    expect(contact).not.toContain("@opencoredev/email-sdk")
    expect(contact).not.toContain("providerRegistry")
    expect(contact).not.toMatch(/from ["'][^"']*resend[^"']*["']/)
    expect(contact).not.toContain("emailRetrier")
    expect(contact).not.toContain("internal.emailNode.sendEmail")
    expect(contact).toContain("queueFormulaCmsEmail")
    expect(contact).toContain('consumer: { kind: "contact", submissionId }')
    expect(contact).toContain("`contact:${submissionId}`")
  })
})
