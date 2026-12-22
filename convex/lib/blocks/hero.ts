import { v, type Infer } from "convex/values"
import { group, text, richText, image, link, list } from "./primitives"
import { button } from "./fields"
import { buildPMDocForContract } from "../richtext/build"

const primary = group({
  eyebrow: text({ placeholder: "We're hiring!" }).optional(),
  eyebrowLinkLabel: text({
    ownerOnly: true,
    placeholder: "Join our remote team",
    shownWith: ["eyebrow", "eyebrowLink"],
  }).optional(),
  eyebrowLink: link({ pairsWith: "eyebrowLinkLabel" }),
  description: richText({
    contract: "inline",
    placeholder:
      "Powerful, self-serve product and growth analytics to help you convert, engage, and retain more.",
  }),
  image: image(),
})

const items = list(button, { max: 2 })

const bodyDoc = (text: string) =>
  JSON.stringify(
    buildPMDocForContract(text, { contract: "inline" }, { emphasis: true })
  )

const previewPrimary: Infer<typeof primary.validator> = {
  eyebrow: "We're hiring!",
  eyebrowLinkLabel: "Join our remote team",
  eyebrowLink: {
    type: "external",
    url: "https://example.com/careers",
  },
  description: bodyDoc(
    "Powerful, self-serve product and growth analytics to help you convert, engage, and retain more."
  ),
  image: {
    url: "/block-samples/hero.webp",
    width: 1500,
    height: 1201,
    alt: "Person standing in a creative studio",
  },
}

const previewItems: Infer<typeof items.validator> = [
  {
    id: "demo",
    label: "Demo",
    link: { type: "external", url: "https://example.com/demo" },
    variant: "outline",
    withIcon: false,
    enabled: true,
  },
  {
    id: "sign-up",
    label: "Sign up",
    link: { type: "external", url: "https://example.com/sign-up" },
    variant: "primary",
    withIcon: false,
    enabled: true,
  },
]

/** Hero block descriptor with reference-backed simulator content. */
export const heroDef = {
  type: "hero" as const,
  opensPage: true,
  labels: {
    en: {
      label: "Hero",
      description: "Introduce your page with a headline, image and buttons.",
    },
    fr: {
      label: "Bannière",
      description: "Présentez votre page avec un titre, une image et des boutons.",
    },
  },
  fieldLabels: {
    "primary.eyebrow": { en: "Eyebrow", fr: "Surtitre" },
    "primary.eyebrowLinkLabel": {
      en: "Eyebrow Link Label",
      fr: "Libellé du lien de surtitre",
    },
    "primary.eyebrowLink": { en: "Eyebrow Link", fr: "Lien du surtitre" },
    "primary.description": { en: "Description", fr: "Description" },
    "primary.image": { en: "Image", fr: "Image" },
    items: { en: "Items", fr: "Éléments" },
    "items[].label": { en: "Label", fr: "Libellé" },
    "items[].link": { en: "Link", fr: "Lien" },
    "items[].icon": { en: "Icon", fr: "Icône" },
  },
  coverage: [
    {
      path: "primary.eyebrowLink",
      status: "structural",
      reason:
        "Announcement link destination; its authored label is bound separately.",
    },
  ] as const,
  primary,
  items,
  validator: v.object({
    id: v.string(),
    type: v.literal("hero"),
    enabled: v.boolean(),
    primary: primary.validator,
    items: items.validator,
  }),
  // A block added in the French tab starts with this copy.
  localizedSample: {
    fr: {
      "primary.eyebrow": "Nous recrutons !",
      "primary.eyebrowLinkLabel": "Rejoignez notre équipe à distance",
      "primary.description": bodyDoc(
        "Des analyses produit et de croissance puissantes, en libre-service, pour mieux convertir, engager et fidéliser."
      ),
      "items[0].label": "Démo",
      "items[1].label": "S’inscrire",
      "primary.image.alt": "Personne debout dans un atelier de création",
    },
  },
  preview: {
    primary: previewPrimary,
    items: previewItems,
    pageHeading: {
      en: JSON.stringify(
        buildPMDocForContract("Your morning starts here", { contract: "title" })
      ),
      fr: JSON.stringify(
        buildPMDocForContract("Votre matin commence ici", { contract: "title" })
      ),
    },
  },
  aiHint: {
    purpose:
      "Write a bold hero section with an eyebrow announcement and link, supporting copy, one or two CTAs, and a side image. The heading comes from the page.",
    fields: [
      "Return the fields below, each wrapped in matching fenced tags.",
      "[eyebrow]\nShort announcement label, e.g., We're hiring!\n[/eyebrow]",
      "[description]\nOne or two sentences supporting the headline\n[/description]",
    ].join("\n\n"),
  },
}

export const heroBlock = heroDef.validator
export type HeroBlock = Infer<typeof heroBlock>
