/** A localized page title, optionally trying the site default before its slug. */
export function titleFor(
  page: { localizedTitles: Record<string, string>; slug: string },
  locale: string | undefined,
  fallbackLocale?: string
): string {
  return (
    (locale && page.localizedTitles[locale]?.trim()) ||
    (fallbackLocale && page.localizedTitles[fallbackLocale]?.trim()) ||
    page.slug
  )
}
