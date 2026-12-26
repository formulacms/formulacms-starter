import { readBlockDefinition } from "@/convex/lib/blocks"
import { catalogSchema } from "./schema"

/**
 * A deliberately small catalog of real reference blocks already shipped by
 * formulacms. Paid Plus source and unshipped roadmap assets do not belong here.
 * A block that the site owner deleted leaves the catalog too.
 */
export const catalogAssets = catalogSchema.parse([
  {
    schemaVersion: 1,
    id: "block:contact-form",
    slug: "contact-form",
    kind: "block",
    name: "Contact Form",
    summary: "Contact detail cards beside a localized, validated contact form.",
    group: "misc",
    tags: ["contact", "form", "lead-generation", "local-business"],
    version: "0.2.0",
    visibility: "public",
    status: "stable",
    compatibility: {
      nextcms: ">=0.2.0 <0.3.0",
      node: ">=20",
    },
    discovery: {
      purpose:
        "Give visitors direct contact options and a structured message form.",
      goodFor: ["contact pages", "lead capture", "local business websites"],
    },
    availability: {
      mode: "included",
    },
    updatedAt: "2026-07-23T00:00:00.000Z",
  },
]).filter((asset) => asset.kind !== "block" || readBlockDefinition(asset.slug))
