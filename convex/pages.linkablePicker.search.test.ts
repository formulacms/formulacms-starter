/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "pages-picker-search-owner", tokenIdentifier: "pages-picker-search-owner" }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test("link picker searches beyond its default 50-row limit, including published-only mode", async () => {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Picker fixture home", timezone: "UTC", defaultLocale: "en",
  })
  const home = (await owner.query(api.cms.settings.getSettings, {}))!.homePageId!
  const ids: Id<"pages">[] = [home]
  const title = "Late picker target page 60"
  for (let ordinal = 2; ordinal <= 60; ordinal++) {
    vi.advanceTimersByTime(1)
    const id = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: `picker-${ordinal}`,
      title: ordinal === 60 ? title : `Picker page ${ordinal}`,
      content: { en: { title: ordinal === 60 ? title : `Picker page ${ordinal}`, blocks: [] } },
    })
    ids.push(id)
    const p = (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
    const l = p.locales.find((row) => row.locale === "en")!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: id, locale: "en", expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  // Controls prove page 60 exists and is linkable in BOTH modes. Only the
  // default candidate window differs in the failing calls below.
  for (const includeDrafts of [true, false]) {
    const control = await owner.query(api.cms.pages.listLinkablePages, {
      locale: "en", search: title, includeDrafts, limit: 100,
    })
    expect(control.map((row) => row._id), `published target is linkable with limit 100, includeDrafts=${includeDrafts}`)
      .toEqual([ids[59]])
    const found = await owner.query(api.cms.pages.listLinkablePages, {
      locale: "en", search: title, includeDrafts,
    })
    expect.soft(found.map((row) => row._id), `link picker must search page 60 before the default limit, includeDrafts=${includeDrafts}`)
      .toEqual([ids[59]])
  }
}, 120_000)
