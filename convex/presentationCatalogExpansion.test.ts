/// <reference types="vite/client" />

import { blockProfile } from "@/test-utils/block-profile"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
import { resolveBlockPresentation } from "./lib/blocks/presentationResolution"

// A synthetic owner Type choice must pass the generic catalog return validator.
vi.mock("./lib/blocks/presentations", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentations")>()
  return {
    ...actual,
    async readEffectiveBlockPresentationCatalog(
      ctx:
        | import("./_generated/server").QueryCtx
        | import("./_generated/server").MutationCtx
    ) {
      const base = await actual.readEffectiveBlockPresentationCatalog(ctx)
      const entry = base.entries.find(
        (entry) => entry.type === "hero-with-image"
      )!
      const catalog = {
        ...base,
        entries: [
          ...base.entries,
          { ...entry, id: "wide-test", label: "Wide test" },
        ],
      }
      return {
        ...catalog,
        revision: await actual.blockPresentationCatalogRevision(catalog),
      }
    },
  }
})

const modules = import.meta.glob("./**/*.ts")
const owner = {
  subject: "presentation-expansion-owner",
  tokenIdentifier: "presentation-expansion-owner",
  email: "owner@example.test",
}

describe("owned presentation catalog query expansion", () => {
  test("returns a generic owned ID through normal authorization and its catalog validator", blockProfile(["hero-with-image"]), async () => {
    const t = convexTest(schema, modules)
    await t.run((ctx) =>
      ctx.db.insert("cmsOwner", {
        key: "owner",
        authId: owner.subject,
        tokenIdentifier: owner.tokenIdentifier,
        establishedAt: 1,
        updatedAt: 1,
      })
    )
    await expect(
      t.query(api.cms.blocks.getPresentationCatalog, {})
    ).rejects.toThrow("UNAUTHENTICATED")
    const catalog = await t
      .withIdentity(owner)
      .query(api.cms.blocks.getPresentationCatalog, {})
    expect(
      catalog.entries
        .filter(({ type }) => type === "hero-with-image")
        .map(({ id }) => id)
    ).toEqual(["default", "wide-test"])
    expect(
      resolveBlockPresentation(catalog, {
        type: "hero-with-image",
        intent: "new-assignment",
        presentationId: "wide-test",
        expectedCatalogRevision: catalog.revision,
      })
    ).toMatchObject({
      status: "resolved",
      resolvedId: "wide-test",
      renderable: true,
      newAssignable: true,
    })
    expect(
      resolveBlockPresentation(catalog, {
        type: "hero-with-image",
        intent: "new-assignment",
        presentationId: "unknown-test",
        expectedCatalogRevision: catalog.revision,
      })
    ).toMatchObject({ status: "refused", reason: "presentation-missing" })
  })
})
