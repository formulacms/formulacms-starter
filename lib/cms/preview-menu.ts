import { api } from "@/convex/_generated/api"
import { fetchAuthQuery } from "@/lib/auth/server"
import { isSiteLanguageVersionChanged } from "./cache"
import type { readPublicMenu } from "./public-menu"

/**
 * The menu of `readPublicMenu` for a private preview, also in a language that is hidden from visitors. It is asked with the login of the
 * owner, so it never goes into the cache that visitors share. Call it only where a preview is drawn.
 */
export const readPreviewMenu: typeof readPublicMenu = async (slug, locale, languageVersion) => {
  try {
    return await fetchAuthQuery(api.cms.menus.getWithResolvedLinks, { slug, locale, languageVersion })
  } catch (error) {
    if (isSiteLanguageVersionChanged(error)) throw error
    return null
  }
}
