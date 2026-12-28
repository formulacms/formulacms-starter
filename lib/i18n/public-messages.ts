import { siteText } from "@/lib/site/text.generated"
import { FALLBACK_LOCALE } from "./config"
import {
  PUBLIC_MESSAGES,
  PUBLIC_PREVIEW_FALLBACK,
  ROOT_NOT_FOUND,
  type PublicMessages,
} from "./public-message-catalog"

/** The words of `site/text` where the site owner has them, else ours. An empty word counts as missing. */
function withOwnWords<T>(words: T, own: unknown): T {
  if (typeof words === "string")
    return (typeof own === "string" && own.trim() ? own : words) as T
  const values = (own ?? {}) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(words as object).map(([key, word]) => [key, withOwnWords(word, values[key])])
  ) as T
}

/**
 * Copy for one presentation locale. Enabled locales are always catalog
 * locales, so the fallback is reachable only for a hand-edited settings row.
 * The texts of the contact form stay with the code that sends it.
 */
export function getPublicMessages(locale: string): PublicMessages {
  const normalized = locale.trim().toLowerCase()
  const language = [normalized, normalized.split("-")[0], FALLBACK_LOCALE].find(
    (code) => Object.hasOwn(PUBLIC_MESSAGES, code)
  ) as keyof typeof PUBLIC_MESSAGES
  const { contactForm, ...words }: PublicMessages = PUBLIC_MESSAGES[language]
  return {
    ...withOwnWords(withOwnWords(words, siteText[language]), siteText[normalized]),
    contactForm,
  }
}

export function getRootNotFoundMessages(): typeof ROOT_NOT_FOUND {
  return withOwnWords({ rootNotFound: ROOT_NOT_FOUND }, siteText.en).rootNotFound
}

function localizedLanguageLabel(code: string, displayLocale: string): string {
  try {
    return (
      new Intl.DisplayNames([displayLocale], { type: "language" }).of(code) ??
      code
    )
  } catch {
    return code
  }
}

export function getPublicPreviewFallback(
  locale: string,
  defaultLocale: string
): string {
  const language = (
    Object.hasOwn(PUBLIC_PREVIEW_FALLBACK, locale) ? locale : FALLBACK_LOCALE
  ) as keyof typeof PUBLIC_PREVIEW_FALLBACK
  const { previewFallback } = withOwnWords(
    { previewFallback: PUBLIC_PREVIEW_FALLBACK[language] as { body: string } },
    siteText[language]
  )
  return previewFallback.body
    .replaceAll("{locale}", localizedLanguageLabel(locale, locale))
    .replaceAll(
      "{defaultLocale}",
      localizedLanguageLabel(defaultLocale, locale)
    )
}
