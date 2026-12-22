import { describe, expect, it } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { createTranslator } from "next-intl"
import { getContentDefault, type ContentDefaultKey } from "./content-defaults"
import { formatMediaBytes } from "./admin-format"

const keys: ContentDefaultKey[] = [
  "button",
  "menuItem",
  "seeAll",
  "importedPage",
  "recoveredDraft",
]
for (const [locale, messages] of [
  ["en", en],
  ["fr", fr],
] as const) {
  describe(`content defaults and admin format ${locale}`, () => {
    it.each(keys)("uses target content locale for %s", (key) => {
      expect(getContentDefault(locale, key)).toBe(messages.contentDefaults[key])
      expect(getContentDefault(locale, key)).not.toBe(
        (locale === "fr" ? en : fr).contentDefaults[key]
      )
    })
    const t = createTranslator({
      locale,
      messages,
      namespace: "inventory.mediaLibrary",
    })
    it.each([0, 1023, 1024, 1536, 1048576])(
      "formats byte threshold %i in admin locale",
      (bytes) => {
        const key =
          bytes < 1024 ? "bytes" : bytes < 1048576 ? "kilobytes" : "megabytes"
        const value =
          bytes < 1024
            ? bytes
            : bytes < 1048576
              ? bytes / 1024
              : bytes / 1048576
        const digits = bytes < 1024 ? 0 : 1
        expect(formatMediaBytes(bytes, locale, t)).toBe(
          t(key, {
            value: new Intl.NumberFormat(locale, {
              minimumFractionDigits: digits,
              maximumFractionDigits: digits,
            }).format(value),
          })
        )
      }
    )

  })
}
it("uses English fallback only for unsupported content locales", () => {
  expect(getContentDefault("de", "importedPage")).toBe(
    en.contentDefaults.importedPage
  )
})
