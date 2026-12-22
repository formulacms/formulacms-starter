import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { buildBlockRenderContext } from "./render-context"
import { blockDefs } from "@/convex/lib/blocks"
import { group, relation, link, isPrimitiveValueEmpty } from "@/convex/lib/blocks/primitives"
import {
  collectPageIds,
  composeRel,
  isSiteRelativeAddress,
  linkToHref,
} from "./links"
import type { Block } from "@/convex/lib/blocks"
import type { Id } from "@/convex/_generated/dataModel"

const ctx = {
  locale: "fr",
  defaultLocale: "en",
  // Full, locale-prefixed canonical paths, as built by getLocalizedPathsByIds.
  pagePaths: {
    p1: "/fr/about",
    p2: "/fr/mes-produits/produit-1",
  } as Record<string, string>,
}

describe("composeRel", () => {
  test("no flags → undefined", () => {
    expect(composeRel({})).toBeUndefined()
  })

  test("openInNewTab → noopener noreferrer", () => {
    expect(composeRel({ openInNewTab: true })).toBe("noopener noreferrer")
  })

  test("noFollow only", () => {
    expect(composeRel({ noFollow: true })).toBe("nofollow")
  })

  test("all flags compose in security → SEO order", () => {
    expect(
      composeRel({
        openInNewTab: true,
        noFollow: true,
        sponsored: true,
        ugc: true,
      })
    ).toBe("noopener noreferrer nofollow sponsored ugc")
  })
})

describe("linkToHref", () => {
  test("internal resolves to the pre-built full localized path", () => {
    expect(
      linkToHref({ type: "internal", pageId: "p1" as Id<"pages"> }, ctx)
    ).toBe("/fr/about")
  })

  test("internal resolves a nested localized path verbatim", () => {
    expect(
      linkToHref({ type: "internal", pageId: "p2" as Id<"pages"> }, ctx)
    ).toBe("/fr/mes-produits/produit-1")
  })

  test("internal with missing path → undefined", () => {
    expect(
      linkToHref({ type: "internal", pageId: "missing" as Id<"pages"> }, ctx)
    ).toBeUndefined()
  })

  test.each(["http://example.com", "https://example.com"])(
    "external preserves supported HTTP(S) URL %s",
    (url) => {
      expect(linkToHref({ type: "external", url }, ctx)).toBe(url)
    }
  )

  test.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/file",
    "//example.com/file",
    "java\nscript:alert(1)",
    "java\u0000script:alert(1)",
    "javascript :alert(1)",
    "mailto:javascript:alert(1)",
    "mailto:team@example.com?body=%0d%0aBcc:attacker@example.com",
    "tel:javascript:alert(1)",
    // Case 3 (B430): mistaken or hostile addresses near a site-relative one.
    "/\\evil.com",
    "/\\/evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "///evil.com",
    " /contact",
    // Dot segments that resolve to "//evil.com", a protocol-relative path.
    "/..//evil.com",
    "/.//evil.com",
    "/%2e%2e//evil.com",
  ])("external refuses unsafe or obfuscated URL %j", (url) => {
    expect(linkToHref({ type: "external", url }, ctx)).toBeUndefined()
  })

  // Not rendered yet (B657): the owner may mean "/contact" or an https:// URL.
  test.each(["contact", "www.example.com"])(
    "external does not render schemeless address %j yet (B657)",
    (url) => {
      expect(linkToHref({ type: "external", url }, ctx)).toBeUndefined()
    }
  )

  // Case 1 (B430): External "/contact" renders, with no language prefix.
  test.each(["/contact", "/contact?x=1#top", "/fr/contact", "/a?b=1#c", "/"])(
    "external keeps site-relative address %s in English and French",
    (url) => {
      const english = { ...ctx, locale: "en", pagePaths: {} }
      expect(linkToHref({ type: "external", url }, english)).toBe(url)
      expect(linkToHref({ type: "external", url }, ctx)).toBe(url)
    }
  )

  // Case 3 (B430) guard: the resolved path must not name another host.
  test.each(["/..//evil.com", "/.//evil.com", "/%2e%2e//evil.com"])(
    "dot-segment address %s is refused by the predicate and the renderer",
    (url) => {
      expect(isSiteRelativeAddress(url)).toBe(false)
      expect(linkToHref({ type: "external", url }, ctx)).toBeUndefined()
    }
  )

  // Case 4 (B430): the predicate step 2 will use.
  test.each([
    ["/contact", true],
    ["https://example.com", false],
    ["//evil.com", false],
    ["contact", false],
    ["/\\/evil.com", false],
    ["/\n/evil.com", false],
    ["/..//evil.com", false],
    ["/.//evil.com", false],
    ["/%2e%2e//evil.com", false],
    ["/fr/contact", true],
    ["/a?b=1#c", true],
    ["/", true],
  ])("isSiteRelativeAddress(%j) is %s", (value, expected) => {
    expect(isSiteRelativeAddress(value)).toBe(expected)
  })

  test.each([
    "mailto:team@example.com",
    "mailto:?subject=Hello",
    "mailto:hello",
    "TEL:+15149550226",
    "tel:+1 (555) 123-4567",
    "tel:+15551234567;ext=9",
  ])("external preserves supported contact URL %s", (url) => {
    expect(linkToHref({ type: "external", url }, ctx)).toBe(url)
  })

  test("media returns stored file url", () => {
    expect(
      linkToHref(
        { type: "media", url: "https://cdn.example.com/file.pdf" },
        ctx
      )
    ).toBe("https://cdn.example.com/file.pdf")
  })

  test.each([
    "/announcement.pdf",
    "./files/report.pdf",
    "../uploads/report.pdf",
    "report.pdf",
    "/%2f%2fcdn.example.com/report.pdf",
  ])("media preserves safe relative URL %s", (url) => {
    expect(linkToHref({ type: "media", url }, ctx)).toBe(url)
  })

  test.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///private/document.pdf",
    "ftp://cdn.example.com/report.pdf",
    "//cdn.example.com/report.pdf",
    "///cdn.example.com/report.pdf",
    "\\\\cdn.example.com\\report.pdf",
    "https:\\\\cdn.example.com\\report.pdf",
    "https:%2f%2fcdn.example.com/report.pdf",
    "https:%5c%5ccdn.example.com/report.pdf",
    "report\u0000.pdf",
    "/..//evil.com",
    "/.//evil.com",
    "/%2e%2e//evil.com",
    "..//evil.com",
    "https:/..//evil.com",
    "https:..//evil.com",
    "HTTPS:/.//evil.com",
    "https:/%2e%2e//evil.com",
    "http:/..//evil.com",
    "https:evil.com/x",
  ])("media refuses unsafe URL %j (B659 for the dot-segment inputs)", (url) => {
    expect(linkToHref({ type: "media", url }, ctx)).toBeUndefined()
  })

  test("anchor links strip one leading hash and reject control characters", () => {
    expect(linkToHref({ type: "anchor", anchor: "##pricing" }, ctx)).toBe(
      "##pricing"
    )
    expect(
      linkToHref({ type: "anchor", anchor: "pricing\u0000" }, ctx)
    ).toBeUndefined()
  })

  test("internal rejects malformed paths while keeping localized page paths", () => {
    expect(
      linkToHref(
        { type: "internal", pageId: "bad" as Id<"pages"> },
        { ...ctx, pagePaths: { bad: "javascript:alert(1)" } }
      )
    ).toBeUndefined()
    expect(
      linkToHref(
        { type: "internal", pageId: "bad" as Id<"pages"> },
        { ...ctx, pagePaths: { bad: "//attacker.example/path" } }
      )
    ).toBeUndefined()
  })
})

describe("collectPageIds", () => {
  test("walks structured button-link fields", () => {
    const blocks = [
      {
        id: "1",
        type: "hero",
        enabled: true,
        primary: { title: "x" },
        items: [
          {
            label: "A",
            link: { type: "internal", pageId: "p1" as Id<"pages"> },
            enabled: true,
          },
          {
            label: "B",
            link: { type: "internal", pageId: "p2" as Id<"pages"> },
            enabled: true,
          },
          {
            label: "C",
            link: { type: "external", url: "https://x" },
            enabled: true,
          },
        ],
      },
    ] as unknown as Block[]
    expect(collectPageIds(blocks).sort()).toEqual(["p1", "p2"])
  })

  test("walks hero subtitle link marks with pageId in PM-JSON", () => {
    const richText = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Read more",
              marks: [
                {
                  type: "link",
                  attrs: { href: "/cached", pageId: "p2" },
                },
              ],
            },
          ],
        },
      ],
    })
    const blocks = [
      {
        id: "rt1",
        type: "hero",
        enabled: true,
        primary: { title: "x", subtitle: richText },
        items: [],
      },
    ] as unknown as Block[]
    expect(collectPageIds(blocks)).toEqual(["p2"])
  })

  test("dedupes ids found across button items and rich text", () => {
    const richText = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "x",
              marks: [{ type: "link", attrs: { pageId: "p1" } }],
            },
          ],
        },
      ],
    })
    const blocks = [
      {
        id: "1",
        type: "hero",
        enabled: true,
        primary: { title: "x", subtitle: richText },
        items: [
          {
            label: "A",
            link: { type: "internal", pageId: "p1" as Id<"pages"> },
            enabled: true,
          },
        ],
      },
    ] as unknown as Block[]
    expect(collectPageIds(blocks)).toEqual(["p1"])
  })

  test("non-JSON strings are ignored", () => {
    const blocks = [
      {
        id: "1",
        type: "hero",
        enabled: true,
        primary: { title: "x", subtitle: "<p>legacy html</p>" },
        items: [],
      },
    ] as unknown as Block[]
    expect(collectPageIds(blocks)).toEqual([])
  })
})

const contextQueries = vi.hoisted(() => ({
  fetchQuery: vi.fn(),
  fetchAuthQuery: vi.fn(),
  cachedCmsRead: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: contextQueries.fetchAuthQuery,
}))
vi.mock("convex/nextjs", () => ({ fetchQuery: contextQueries.fetchQuery }))
vi.mock("@/lib/cms/cache", () => ({
  cachedCmsRead: contextQueries.cachedCmsRead,
  CMS_TAGS: { pages: "pages" },
}))

describe("presentation locale render context", () => {
  test.each([true, false])(
    "keeps English content queries with French presentation (preview=%s)", blockProfile([]),
    async (isPreview) => {
      contextQueries.fetchQuery.mockReset()
      contextQueries.fetchAuthQuery.mockReset()
      contextQueries.cachedCmsRead
        .mockReset()
        .mockImplementation((run: () => unknown) => run())
      const paths = { target: "/english-target" }
      const cards = {
        related: {
          pageId: "related",
          pageType: "page",
          title: "Owner related title",
        },
      }
      contextQueries.fetchQuery.mockImplementation(async (reference) =>
        getFunctionName(reference).endsWith("getLocalizedPathsByIds")
          ? paths
          : cards
      )
      contextQueries.fetchAuthQuery.mockImplementation(
        contextQueries.fetchQuery
      )
      // The shipped block catalogue currently has no relation field. A temporary
      // real descriptor exercises collection and both query branches without
      // replacing collectRelationIds; the production registry is restored below.
      const registry = blockDefs as {
        -readonly [Key in keyof typeof blockDefs]: (typeof blockDefs)[Key]
      }
      const original = registry["hero"]
      registry["hero"] = {
        ...original,
        primary: group({ related: relation({ pageTypes: ["page"] }) }),
      } as unknown as typeof original
      try {
        const options = {
          blocks: [
            {
              id: "context",
              type: "hero",
              enabled: true,
              primary: { related: { pageId: "related" } },
              items: [{ link: { type: "internal", pageId: "target" } }],
            },
          ] as unknown as Block[],
          renderLocale: "en",
          presentationLocale: "fr",
          defaultLocale: "en",
          isPreview,
          languageVersion: 7,
        }
        const result = await buildBlockRenderContext({ ...options, publicPath: "/contact" })
        expect(result.locale).toBe("en")
        expect(result.defaultLocale).toBe("en")
        expect(result.languageVersion).toBe(7)
        // Merged from the read groups (VISITOR-LIMITS): equal, not the same object.
        expect(result.pagePaths).toEqual(paths)
        expect(result.relationCards).toEqual(cards)
        expect(
          linkToHref(
            { type: "internal", pageId: "target" as Id<"pages"> },
            result
          )
        ).toBe("/english-target")
        expect(
          (isPreview
            ? contextQueries.fetchAuthQuery
            : contextQueries.fetchQuery
          ).mock.calls.map(([reference, args]) => [
            getFunctionName(reference),
            args,
          ])
        ).toEqual([
          [
            "cms/pages:getLocalizedPathsByIds",
            { ids: ["target"], locale: "en", languageVersion: 7 },
          ],
          [
            isPreview
              ? "cms/pages:getRelationCardsByIds"
              : "cms/pages:getPublicRelationCardsByIds",
            isPreview
              ? { ids: ["related"], locale: "en", includeDrafts: true }
              : { ids: ["related"], locale: "en", languageVersion: 7 },
          ],
        ])
        expect(
          contextQueries.cachedCmsRead.mock.calls.map((call) => call[1])
        ).toEqual(
          isPreview
            ? []
            : [
                ["cms-link-paths", "en", "7", "target"],
                ["cms-relation-cards", "en", "7", "related"],
              ]
        )
        expect(result.presentationLocale).toBe("fr")
      } finally {
        registry["hero"] = original
      }
    }
  )
  test("defaults presentation to the content locale for legacy context callers", async () => {
    const result = await buildBlockRenderContext({
      blocks: [],
      renderLocale: "en",
      defaultLocale: "en",
      isPreview: false,
      publicPath: "/contact",
      languageVersion: 7,
    })
    expect(result.locale).toBe("en")
    expect(result.presentationLocale).toBe("en")
  })
})

test("no-reference preview context does not invoke authenticated queries", async () => {
  contextQueries.fetchAuthQuery.mockClear()
  await buildBlockRenderContext({
    blocks: [],
    renderLocale: "en",
    defaultLocale: "en",
    isPreview: true,
    languageVersion: 7,
  })
  expect(contextQueries.fetchAuthQuery).not.toHaveBeenCalled()
})

test.each(["external", "media", "anchor"] as const)("review2 case 2: %s completeness matches the public resolver", type => {
  for (const value of ["", " ", "#", "pricing", "/contact", "https://owner.test/file.pdf", "//evil.test", "javascript:alert(1)", " /contact", "https:evil.test"]) {
    const destination = { type, url: value, anchor: value }
    expect(isPrimitiveValueEmpty(link(), destination), `${type}: ${JSON.stringify(value)}`).toBe(!linkToHref(destination, ctx))
  }
})
