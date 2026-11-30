/** A public prefix for another enabled language cannot belong to this scope. */
export function hasOtherLocalePrefix(
  path: string,
  locale: string,
  enabledLocales: readonly string[]
): boolean {
  return enabledLocales.some((code) =>
    code !== locale && (path === `/${code}` || path.startsWith(`/${code}/`))
  )
}

/** Public owner input becomes a locale-relative key; strip exactly one prefix. */
export function normalizeRedirectSource(path: string, locale: string): string {
  const prefix = `/${locale}`
  if (path === prefix) return "/"
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : path
}
