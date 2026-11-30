import { blockProfileAny, blockProfile } from "@/test-utils/block-profile"
import { createTranslator } from "next-intl"
import { expect, test } from "vitest"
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
  text,
  type Primitive,
} from "@/convex/lib/blocks"
import { walkDef } from "@/convex/lib/blocks/walk"
import { authorContentType } from "@/convex/lib/contentTypes/author"
import { postContentType } from "@/convex/lib/contentTypes/post"
import { BLOCK_METADATA } from "@/lib/blocks/builder"
const t = createTranslator({
  locale: "fr",
  messages: fr,
  namespace: "metadata",
})
test.skipIf(INSTALLED_BLOCK_TYPES.length === 0).each(INSTALLED_BLOCK_TYPES)(
  "current bundled %s metadata translates without replacing technical identity", blockProfileAny(INSTALLED_BLOCK_TYPES),
  (type) => {
    const original = BLOCK_METADATA[type as keyof typeof BLOCK_METADATA]!
    const localized = adminBlockMetadata(type, t)!
    expect(localized.label).not.toBe(original.label)
    expect(localized.description).not.toBe(original.description)
    expect(localized.icon).toBe(original.icon)
    expect(localized.group).toBe(original.group)
    expect(original.label).not.toBe(localized.label)
  }
)
test("owner metadata and custom copy on a bundled identity stay intact", blockProfile([]), () => {
  const meta = {
    ...BLOCK_METADATA["hero-agency"]!,
    origin: "user" as const,
    label: "My hero",
    description: "Owner copy",
  }
  expect(adminBlockMetadata("hero-agency", t, meta)).toBe(meta)
  expect(
    adminBlockMetadata("hero-agency", t, { ...meta, origin: "system" })
  ).toEqual({ ...meta, origin: "system" })
  expect(adminBlockGroupLabel("heroes", "Heroes", t)).toBe("Bannières")
})
test("bundled field hints translate and owner primitives with identical keys remain intact", blockProfile([]), () => {
  const def = authorContentType.sharedFields.name
  expect(adminFieldMetadata(def, "name", t)).toMatchObject({
    label: "Nom",
    def: { config: { placeholder: "Nom complet" } },
  })
  expect(def.config.placeholder).toBe("Full name")
  const custom = text({ placeholder: "Full name" })
  expect(adminFieldMetadata(custom, "name", t)).toEqual({
    label: "Name",
    def: custom,
  })
  expect(
    adminFieldMetadata(
      postContentType.sharedFields.promoteToFront,
      "promoteToFront",
      t
    ).label
  ).toBe("Mettre en avant")
  const fields = blockDefs["hero-with-image"].primary.config.fields as Record<
    string,
    Primitive
  >
  expect(
    adminFieldMetadata(fields.eyebrowLinkLabel, "eyebrowLinkLabel", t)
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
test("author fallback marker distinguishes empty content from an owner title literally Untitled", () => {
  const card = (doc: object) =>
    authorContentType.referenceCard({ _id: "author", ...doc } as never, "fr")
  expect(card({})).toMatchObject({
    title: "Untitled",
    titleFallback: "untitled",
  })
  expect(card({ content: { fr: { title: "Untitled" } } })).not.toHaveProperty(
    "titleFallback"
  )
  expect(card({ name: "Untitled" })).not.toHaveProperty("titleFallback")
  expect(
    card({ content: { fr: { title: "Titre du propriétaire" } } })
  ).toMatchObject({ title: "Titre du propriétaire" })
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

test.each(["site-search", "cta-band"])(
  "parked %s has no authoring metadata",
  (type) => expect(adminBlockMetadata(type, t)).toBeUndefined()
)

const KEPT_BLOCKS = ["hero-with-image", "rich-text-body", "contact-form"] as const
const frFields: Record<string, string> = fr.metadata.fields
test.each(KEPT_BLOCKS)(
  "every %s field the editor labels has a French label in the French admin",
  blockProfile(KEPT_BLOCKS),
  (type) => {
    const def: { primary: Primitive; items?: Primitive } = blockDefs[type]
    const fields: { name: string; def: Primitive }[] = []
    const collect = (root: Primitive, path?: string) =>
      walkDef(root, ({ def, path, key }) => {
        if (path) fields.push({ name: key, def })
      }, { path })
    collect(def.primary)
    // Button rows render through ButtonsEditor, which carries its own copy.
    if (def.items && (def.items.config.item as Primitive) !== button)
      collect(def.items, "items")
    expect(fields.length).toBeGreaterThan(0)
    const untranslated = fields
      .filter(({ name }) => !frFields[name])
      .map(({ name }) => name)
    expect(untranslated).toEqual([])
    for (const { name, def } of fields)
      expect(adminFieldMetadata(def, name, t).label).toBe(frFields[name])
  }
)
test("every English field label has a French label", () => {
  expect(
    Object.keys(en.metadata.fields).filter((key) => !(key in frFields))
  ).toEqual([])
})
const frBlocks: Record<string, { label: string; description: string }> =
  fr.metadata.blocks
const SHIPPED_BLOCKS = [
  "contact-form",
  "faq-simple",
  "features-icon-grid",
  "hero-agency",
  "hero-with-image",
  "rich-text-body",
] as const
test.each(
  SHIPPED_BLOCKS.flatMap((type) =>
    (["system", "user"] as const).map((origin) => [type, origin] as const)
  )
)(
  "unchanged %s copy translates for %s origin",
  blockProfile(SHIPPED_BLOCKS),
  (type, origin) => {
    const localized = adminBlockMetadata(type, t, {
      ...BLOCK_METADATA[type]!,
      origin,
    })!
    expect(localized.label).toBe(frBlocks[type]!.label)
    expect(localized.description).toBe(frBlocks[type]!.description)
  }
)
test("a renamed user-origin block keeps the owner label and translates its untouched description", blockProfile(["contact-form"]), () => {
  const localized = adminBlockMetadata("contact-form", t, {
    ...BLOCK_METADATA["contact-form"]!,
    origin: "user",
    label: "Write to us",
  })!
  expect(localized.label).toBe("Write to us")
  expect(localized.description).toBe(frBlocks["contact-form"]!.description)
})
