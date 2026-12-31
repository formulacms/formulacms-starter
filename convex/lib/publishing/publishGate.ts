import { ConvexError } from "convex/values"
import type { Doc } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { contentTypeDefs } from "../contentTypes"
import { assertTagCount } from "../contentTypes/hiddenTags"
import { collectDocumentReferences, collectPublicationPageLinks } from "../documentReferences"
import { buildPrePublishChecklistWithReferences } from "./checklist"
import { addressHomePage, type SnapshotPayload } from "./snapshots"

export async function assertLocalePublishAllowed(
  ctx: MutationCtx,
  page: Pick<Doc<"pages">, "_id" | "_creationTime" | "pageType">,
  candidate: SnapshotPayload["payload"],
  intent: "readiness" | "prepare" = "readiness"
): Promise<void> {
  const { locale, localized, shared } = candidate
  const { sharedFields, localizedFields } = contentTypeDefs[page.pageType]
  assertTagCount(sharedFields, shared.descriptor)
  assertTagCount(localizedFields, localized.content)
  // Both the selected locale and the authoritative shared fields come from
  // the normalized candidate. The retained Page may carry older copies.
  const checklistPage = {
    _id: page._id,
    _creationTime: page._creationTime,
    pageType: page.pageType,
    ...shared.descriptor,
    ...shared.system,
    status: "published",
    slug: localized.slug,
    content: { [locale]: localized.content },
  } as Doc<"pages">
  // Avoid reading the public authority when there are no candidate targets.
  const blocks = localized.content.blocks
  const checkPublicTargets =
    intent === "readiness" &&
    ((Array.isArray(blocks) && blocks.length > 0) ||
      collectDocumentReferences(checklistPage).length > 0 ||
      collectPublicationPageLinks(checklistPage).length > 0)
  const { blockers } = await buildPrePublishChecklistWithReferences(
    ctx,
    checklistPage,
    {
      defaultLocale: locale,
      enabledLocales: [locale],
      homePageId: (await addressHomePage(ctx)) ?? null,
    },
    checkPublicTargets ? "readiness" : intent === "prepare" ? "prepare" : "edit"
  )
  if (blockers.length > 0) {
    throw new ConvexError({
      code: "PAGE_PUBLISH_BLOCKED",
      locale,
      blockers: blockers.map(({ code, params, field }) => ({
        code,
        ...(params ? { params } : {}),
        ...(field !== undefined ? { field } : {}),
      })),
    })
  }
}
