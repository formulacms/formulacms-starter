"use client"

import { useTranslations } from "next-intl"

/**
 * The page Heading's "*" after a required field's label, with the word
 * "required" for screen readers.
 */
export function RequiredMark() {
  const t = useTranslations("editor.fields")
  return (
    <>
      {" "}
      <span aria-hidden>*</span>
      <span className="sr-only">{t("required")}</span>
    </>
  )
}
