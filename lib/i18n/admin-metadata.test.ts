import { blockProfileAny, blockProfile } from "@/test-utils/block-profile"
import { createTranslator } from "next-intl"
import { expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import {
  adminFieldMetadata,
  adminBlockMetadata,
  adminBlockGroupLabel,
  adminEmailProvider,
} from "./admin-metadata"
import {
  INSTALLED_BLOCK_TYPES,
  blockDefs,
  button,
  readBlockDefinition,
  text,
  type Primitive,
} from "@/convex/lib/blocks"
import { walkDef } from "@/convex/lib/blocks/walk"
import { BLOCK_METADATA, readBlockMetadata } from "@/lib/blocks/builder"
import { FIXTURE_OFFER_TYPE, fixtureOfferDef } from "@/test-utils/fixture-blocks"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { "fixture-offer": ALL_FIXTURE_BLOCK_DEFS["fixture-offer"]! } })
})
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/fixture-blocks")).withFixtureNames(await importOriginal()))

// A block that the site owner made has the names that the site owner wrote, in one language.
const BUNDLED = INSTALLED_BLOCK_TYPES.filter((type) => (BLOCK_METADATA as Partial<Record<string, { origin: string }>>)[type]?.origin === "system")
const t = createTranslator({
  locale: "fr",
  messages: fr,
  namespace: "metadata",
})
test.skipIf(BUNDLED.length === 0).each(BUNDLED)(
  "current bundled %s metadata translates without replacing technical identity", blockProfileAny(BUNDLED),
  (type) => {
    const original = BLOCK_METADATA[type as keyof typeof BLOCK_METADATA]!
    const localized = adminBlockMetadata(type, "fr")!
    expect(localized.label).not.toBe(original.label)
    expect(localized.description).not.toBe(original.description)
    expect(localized.icon).toBe(original.icon)
    expect(localized.group).toBe(original.group)
    expect(original.label).not.toBe(localized.label)
  }
)
test("owner metadata and custom copy on a bundled identity stay intact", () => {
  const meta = {
    ...readBlockMetadata(FIXTURE_OFFER_TYPE)!,
    origin: "user" as const,
    label: "My offer",
    description: "Owner copy",
  }
  expect(adminBlockMetadata(FIXTURE_OFFER_TYPE, "fr", meta)).toBe(meta)
  expect(
    adminBlockMetadata(FIXTURE_OFFER_TYPE, "fr", { ...meta, origin: "system" })
  ).toEqual({ ...meta, origin: "system" })
  expect(adminBlockGroupLabel("heroes", "Heroes", t)).toBe("Bannières")
})
test("bundled field hints translate and owner primitives with identical keys remain intact", () => {
  const custom = text({ placeholder: "Full name" })
  expect(adminFieldMetadata(custom, "name", t, "fr")).toEqual({
    label: "Name",
    def: custom,
  })
  const hinted = text({ placeholder: "Join our remote team" })
  expect(
    adminFieldMetadata(hinted, "linkLabel", t, "fr", { blockType: FIXTURE_OFFER_TYPE, path: "primary.linkLabel" })
  ).toMatchObject({
    label: "Nom du lien",
    def: { config: { placeholder: "Rejoignez notre équipe à distance" } },
  })
})
test("block and field labels follow the admin locale, not the translator's messages", () => {
  const english = createTranslator({ locale: "en", messages: en, namespace: "metadata" })
  expect(adminBlockMetadata(FIXTURE_OFFER_TYPE, "fr")?.label).toBe("Offre")
  expect(adminBlockMetadata(FIXTURE_OFFER_TYPE, "en")?.label).toBe("Offer")
  expect(
    adminFieldMetadata(fixtureOfferDef.primary.config.fields.linkLabel, "linkLabel", english, "fr", {
      blockType: FIXTURE_OFFER_TYPE,
      path: "primary.linkLabel",
    }).label
  ).toBe("Nom du lien")
  // Any locale other than "fr" reads the English labels.
  expect(adminBlockMetadata(FIXTURE_OFFER_TYPE, "de")?.label).toBe("Offer")
})
test("the Hero has its French names", blockProfile(["hero"]), () => {
  expect(adminBlockMetadata("hero", "fr")?.label).toBe("Bannière")
  expect(adminBlockMetadata("hero", "de")?.label).toBe("Hero")
  const fields = blockDefs["hero"].primary.config.fields as Record<string, Primitive>
  expect(
    adminFieldMetadata(fields.eyebrowLinkLabel, "eyebrowLinkLabel", t, "fr", { blockType: "hero", path: "primary.eyebrowLinkLabel" })
  ).toMatchObject({
    label: "Libellé du lien de surtitre",
    def: { config: { placeholder: "Rejoignez notre équipe à distance" } },
  })
})
test("known provider copy translates while brands and owner provider metadata remain intact", () => {
  expect(
    adminEmailProvider(
      {
        id: "resend",
        label: "Resend",
        description: "Transactional email delivery through Resend.",
      },
      t
    )
  ).toEqual({
    id: "resend",
    label: "Resend",
    description: "Envoi d’e-mails transactionnels avec Resend.",
  })
  expect(
    adminEmailProvider(
      {
        id: "smtp",
        label: "SMTP",
        description: "Send email through your own mail server with SMTP.",
      },
      t
    )
  ).toEqual({
    id: "smtp",
    label: "SMTP",
    description:
      "Envoyez par n’importe quel serveur de messagerie : un compte Gmail, votre hébergeur ou un service d’envoi.",
  })
  expect(
    adminEmailProvider(
      {
        id: "custom",
        label: "Custom provider",
        description:
          "Register a reviewed provider implementation in this application build.",
      },
      t
    )
  ).toEqual({
    id: "custom",
    label: "Autres fournisseurs",
    description:
      "Ajoutez un autre fournisseur avec une petite modification du code.",
  })
  const owner = {
    id: "owner",
    label: "Custom provider",
    description: "Owner description",
  }
  expect(adminEmailProvider(owner, t)).toBe(owner)
  const customized = {
    id: "resend",
    label: "Resend",
    description: "Owner description",
  }
  expect(adminEmailProvider(customized, t)).toBe(customized)
})
test("development caption localization keeps synthetic host/deployment identities and production guard", async () => {
  const { describeDevelopmentInstance } =
    await import("@/components/development-instance-badge")
  const td = createTranslator({
    locale: "fr",
    messages: fr,
    namespace: "development",
  })
  const labels = { caption: td("caption"), unidentified: td("unidentified") }
  expect(
    describeDevelopmentInstance(
      {
        NODE_ENV: "development",
        NEXT_PUBLIC_SITE_URL: "http://example.test:3333",
        CONVEX_DEPLOYMENT: "dev:owner-instance",
      },
      labels
    )
  ).toBe("Développement local · example.test:3333 · owner-instance")
  expect(describeDevelopmentInstance({ NODE_ENV: "development" }, labels)).toBe(
    "Développement local · localhost:3000 · Instance Convex non identifiée"
  )
  expect(
    describeDevelopmentInstance({ NODE_ENV: "production" }, labels)
  ).toBeNull()
})

test.each([
  "cta-band",
  "faq-simple",
  "features-icon-grid",
  "hero-agency",
  "site-search",
])(
  "parked %s has no authoring metadata",
  (type) => expect(adminBlockMetadata(type, "fr")).toBeUndefined()
)

const KEPT_BLOCKS = ["hero", "rich-text", "contact-form"] as const
const frFields: Record<string, string> = fr.metadata.fields
for (const type of KEPT_BLOCKS) test(
  `every ${type} field the editor labels has its definition's French label in the French admin`,
  blockProfile([type]),
  () => {
    const def = readBlockDefinition(type)!
    const fields: { name: string; path: string; def: Primitive }[] = []
    const collect = (root: Primitive, at: string) =>
      walkDef(root, ({ def, path, key }) => {
        // List rows carry no label of their own.
        if (path !== "primary" && !path.endsWith("[]"))
          fields.push({ name: key, path, def })
      }, { path: at })
    collect(def.primary, "primary")
    // Button rows render through ButtonsEditor, which carries its own copy.
    if (def.items && (def.items.config.item as Primitive) !== button)
      collect(def.items, "items")
    expect(fields.length).toBeGreaterThan(0)
    const labels = def.fieldLabels ?? {}
    expect(fields.filter(({ path }) => !labels[path]).map(({ path }) => path)).toEqual([])
    for (const { name, path, def } of fields)
      expect(adminFieldMetadata(def, name, t, "fr", { blockType: type, path }).label).toBe(labels[path]!.fr)
  }
)
test("every English field label has a French label", () => {
  expect(
    Object.keys(en.metadata.fields).filter((key) => !(key in frFields))
  ).toEqual([])
})
const SHIPPED_BLOCKS = [
  "contact-form",
  "hero",
  "rich-text",
] as const
const frBlocks = (type: string) =>
  readBlockDefinition(type)!.labels!.fr
for (const type of [...SHIPPED_BLOCKS, FIXTURE_OFFER_TYPE]) test.each(["system", "user"] as const)(
  `unchanged ${type} copy translates for %s origin`,
  blockProfile(type === FIXTURE_OFFER_TYPE ? [] : [type]),
  (origin) => {
    const localized = adminBlockMetadata(type, "fr", {
      ...readBlockMetadata(type)!,
      origin,
    })!
    expect(localized.label).toBe(frBlocks(type).label)
    expect(localized.description).toBe(frBlocks(type).description)
  }
)
test("a renamed user-origin block keeps the owner label and translates its untouched description", () => {
  const localized = adminBlockMetadata(FIXTURE_OFFER_TYPE, "fr", {
    ...readBlockMetadata(FIXTURE_OFFER_TYPE)!,
    origin: "user",
    label: "Write to us",
  })!
  expect(localized.label).toBe("Write to us")
  expect(localized.description).toBe(frBlocks(FIXTURE_OFFER_TYPE).description)
})
