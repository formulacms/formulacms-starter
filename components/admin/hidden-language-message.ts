import type { FunctionReturnType } from "convex/server"
import { useLocale, useTranslations } from "next-intl"
import type { api } from "@/convex/_generated/api"

type SiteConfig = FunctionReturnType<typeof api.cms.settings.getSiteConfig>

/**
 * What an owner reads after publishing a page in a language that visitors cannot
 * open yet. Undefined when they can, and for the home page, which opens it.
 */
export function usePublishedInHiddenLanguage(config: SiteConfig | undefined) {
  const t = useTranslations("editor.pageSave")
  const admin = useLocale()
  return (pageId: string, locale: string): string | undefined =>
    !config || config.publicLocales.includes(locale) || pageId === config.homePageId
      ? undefined
      : t("publishedHiddenLanguage", {
          language:
            new Intl.DisplayNames([admin], { type: "language" }).of(locale) ??
            locale,
        })
}
