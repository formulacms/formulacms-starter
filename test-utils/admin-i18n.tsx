import type { ReactNode } from "react"
import {
  render as testingLibraryRender,
  type RenderOptions,
} from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { adminDateTimeFormats } from "@/lib/i18n/time-preferences"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

type AdminLocale = "en" | "fr"

const messages = { en, fr } as const

export function AdminI18nProvider({
  children,
  locale = "en",
}: {
  children: ReactNode
  locale?: AdminLocale
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages[locale]} timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })}>
      {children}
    </NextIntlClientProvider>
  )
}

export function render(
  ui: ReactNode,
  {
    locale = "en",
    ...options
  }: Omit<RenderOptions, "wrapper"> & { locale?: AdminLocale } = {}
) {
  return testingLibraryRender(ui, {
    wrapper: ({ children }) => (
      <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>
    ),
    ...options,
  })
}

/** Standard 80-character sender name for narrow-screen (390 px) checks. */
export const LONG_SENDER_NAME =
  "Marie-Christine Évangéline Adélaïde de La Rochefoucauld-Montmorency de Bellières"
