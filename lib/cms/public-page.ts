import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { CMS_TAGS, requiredCmsRead } from "./cache"

/** One published page in one language, as its visitors get it from the cache. */
export const readPublicPage = (id: Id<"pages">, locale: string, languageVersion: number) =>
  requiredCmsRead(
    () => fetchQuery(api.cms.pages.getPublicPageById, { id, locale, languageVersion }),
    ["cms-page", id, locale, String(languageVersion)],
    [CMS_TAGS.pages]
  )
