import { afterEach, beforeEach } from "vitest"
import { blockDefs, installedBlockDefs } from "@/convex/lib/blocks"
import { group, relation } from "@/convex/lib/blocks/primitives"
import { articleType, bannerType } from "./screen-blocks"
import { usePrePublishReadinessCopy } from "@/components/admin/page-editor/lib/pre-publish-readiness"
import type { PrePublishChecklistItem } from "@/components/admin/page-editor/lib/types"

/** No installed block declares a relation: give one to the test banner. The test file
 *  registers the screen test blocks. */
export function installPublishRelationFixture() {
  const original = blockDefs[bannerType]
  const installed = installedBlockDefs[bannerType]
  beforeEach(() => {
    const definition = { ...original, primary: group({
      ...original.primary.config.fields,
      related: relation({ pageTypes: ["page"] }),
    }) }
    Reflect.set(blockDefs, bannerType, definition)
    Reflect.set(installedBlockDefs, bannerType, definition)
  })
  afterEach(() => {
    Reflect.set(blockDefs, bannerType, original)
    Reflect.set(installedBlockDefs, bannerType, installed)
  })
}

export const publishBlockerParityCases = (["en", "fr"] as const).flatMap((locale) =>
  ([
    // The eyebrow is optional; the description is required.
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
      ? locale === "fr" ? "ajoutez une image." : "add an image."
      : null,
    item: {
      code: "missing_required_block_field", severity: "blocker", message: "",
      locales: [locale], field: `content.${locale}.blocks.${kind === "rich-text-image" ? articleType : bannerType}.${path}`,
      params: { blockType: kind === "rich-text-image" ? articleType : bannerType, blockId: kind === "rich-text-image" ? "rich-2" : "hero-2", fieldName, ...params },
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
