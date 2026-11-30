import { buildPMDocForContract } from "../richtext/build"
import { v, type Infer } from "convex/values"
import { group, text, richText, list } from "./primitives"
import { button } from "./fields"

const primary = group({
  eyebrow: text({ placeholder: "MONTRÉAL, QC — DIGITAL AGENCY" }),
  description: richText({
    contract: "basic",
    headingFloor: { parent: "page.heading" },
    placeholder:
      "Web design, development & AI integration — we build ambitious digital products for brands that want to lead.",
  }),
})

const items = list(button, { max: 2 })

/** Hero Agency block descriptor — scaffolded (ADR-0016 M2). Tune the aiHint
 *  and replace the renderer stub with designed JSX before merging. */
export const heroAgencyDef = {
  type: "hero-agency" as const,
  opensPage: true,
  primary,
  items,
  validator: v.object({
    id: v.string(),
    type: v.literal("hero-agency"),
    enabled: v.boolean(),
    primary: primary.validator,
    items: items.validator,
  }),
  preview: {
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
      "Capture the agency's primary value proposition and location/status.",
    fields: [
      "Return the fields below, each wrapped in matching fenced tags.",
      "[eyebrow]\nLocation and agency type (e.g., LONDON, UK — CREATIVE STUDIO)\n[/eyebrow]",
      "[description]\nOne or two sentences describing core services and target audience.\n[/description]",
      "[items]\n- Let's Talk (primary)\n- View Work (outline)\n[/items]",
    ].join("\n\n"),
  },
}

export const heroAgencyBlock = heroAgencyDef.validator
export type HeroAgencyBlock = Infer<typeof heroAgencyBlock>
