import { expectLegacyPanel as legacyPanel } from "@/test-utils/menu-panel"
import { describe, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { localizeCanonicalNav } from "@/convex/lib/menu/canonical"
import { mapCanonicalMenuTargets, panelBlocks, type NavItem, type Target } from "@/convex/lib/menu"
import { convexTest } from "@/convexTestWithExplicitAdmin"
import schema from "@/convex/schema"
import { api } from "@/convex/_generated/api"
import { EMPTY_SENTENCE } from "@/convex/lib/blocks/primitives"
import { fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import {
  mergeLocale,
  projectLocale,
  replaceDefaultLocale,
  withAuthoredAlt,
} from "./locale-projection"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { fixtureTicksDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [fixtureTicksDef.type]: fixtureTicksDef } })
})

const pageId = "page_target" as Id<"pages">

function canonicalNav(): NavItem[] {
  return [
    {
      id: "services",
      label: { en: "Services", fr: "Services FR" },
      target: { type: "internal", pageId },
      panel: {
        columns: 1,
        sections: [
          {
            id: "featured",
            kind: "featured",
            image: {
              url: "https://example.com/feature.jpg",
              alt: { en: "Feature", fr: "" },
            },
            heading: { en: "Featured" },
            description: { en: "Read more", fr: "En savoir plus" },
            target: { type: "internal", pageId },
          },
        ],
      },
    },
  ]
}

function dynamicNav(): NavItem[] {
  return [
    {
      id: "content",
      label: { en: "Content", fr: "Contenu" },
      panel: {
        columns: 1,
        sections: [
          {
            id: "recent",
            kind: "dynamicList",
            heading: { en: "Recent", fr: "Récent" },
            source: { pageType: "page", limit: 4 },
            seeAll: {
              label: { en: "See all", fr: "Tout voir" },
              target: { type: "internal", pageId },
            },
          },
        ],
      },
    },
  ]
}

describe("canonical menu locale projection", () => {
  test("projects only authored secondary-language text and preserves an intentional empty image alt", () => {
    const projected = projectLocale(canonicalNav(), "fr", "en")

    expect(projected[0]?.label).toBe("Services FR")
    const section = legacyPanel(projected[0]?.panel).sections[0]
    expect(section?.kind).toBe("featured")
    if (section?.kind !== "featured") throw new Error("Expected featured section")
    expect(section.heading).toBe("")
    expect(section.description).toBe("En savoir plus")
    expect(section.image!.alt).toBe("")
  })

  test("keeps missing secondary-language text empty with a Dutch default", () => {
    const projected = projectLocale(
      [
        {
          id: "services",
          label: { nl: "Diensten" },
          panel: {
            columns: 1,
            sections: [
              {
                id: "featured",
                kind: "featured",
                image: {
                  url: "https://example.com/feature.jpg",
                  alt: { nl: "Omslag" },
                },
                heading: { nl: "Uitgelicht" },
                target: { type: "internal", pageId },
              },
            ],
          },
        },
      ],
      "fr",
      "nl"
    )

    expect(projected[0]?.label).toBe("")
    const section = legacyPanel(projected[0]?.panel).sections[0]
    expect(section?.kind).toBe("featured")
    if (section?.kind !== "featured") throw new Error("Expected featured section")
    expect(section.heading).toBe("")
    expect(section.image!.alt).toBe("")
  })

  test("merges one locale's text leaves without changing shared fields or other locale bags", () => {
    const original = canonicalNav()
    const edited = projectLocale(original, "fr", "en")
    edited[0]!.label = "Nos services"
    const editedSection = legacyPanel(edited[0]!.panel!).sections[0]!
    if (editedSection.kind !== "featured") {
      throw new Error("Expected featured section")
    }
    editedSection.heading = "À la une"
    editedSection.description = "Découvrir"
    editedSection.image!.alt = "Présentation"

    const merged = mergeLocale(original, "fr", edited)
    const section = legacyPanel(merged[0]!.panel!).sections[0]!
    if (section.kind !== "featured") throw new Error("Expected featured section")

    expect(merged[0]!.label).toEqual({
      en: "Services",
      fr: "Nos services",
    })
    expect(merged[0]!.target).toEqual(original[0]!.target)
    expect(section.heading).toEqual({ en: "Featured", fr: "À la une" })
    expect(section.description).toEqual({
      en: "Read more",
      fr: "Découvrir",
    })
    expect(section.image).toEqual({
      url: "https://example.com/feature.jpg",
      alt: { en: "Feature", fr: "Présentation" },
    })
  })

  test("omits cleared secondary-language text and preserves authored empty alt", () => {
    const original: NavItem[] = [
      {
        id: "services",
        label: { nl: "Diensten", fr: "Services" },
        panel: {
          columns: 1,
          sections: [
            {
              id: "featured",
              kind: "featured",
              image: {
                url: "https://example.com/feature.jpg",
                alt: { nl: "Omslag", fr: "Image principale" },
              },
              heading: { nl: "Uitgelicht", fr: "À la une" },
              description: { nl: "Lees meer", fr: "En savoir plus" },
              target: { type: "internal", pageId },
            },
          ],
        },
      },
    ]
    const edited = projectLocale(original, "fr", "nl")
    edited[0]!.label = ""
    const editedSection = legacyPanel(edited[0]!.panel!).sections[0]!
    if (editedSection.kind !== "featured") {
      throw new Error("Expected featured section")
    }
    editedSection.heading = ""
    editedSection.description = ""
    editedSection.image!.alt = ""

    const merged = mergeLocale(original, "fr", edited)
    const section = legacyPanel(merged[0]!.panel!).sections[0]!
    if (section.kind !== "featured") throw new Error("Expected featured section")

    expect(merged[0]!.label).toEqual({ nl: "Diensten" })
    expect(section.heading).toEqual({ nl: "Uitgelicht" })
    expect(section.description).toEqual({ nl: "Lees meer" })
    expect(section.image!.alt).toEqual({ nl: "Omslag", fr: "" })
  })

  test("accepts default-locale structure changes while preserving matching translations by stable ID", () => {
    const original = canonicalNav()
    const edited = projectLocale(original, "en", "en")
    edited[0]!.target = {
      type: "external",
      url: "https://example.com/services",
    }
    const featured = legacyPanel(edited[0]!.panel!).sections[0]!
    if (featured.kind !== "featured") throw new Error("Expected featured section")
    featured.heading = "New feature"
    featured.image = {
      url: "https://example.com/new-feature.jpg",
      alt: "New image",
    }
    legacyPanel(edited[0]!.panel!).sections.push({
      id: "new-group",
      kind: "linkGroup",
      heading: "Explore",
      links: [
        {
          id: "new-link",
          label: "Contact",
          target: { type: "internal", pageId },
        },
      ],
    })

    const replaced = replaceDefaultLocale(original, "en", edited)
    const replacedFeatured = legacyPanel(replaced[0]!.panel!).sections[0]!
    if (replacedFeatured.kind !== "featured") {
      throw new Error("Expected featured section")
    }
    const added = legacyPanel(replaced[0]!.panel!).sections[1]!
    if (added.kind !== "linkGroup") throw new Error("Expected link group")

    expect(replaced[0]!.target).toEqual(edited[0]!.target)
    expect(replacedFeatured.heading).toEqual({
      en: "New feature",
    })
    expect(replacedFeatured.image).toEqual({
      url: "https://example.com/new-feature.jpg",
      alt: { en: "New image", fr: "" },
    })
    expect(added.heading).toEqual({ en: "Explore" })
    expect(added.links[0]!.label).toEqual({ en: "Contact" })
  })

  test("round-trips dynamic-list text while preserving its source and see-all target", () => {
    const original = dynamicNav()
    const edited = projectLocale(original, "fr", "en")
    const section = legacyPanel(edited[0]!.panel!).sections[0]!
    if (section.kind !== "dynamicList") throw new Error("Expected dynamic list")
    expect(section).toMatchObject({
      heading: "Récent",
      source: { pageType: "page", limit: 4 },
      seeAll: { label: "Tout voir", target: { type: "internal", pageId } },
    })
    section.heading = "Dernières publications"
    section.seeAll!.label = "Toutes les publications"

    const merged = mergeLocale(original, "fr", edited)
    const mergedSection = legacyPanel(merged[0]!.panel!).sections[0]!
    if (mergedSection.kind !== "dynamicList") {
      throw new Error("Expected dynamic list")
    }
    expect(mergedSection.heading).toEqual({
      en: "Recent",
      fr: "Dernières publications",
    })
    expect(mergedSection.seeAll?.label).toEqual({
      en: "See all",
      fr: "Toutes les publications",
    })
    expect(mergedSection.source).toEqual({ pageType: "page", limit: 4 })
    expect(mergedSection.seeAll?.target).toEqual({ type: "internal", pageId })
  })
})

for (const region of ["main", "footer"] as const) {
  test.each(["existing-empty", "copy-empty", "missing", "cleared", "typed-cleared"] as const)(
    `decorative_alt_survives_secondary_save_and_copy: ${region} %s`,
    (mode) => {
      const nav = canonicalNav()
      const section = legacyPanel(nav[0]!.panel!).sections[0]!
      if (section.kind !== "featured") throw new Error("Expected featured")
      nav[0]!.label = { fr: "Services", en: "Services EN" }
      section.heading = { fr: "Titre", en: "Heading" }
      section.image!.alt = {
        fr: "",
        ...(mode === "existing-empty"
          ? { en: "" }
          : mode === "cleared"
            ? { en: "Authored" }
            : {}),
      }
      if (region === "footer") {
        legacyPanel(nav[0]!.panel!).sections = []
        nav[0]!.panel!.footer = { sections: [section] }
      }
      const projection = projectLocale(
        nav,
        "en",
        "fr",
        mode === "copy-empty" ? "fr" : "en"
      )
      const edited =
        region === "main"
          ? legacyPanel(projection[0]!.panel!).sections[0]!
          : projection[0]!.panel!.footer!.sections[0]!
      if (edited.kind !== "featured") throw new Error("Expected featured")
      if (mode === "cleared") edited.image!.alt = ""
      if (mode === "typed-cleared") {
        const typed = withAuthoredAlt(edited, "Authored before first save")
        const cleared = withAuthoredAlt({ ...typed }, "")
        Object.assign(edited, { ...cleared, heading: edited.heading })
      }
      projection[0]!.label = "Unrelated edit"
      const merged = mergeLocale(nav, "en", projection)
      const first =
        region === "main"
          ? legacyPanel(merged[0]!.panel!).sections[0]!
          : merged[0]!.panel!.footer!.sections[0]!
      if (first.kind !== "featured") throw new Error("Expected featured")
      expect(Object.hasOwn(first.image!.alt, "en")).toBe(mode !== "missing")
      expect(first.image!.alt.fr).toBe("")
      if (mode !== "missing") expect(first.image!.alt.en).toBe("")
      // Model persistence: editor metadata must not leak to the canonical tree.
      const reloaded: NavItem[] = JSON.parse(JSON.stringify(merged))
      const again = mergeLocale(
        reloaded,
        "en",
        projectLocale(reloaded, "en", "fr")
      )
      expect(again).toEqual(reloaded)
      const publicNav = localizeCanonicalNav(again, "en")
      const sections =
        region === "main"
          ? legacyPanel(publicNav[0]!.panel!).sections
          : publicNav[0]!.panel!.footer!.sections
      expect(sections).toHaveLength(mode === "missing" ? 0 : 1)
      if (mode !== "missing")
        expect(sections?.[0]).toMatchObject({ image: { alt: "" } })
    }
  )
}

test.each(["en", "nl"])("projects absent default %s as blank and never manufactures its alt", (locale) => {
  const original = canonicalNav()
  original[0]!.label = { fr: "Services FR" }
  const section = legacyPanel(original[0]!.panel!).sections[0]!
  if (section.kind !== "featured") throw new Error("Expected featured")
  section.heading = { fr: "À la une" }
  section.image!.alt = { fr: "" }
  const edited = projectLocale(original, locale, locale)
  expect(edited[0]!.label).toBe("")
  const next = replaceDefaultLocale(original, locale, edited)
  expect(next[0]!.label).toEqual({ fr: "Services FR" })
  const saved = legacyPanel(next[0]!.panel!).sections[0]!
  if (saved.kind !== "featured") throw new Error("Expected featured")
  expect(saved.image!.alt).toEqual({ fr: "" })
})

test("blank default optional text stays absent while other-locale optional text survives", () => {
  const original = dynamicNav()
  const draft = projectLocale(original, "en", "en")
  legacyPanel(draft[0]!.panel!).sections[0]!.heading = "  "
  const result = replaceDefaultLocale(original, "en", draft)
  expect(legacyPanel(result[0]!.panel!).sections[0]!.heading).toEqual({ fr: "Récent" })
  const section = legacyPanel(result[0]!.panel!).sections[0]!
  delete section.heading
  const nextDraft = projectLocale(result, "en", "en")
  legacyPanel(nextDraft[0]!.panel!).sections[0]!.heading = ""
  expect(legacyPanel(replaceDefaultLocale(result, "en", nextDraft)[0]!.panel!).sections[0]).not.toHaveProperty("heading")
})

describe("external address locale projection", () => {
  function addresses(): NavItem[] {
    const target = { type: "external" as const, url: "https://partner.example.com/help", localizedUrls: { fr: "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" } }
    return [{ id: "partner", label: { en: "Partner", fr: "Partenaire" }, target, panel: {
      layout: "columns", columns: [{ id: "column", sections: [
        { id: "group", kind: "linkGroup", links: [{ id: "link", label: { en: "Link", fr: "Lien" }, target }] },
        { id: "feature", kind: "featured", heading: { en: "Feature" }, link: { label: { en: "Open" }, target } },
        { id: "recent", kind: "dynamicList", source: { pageType: "page", limit: 3 }, seeAll: { label: { en: "All" }, target } },
      ] }], footer: { sections: [{ id: "footer", kind: "featured", heading: { en: "Footer" }, link: { label: { en: "Open" }, target } }] },
    } }]
  }

  test.each(["main", "footer"] as const)("Copy from EN keeps a decorative image in the public French %s while French and Dutch addresses survive", async (region) => {
    const canonical = addresses()
    const panel = canonical[0]!.panel
    if (!panel || !("layout" in panel)) throw new Error("Expected column panel")
    const section = region === "main" ? panel.columns[0]!.sections[1]! : panel.footer!.sections[0]!
    if (section.kind !== "featured") throw new Error("Expected featured section")
    section.image = { url: "https://example.com/decorative.jpg", alt: { en: "" } }
    const copied = projectLocale(canonical, "fr", "en", "en")
    expect(copied[0]!.label).toBe("Partner")
    const merged = mergeLocale(canonical, "fr", copied)
    let checked = 0
    mapCanonicalMenuTargets(merged, (target) => {
      expect(target).toMatchObject({ localizedUrls: { fr: "https://partner.example.com/aide", nl: "https://partner.example.com/hulp" } })
      checked += 1
      return target
    })
    expect(checked).toBe(5)
    const reloaded: NavItem[] = JSON.parse(JSON.stringify(merged))
    const savedPanel = reloaded[0]!.panel
    if (!savedPanel || !("layout" in savedPanel)) throw new Error("Expected column panel")
    const savedSection = region === "main" ? savedPanel.columns[0]!.sections[1]! : savedPanel.footer!.sections[0]!
    expect(savedSection).toMatchObject({ image: { alt: { en: "", fr: "" } } })
    expect(localizeCanonicalNav(reloaded, "fr")[0]!.target).toMatchObject({ localizedUrls: { fr: "https://partner.example.com/aide" } })
    expect(projectLocale(reloaded, "fr", "en")[0]!.target).toMatchObject({ localizedUrls: { fr: "https://partner.example.com/aide" } })
    // Exercise registered persistence and the signed-out public link resolver.
    const identity = { subject: "menu-copy-owner", tokenIdentifier: "menu-copy-owner" }
    const t = convexTest({ schema, modules: import.meta.glob("../../../convex/**/*.ts"), ownerIdentity: identity })
    const owner = t.withIdentity(identity)
    await owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Copy addresses", timezone: "UTC", defaultLocale: "en" })
    const changes = [{ moduleId: "multilingual", enabled: true }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
    const { commandTokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
    await owner.mutation(api.cms.multilingual.addSiteLanguage, {
      locale: "fr", expectedSettingsUpdatedAt: commandTokens.settingsUpdatedAt!,
      expectedModuleConfigurationVersion: commandTokens.moduleConfigurationVersion,
      expectedAuthorityVersion: commandTokens.authorityVersion,
    })
    // Visitors can open French once its home page is published.
    const { homePageId } = await owner.query(api.cms.settings.getSiteConfig, {})
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: homePageId!, locale: "fr", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1, expectedPublicGeneration: 0,
      expectedReleaseGeneration: 0, expectedLifecycleGeneration: 1,
    })
    await t.run((ctx) => ctx.db.insert("menus", { slug: "primary", nav: canonical, updatedAt: 1 }))
    const stored = await owner.query(api.cms.menus.getCanonical, { slug: "primary" })
    await owner.mutation(api.cms.menus.saveCanonical, { slug: "primary", locale: "fr", nav: reloaded, expectedUpdatedAt: stored!.updatedAt })
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    const publicMenu = await t.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale: "fr", languageVersion })
    expect(publicMenu!.nav[0]!.target).toMatchObject({ url: "https://partner.example.com/aide" })
    const publicPanel = publicMenu!.nav[0]!.panel
    if (!publicPanel || !("layout" in publicPanel)) throw new Error("Expected public column panel")
    const publicSections = region === "main" ? publicPanel.columns[0]!.sections : publicPanel.footer!.sections
    expect(publicSections).toContainEqual(expect.objectContaining({
      id: section.id, heading: region === "main" ? "Feature" : "Footer",
      image: expect.objectContaining({ alt: "" }),
      link: expect.objectContaining({ target: expect.objectContaining({ url: "https://partner.example.com/aide" }) }),
    }))
  })

  test.each([false, true])("default switch ignores and strips FR overrides (keep Dutch: %s)", (keepDutch) => {
    const original = addresses()
    const originalPanel = original[0]!.panel
    if (!originalPanel || !("layout" in originalPanel)) throw new Error("Expected column panel")
    originalPanel.footer!.sections.push({
      id: "legacy-feature", kind: "featured", heading: { en: "Feature", fr: "À la une" },
      target: original[0]!.target,
    })
    const canonical = mapCanonicalMenuTargets(original, (target) => {
      if (target.type !== "external" || keepDutch) return target
      return { ...target, localizedUrls: { fr: "https://partner.example.com/aide" } }
    })
    const draft = projectLocale(canonical, "fr", "fr")
    const panel = draft[0]!.panel
    if (!panel || !("layout" in panel)) throw new Error("Expected column panel")
    const sections = [...panel.columns.flatMap((column) => column.sections), ...(panel.footer?.sections ?? [])]
    const targets = [draft[0]!.target, ...sections.flatMap((section): (Target | undefined)[] => {
      if (section.kind === "linkGroup") return section.links.map((link) => link.target)
      if (section.kind === "dynamicList") return [section.seeAll?.target]
      return [section.link?.target ?? section.target]
    })]
    expect(targets).toHaveLength(6)
    for (const target of targets) {
      if (target?.type !== "external") throw new Error("Expected external target")
      expect(target.localizedUrls).toEqual({})
      expect(target.url).toBe("https://partner.example.com/help")
      target.url = "https://partner.example.com/nouvelle-aide"
    }
    let checked = 0
    mapCanonicalMenuTargets(replaceDefaultLocale(canonical, "fr", draft), (target) => {
      expect(target).toEqual({
        type: "external", url: "https://partner.example.com/nouvelle-aide",
        ...(keepDutch ? { localizedUrls: { nl: "https://partner.example.com/hulp" } } : {}),
      })
      checked += 1
      return target
    })
    expect(checked).toBe(6)
  })

  test("French edits reach every nested target and preserve other-language addresses", () => {
    const canonical = addresses()
    const draft = projectLocale(canonical, "fr", "en")
    const panel = draft[0]!.panel
    if (!panel || !("layout" in panel)) throw new Error("Expected column panel")
    const sections = [...panel.columns.flatMap((column) => column.sections), ...(panel.footer?.sections ?? [])]
    const targets = [draft[0]!.target, ...sections.flatMap((section): (Target | undefined)[] => {
      if (section.kind === "linkGroup") return section.links.map((link) => link.target)
      if (section.kind === "dynamicList") return [section.seeAll?.target]
      return [section.link?.target ?? section.target]
    })]
    expect(targets).toHaveLength(5)
    for (const target of targets) {
      if (target?.type !== "external") throw new Error("Expected external target")
      expect(target.localizedUrls).toEqual({ fr: "https://partner.example.com/aide" })
      target.localizedUrls = { fr: "https://partner.example.com/fr-new" }
    }
    const merged = mergeLocale(canonical, "fr", draft)
    mapCanonicalMenuTargets(merged, (target) => {
      expect(target).toMatchObject({ localizedUrls: { fr: "https://partner.example.com/fr-new", nl: "https://partner.example.com/hulp" } })
      return target
    })
    expect(replaceDefaultLocale(merged, "en", projectLocale(merged, "en", "en"))).toEqual(merged)
  })

  test("FR round trip scopes every nested override and EN keeps all other languages", () => {
    const canonical = addresses()
    const draft = projectLocale(canonical, "fr", "en")
    const target = draft[0]!.target
    expect(target).toEqual({ type: "external", url: "https://partner.example.com/help", localizedUrls: { fr: "https://partner.example.com/aide" } })
    if (target?.type !== "external") throw new Error("Expected external target")
    target.localizedUrls = { fr: "https://partner.example.com/fr-new" }
    const merged = mergeLocale(canonical, "fr", draft)
    expect(merged[0]!.target).toEqual({ type: "external", url: "https://partner.example.com/help", localizedUrls: { fr: "https://partner.example.com/fr-new", nl: "https://partner.example.com/hulp" } })
    expect(merged[0]!.panel).toEqual(canonical[0]!.panel)
    const english = projectLocale(merged, "en", "en")
    english[0]!.target = { type: "external", url: "https://partner.example.com/new" }
    const replaced = replaceDefaultLocale(merged, "en", english)
    expect(replaced[0]!.target).toEqual({ type: "external", url: "https://partner.example.com/new", localizedUrls: { fr: "https://partner.example.com/fr-new", nl: "https://partner.example.com/hulp" } })
    expect(replaced[0]!.panel).toEqual(merged[0]!.panel)
  })

  test("clearing the French address removes it and keeps Dutch", () => {
    const canonical = addresses()
    const draft = projectLocale(canonical, "fr", "en")
    const target = draft[0]!.target
    if (target?.type !== "external") throw new Error("Expected external target")
    target.localizedUrls = { fr: "" }
    expect(mergeLocale(canonical, "fr", draft)[0]!.target).toEqual({ type: "external", url: "https://partner.example.com/help", localizedUrls: { nl: "https://partner.example.com/hulp" } })
  })

  test.each(["url", "type"])("locale projection refuses a shared %s change", (change) => {
    const canonical = addresses()
    const draft = projectLocale(canonical, "fr", "en")
    draft[0]!.target = change === "url" ? { type: "external", url: "https://other.example.com" } : { type: "placeholder" }
    expect(() => mergeLocale(canonical, "fr", draft)).toThrow(/shared structure or targets/)
  })
})

test("D2 reorder, copy, translate and remove preserve shared fields by ID at both levels", () => {
  const art = { icon: { storageId: "leaf" as Id<"_storage"> }, iconPlacement: "right" as const }
  const group: import("@/convex/lib/menu").PanelSection = { kind: "linkGroup", id: "group", links: [
    { id: "one", label: { en: "One", fr: "Un" }, target: { type: "internal" as const, pageId }, ...art },
    { id: "two", label: { en: "Two" }, target: { type: "internal" as const, pageId } },
  ] }
  const nav: NavItem[] = [{ ...canonicalNav()[0], icon: "Home", panel: { columns: 1, sections: [group] } },
    { id: "other", label: { en: "More" }, ...art }]
  const en = projectLocale(nav, "en", "en").reverse()
  const section = legacyPanel(en[1].panel!).sections[0]
  if (section.kind !== "linkGroup") throw Error("missing group")
  section.links.reverse()
  const next = replaceDefaultLocale(nav, "en", en)
  expect(next[0]).toMatchObject(art)
  expect(next[1]).toMatchObject({ icon: "Home", panel: { sections: [{ links: [{ id: "two" }, { id: "one", label: { fr: "Un" }, ...art }] }] } })
  const copy = projectLocale(next, "fr", "en", "en")
  expect(mergeLocale(next, "fr", copy)[0]).toMatchObject({ ...art, label: { fr: "More" } })
  const links = legacyPanel(copy[1].panel!).sections[0]
  if (links.kind !== "linkGroup") throw Error("missing links")
  for (const row of [copy[0], links.links[1]]) {
    for (const change of [{ icon: "Mail" }, { iconPlacement: "left" }]) {
      Object.assign(row, change)
      expect(() => mergeLocale(next, "fr", copy)).toThrow(/shared/)
      Object.assign(row, art)
    }
  }
  for (const row of [en[0], section.links[1]]) {
    delete row.icon
    delete row.iconPlacement
  }
  const removed = replaceDefaultLocale(next, "en", en)
  const result = legacyPanel(removed[1].panel!).sections[0]
  if (result.kind !== "linkGroup") throw Error("missing group")
  for (const row of [removed[0], result.links[1]]) {
    expect(row).not.toHaveProperty("icon")
    expect(row).not.toHaveProperty("iconPlacement")
  }
})

test("a copy brings each block as it is, without the sentence of a consent, and never takes the sentence that this language has", () => {
  const ticks = (id: string, termsLabel: string, newsLabel = "News") => ({ id, type: fixtureTicksDef.type, enabled: true, primary: { newsLabel, termsLabel, sendText: "Send" } })
  const plain = { id: "text", type: "rich-text", enabled: true, tokenOverrides: { primary: "#123456" }, primary: { body: "" }, unknown: [1] }
  const english = [ticks("a", sentenceOf("I agree")), plain, ticks("b", sentenceOf("I accept"))], french = sentenceOf("J’accepte"), rules = sentenceOf("J’accepte le règlement")
  const copied = (fr?: typeof english) => {
    const nav = [{ id: "quote", label: { en: "Quote" }, panel: { columns: 1, sections: [], blocks: { en: english, ...(fr && { fr }) } } }] as NavItem[]
    return panelBlocks(projectLocale(nav, "fr", "en", "en")[0]!.panel)
  }
  expect(copied()).toEqual([ticks("a", EMPTY_SENTENCE), plain, ticks("b", EMPTY_SENTENCE)])
  // In a menu a copy has the identifier of its block; the order here may be another one.
  expect(copied([ticks("b", rules, "Nouvelles"), ticks("a", french)])).toEqual([ticks("a", french), plain, ticks("b", rules)])
  // A block that was made in French is no copy, and its sentence goes with it.
  expect(copied([ticks("own", french)])).toEqual([ticks("a", EMPTY_SENTENCE), plain, ticks("b", EMPTY_SENTENCE)])
})
