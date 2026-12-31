export type PublicLocaleContentSelection<T> = {
  content: T
  renderLocale: string
  isFallback: boolean
}

/**
 * Select locale content for the public renderer.
 *
 * Ordinary public requests are locale-strict. Authenticated Draft Mode preview
 * deliberately retains the former default-locale fallback so editors can
 * inspect an incomplete locale in the surrounding public layout.
 */
export function selectPublicLocaleContent<
  ByLocale extends Readonly<Record<string, unknown>>,
>(
  contentByLocale: ByLocale | undefined,
  requestedLocale: string,
  defaultLocale: string,
  allowPreviewFallback: boolean
): PublicLocaleContentSelection<ByLocale[string]> | null {
  // The content types differ in their fields: one name for "any of them".
  const contents = contentByLocale as
    | Record<string, ByLocale[string] | undefined>
    | undefined
  const requestedContent = contents?.[requestedLocale]
  if (requestedContent !== undefined) {
    return {
      content: requestedContent,
      renderLocale: requestedLocale,
      isFallback: false,
    }
  }

  if (!allowPreviewFallback) return null

  const fallbackContent = contents?.[defaultLocale]
  if (fallbackContent === undefined) return null

  return {
    content: fallbackContent,
    renderLocale: defaultLocale,
    isFallback: true,
  }
}
