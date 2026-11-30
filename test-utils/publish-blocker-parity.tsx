import { afterEach, beforeEach } from "vitest"
import { blockDefs, installedBlockDefs } from "@/convex/lib/blocks"
import { group, relation } from "@/convex/lib/blocks/primitives"
import { usePrePublishReadinessCopy } from "@/components/admin/page-editor/lib/pre-publish-readiness"
import type { PrePublishChecklistItem } from "@/components/admin/page-editor/lib/types"

/** No installed block declares a relation: use the existing descriptor-fixture seam. */
export function installPublishRelationFixture() {
  const original = blockDefs["hero-with-image"]
  const installed = installedBlockDefs["hero-with-image"]
  beforeEach(() => {
    const definition = { ...original, primary: group({
      ...original.primary.config.fields,
      related: relation({ pageTypes: ["page"] }),
    }) }
    Reflect.set(blockDefs, "hero-with-image", definition)
    Reflect.set(installedBlockDefs, "hero-with-image", definition)
  })
  afterEach(() => {
    Reflect.set(blockDefs, "hero-with-image", original)
    Reflect.set(installedBlockDefs, "hero-with-image", installed)
  })
}

export const publishBlockerParityCases = (["en", "fr"] as const).flatMap((locale) =>
  ([
    // The Hero eyebrow is optional (owner 2026-11-28); the Description is required.
    { kind: "text", path: "primary.description", fieldName: "description" },
    { kind: "image", path: "primary.image", fieldName: "image", variant: "image" },
    { kind: "rich-text-image", path: "primary.body", fieldName: "body", variant: "image" },
    { kind: "relation", path: "primary.related", fieldName: "related", variant: "relation" },
    // A button label and its link form one pair; the server reports the pair at the link.
    { kind: "repeated-row", path: "items[1].link", fieldName: "[1].link", variant: "link_pair" },
  ] as const).map(({ kind, path, fieldName, ...params }) => ({
    locale,
    kind,
    replacementWording: "variant" in params && params.variant === "image"
      ? locale === "fr" ? "remplacez l’image provisoire." : "replace the placeholder image."
      : null,
    item: {
      code: "missing_required_block_field", severity: "blocker", message: "",
      locales: [locale], field: `content.${locale}.blocks.${kind === "rich-text-image" ? "rich-text-body" : "hero-with-image"}.${path}`,
      params: { blockType: kind === "rich-text-image" ? "rich-text-body" : "hero-with-image", blockId: kind === "rich-text-image" ? "rich-2" : "hero-2", fieldName, ...params },
    } satisfies PrePublishChecklistItem,
  }))
)

/** A refusal about a linked page that is not published names that page by its title. */
export const publishTargetTitleCases = ([
  { locale: "en", targetTitle: "Unpublished target" },
  { locale: "fr", targetTitle: "Cible non publiée" },
] as const).map(({ locale, targetTitle }) => ({
  locale,
  targetTitle,
  item: {
    code: "archived_relation_target", severity: "blocker", message: "", locales: [locale],
    params: { targetTitle, localeSpecific: true },
  } satisfies PrePublishChecklistItem,
}))

/** Render the real callback used by both Publish callers as the comparison oracle. */
export function PublishReadinessReason({ item }: { item: PrePublishChecklistItem }) {
  const { itemMessage } = usePrePublishReadinessCopy()
  return <output data-testid="readiness-reason">{itemMessage(item)}</output>
}
