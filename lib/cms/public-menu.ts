import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { cachedCmsRead, CMS_TAGS } from "./cache"

/** One menu in one language, as visitors get it from the cache. `null` when it cannot be read: the page is shown without it. */
export const readPublicMenu = (slug: "primary" | "footer", locale: string, languageVersion: number) =>
  cachedCmsRead(
    () => fetchQuery(api.cms.menus.getWithResolvedLinks, { slug, locale, languageVersion }),
    ["cms-menu", slug, locale, String(languageVersion)],
    null,
    [CMS_TAGS.menus]
  )
