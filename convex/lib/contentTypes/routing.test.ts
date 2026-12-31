import { describe, expect, test } from "vitest"
import { v } from "convex/values"
import type { ContentTypeDescriptor } from "./types"
import { contentTypeDefs } from "./index"
import {
  buildLocaleRelativePath,
  isRoutableContentType,
  pathPrefixForContentType,
  resolveContentTypeByPath,
  routableContentTypes,
  seoTypesForContentType,
  slugFallbackForTitle,
  withSlugFallback,
  normalizePageSlugForSave,
  slugify,
} from "./routing"

// Synthetic descriptors exercise both branches that no shipped descriptor
// hits today: a non-empty pathPrefix (proves the flat `/<prefix>/<slug>` URL
// build + the segment-based type resolution) and a non-routable type (proves
// the "no URL, no sitemap, no route" contract). Advisor's note: this is the
// discriminator between "wired" and "wired correctly" — the gates alone
// can't tell them apart on the empty-prefix descriptors.
function stubDescriptor(overrides: {
  type: string
  routing?: { pathPrefix: string }
  seo?: { schemaOrgType?: string; ogType?: "website" | "article" | "profile" }
}): ContentTypeDescriptor {
  return {
    type: overrides.type,
    label: { singular: overrides.type, plural: `${overrides.type}s` },
    sharedFields: {},
    localizedFields: {},
    sharedValidator: v.object({}),
    localizedValidator: v.object({}),
    routing: overrides.routing,
    seo: overrides.seo,
    capabilities: {
    aiPageCreation: false,
    pageHeading: false,
      blockBody: false,
      revisions: false,
      scheduling: false,
      presence: false,
      requiresBodyContent: false,
    },
    referenceCard: (doc) => ({
      id: doc._id,
      type: overrides.type,
      title: overrides.type,
    }),
  }
}

const rootPage = stubDescriptor({ type: "page", routing: { pathPrefix: "" } })
const rootArticle = stubDescriptor({
  type: "article",
  routing: { pathPrefix: "" },
  seo: { schemaOrgType: "Article", ogType: "article" },
})
const prefixPerson = stubDescriptor({
  type: "person",
  routing: { pathPrefix: "people" },
})
const nonRoutableFaq = stubDescriptor({ type: "faq-item" })

const defs = {
  page: rootPage,
  article: rootArticle,
  person: prefixPerson,
  "faq-item": nonRoutableFaq,
}

describe("normalizePageSlugForSave", () => {
  test.each(["typed", "generated"] as const)("preserves unchanged stored bytes for %s", (intent) => {
    const legacy = "  Legacy_À-  "
    expect(normalizePageSlugForSave(legacy, intent, legacy)).toBe(legacy)
  })
  test.each(["typed", "generated"] as const)("cleans changed Latin identifiers for %s", (intent) => {
    expect(normalizePageSlugForSave("À propos!", intent, "old")).toBe("a-propos")
    expect(normalizePageSlugForSave("About Us!", intent)).toBe("about-us")
    expect(normalizePageSlugForSave("about-", intent)).toBe("about")
    expect(normalizePageSlugForSave("", intent)).toBe("")
  })
  test.each(["  Привет Мир  ", "  مرحبا عالم  "])("keeps typed non-Latin input %s", (slug) => {
    expect(normalizePageSlugForSave(slug, "typed")).toBe(slug.trim().toLowerCase().replace(/\s+/g, "-"))
    expect(normalizePageSlugForSave(slug, "generated")).toBe(slugify(slug))
    expect(normalizePageSlugForSave(slug, "generated")).toMatch(/^page-[0-9a-f]{8}$/)
  })
  test("a normal page-prefixed identifier is not treated as a fallback", () => {
    expect(normalizePageSlugForSave("Page-À!", "typed")).toBe("page-a")
  })
})

describe("routableContentTypes / isRoutableContentType / pathPrefixForContentType", () => {
  test("routableContentTypes returns only descriptors with routing", () => {
    const routable = routableContentTypes(defs).map((d) => d.type).toSorted()
    expect(routable).toEqual(["article", "page", "person"])
  })

  test("isRoutableContentType", () => {
    expect(isRoutableContentType("page", defs)).toBe(true)
    expect(isRoutableContentType("person", defs)).toBe(true)
    expect(isRoutableContentType("faq-item", defs)).toBe(false)
    expect(isRoutableContentType("unknown", defs)).toBe(false)
  })

  test("pathPrefixForContentType returns null for non-routable, string for routable", () => {
    expect(pathPrefixForContentType("page", "en", defs)).toBe("")
    expect(pathPrefixForContentType("person", "en", defs)).toBe("people")
    expect(pathPrefixForContentType("faq-item", "en", defs)).toBeNull()
    expect(pathPrefixForContentType("unknown", "en", defs)).toBeNull()
  })
})

describe("a word for one language", () => {
  const words = {
    ...defs,
    person: { ...defs.person, routing: { pathPrefix: "people", pathPrefixByLocale: { fr: "gens" } } },
  } as typeof defs

  test("French has its own word; every other language, and every other type, uses the first word", () => {
    const at = (pageType: string, locale: string) =>
      buildLocaleRelativePath({ pageType, locale, slug: "jane", ancestry: "/team" }, words)
    expect(["en", "fr", "es"].map((locale) => at("person", locale))).toEqual(["/people/jane", "/gens/jane", "/people/jane"])
    expect(["en", "fr", "es"].map((locale) => at("page", locale))).toEqual(["/team/jane", "/team/jane", "/team/jane"])
    expect(resolveContentTypeByPath(["gens", "jane"], "fr", words)?.descriptor.type).toBe("person")
    expect(resolveContentTypeByPath(["gens", "jane"], "en", words)).toBeNull()
    expect(resolveContentTypeByPath(["people", "jane"], "fr", words)).toBeNull()
  })
})

describe("buildLocaleRelativePath", () => {
  test("empty prefix honors ancestry (today's page shape)", () => {
    expect(
      buildLocaleRelativePath(
        { pageType: "page", locale: "en", slug: "leadership", ancestry: "/company" },
        defs,
      ),
    ).toBe("/company/leadership")
    expect(
      buildLocaleRelativePath({ pageType: "page", locale: "en", slug: "about" }, defs),
    ).toBe("/about")
  })

  test("the Home page's address \"/\" is no prefix: one slash, never two", () => {
    expect(
      buildLocaleRelativePath(
        { pageType: "page", locale: "en", slug: "about", ancestry: "/" },
        defs,
      ),
    ).toBe("/about")
    expect(
      buildLocaleRelativePath(
        { pageType: "page", locale: "en", slug: "team", ancestry: "/about" },
        defs,
      ),
    ).toBe("/about/team")
  })

  test("non-empty prefix is flat: /<prefix>/<slug>, ignoring ancestry", () => {
    // Non-empty prefix acts as a virtual root, so this
    // type opts OUT of parentId hierarchy. Any ancestry passed in is dropped.
    expect(
      buildLocaleRelativePath(
        { pageType: "person", locale: "en", slug: "jane", ancestry: "/team" },
        defs,
      ),
    ).toBe("/people/jane")
    expect(
      buildLocaleRelativePath({ pageType: "person", locale: "en", slug: "jane" }, defs),
    ).toBe("/people/jane")
  })

  test("non-routable type returns null (caller skips URL emission)", () => {
    expect(
      buildLocaleRelativePath({ pageType: "faq-item", locale: "en", slug: "shipping" }, defs),
    ).toBeNull()
  })

  test("unknown type returns null (defensive against orphan descriptors)", () => {
    expect(
      buildLocaleRelativePath({ pageType: "gone-type", locale: "en", slug: "x" }, defs),
    ).toBeNull()
  })
})

describe("resolveContentTypeByPath", () => {
  test("non-empty prefix match returns the descriptor + slug", () => {
    const routed = resolveContentTypeByPath(["people", "jane"], "en", defs)
    expect(routed?.descriptor.type).toBe("person")
    expect(routed?.slug).toBe("jane")
    expect(routed?.remainingSegments).toEqual(["jane"])
  })

  test("bare non-empty prefix (no slug) returns null — /people alone doesn't route", () => {
    expect(resolveContentTypeByPath(["people"], "en", defs)).toBeNull()
  })

  test("flat mount: extra segments after prefix return null (no /people/foo/bar bleed)", () => {
    // The mount is flat: `/<prefix>/<slug>` — deeper URLs
    // must NOT resolve to the last segment as a slug (canonical guard would
    // otherwise 308-mask a malformed URL as a synonym for a real page).
    expect(resolveContentTypeByPath(["people", "foo", "bar"], "en", defs)).toBeNull()
    expect(
      resolveContentTypeByPath(["people", "team", "jane"], "en", defs),
    ).toBeNull()
  })

  test("no non-empty prefix match returns null — caller falls through to root slug lookup", () => {
    // types with an empty prefix share `""`, so the URL alone cannot
    // identify the type — the caller's global slug lookup does.
    expect(resolveContentTypeByPath(["about"], "en", defs)).toBeNull()
    expect(resolveContentTypeByPath(["company", "leadership"], "en", defs)).toBeNull()
  })

  test("empty segments returns null", () => {
    expect(resolveContentTypeByPath([], "en", defs)).toBeNull()
  })
})

describe("seoTypesForContentType", () => {
  test("defaults are WebPage / website", () => {
    expect(seoTypesForContentType("page", defs)).toEqual({
      schemaOrgType: "WebPage",
      ogType: "website",
    })
  })

  test("article opts in to Article / article", () => {
    expect(seoTypesForContentType("article", defs)).toEqual({
      schemaOrgType: "Article",
      ogType: "article",
    })
  })

  test("unknown type falls back to WebPage / website", () => {
    expect(seoTypesForContentType("gone-type", defs)).toEqual({
      schemaOrgType: "WebPage",
      ogType: "website",
    })
  })
})

describe("slugFallbackForTitle", () => {
  test.each([
    ["Иван", "page-114d4170"],
    ["東京", "page-06271ed0"],
    ["서울", "page-f1ca7419"],
    ["नमस्ते", "page-a4718a3d"],
    ["!!!", "page-2d53a722"],
  ])("%s gets the stable address %s", (title, expected) => {
    expect(slugFallbackForTitle(title)).toBe(expected)
  })

  test("is deterministic and ignores surrounding whitespace", () => {
    expect(slugFallbackForTitle("  Иван \n")).toBe(slugFallbackForTitle("Иван"))
  })

  test("hashes the NFC form, so composed and decomposed Hangul agree", () => {
    const composed = "\uC11C\uC6B8"
    const decomposed = composed.normalize("NFD")
    expect(decomposed).not.toBe(composed)
    expect(slugFallbackForTitle(decomposed)).toBe(slugFallbackForTitle(composed))
  })

  test("returns an empty string for a blank title", () => {
    expect(slugFallbackForTitle("")).toBe("")
    expect(slugFallbackForTitle("   \t ")).toBe("")
  })

  test("always produces a lowercase ASCII address", () => {
    expect(slugFallbackForTitle("Иван")).toMatch(/^page-[0-9a-f]{8}$/)
  })
})

describe("withSlugFallback", () => {
  test("keeps a generated slug, including for mixed titles", () => {
    expect(withSlugFallback("Hello World", "hello-world")).toBe("hello-world")
    expect(withSlugFallback("Иван 2", "2")).toBe("2")
  })

  test("falls back only when the generator yielded nothing for a real title", () => {
    expect(withSlugFallback("Иван", "")).toBe("page-114d4170")
    expect(withSlugFallback("", "")).toBe("")
    expect(withSlugFallback("   ", "")).toBe("")
  })
})
