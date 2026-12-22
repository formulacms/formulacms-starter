import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { describe, expect, test } from "vitest"
import en from "../../messages/admin/en.json"
import fr from "../../messages/admin/fr.json"
import { BLOCK_WRITE_ERROR_PREFIX } from "../blocks/authoring/write-messages"
import { useCaughtError } from "./use-caught-error"

function ErrorArea({ error }: { error: unknown }) {
  const caught = useCaughtError()
  return (
    <button
      onClick={() => {
        document.querySelector('[role="alert"]')!.textContent = caught(
          error,
          "Private fallback"
        )
      }}
    >
      Try archive
    </button>
  )
}
for (const [locale, messages] of [
  ["en", en],
  ["fr", fr],
] as const) {
  describe(`${locale} block refusals in existing caught-error bridge`, () => {
    test.each(["place", "pending"])(
      "%s survives Server Action message transport and is localized",
      (kind) => {
        const payload = {
          code: "BLOCK_WRITE_REFUSED",
          kind,
          block: "quote-card",
        }
        const error = new Error(
          `${BLOCK_WRITE_ERROR_PREFIX}${JSON.stringify(payload)}`
        )
        const view = render(
          <NextIntlClientProvider locale={locale} messages={messages}>
            <ErrorArea error={error} />
            <div role="alert" />
          </NextIntlClientProvider>
        )
        fireEvent.click(screen.getByRole("button", { name: "Try archive" }))
        expect(screen.getByRole("alert").textContent).toBe(
          kind === "place"
            ? messages.blocks.write.place
            : messages.blocks.write.pending.replace("{block}", "quote-card")
        )
        view.unmount()
      }
    )
    test("unrelated private diagnostics still use the translated caller fallback", () => {
      const view = render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ErrorArea error={new Error("private diagnostic sentinel")} />
          <div role="alert" />
        </NextIntlClientProvider>
      )
      fireEvent.click(screen.getByRole("button", { name: "Try archive" }))
      expect(screen.getByRole("alert").textContent).toBe("Private fallback")
      view.unmount()
    })
  })
}

test("a partial admin provider does not need block messages for unrelated failures", () => {
  const view = render(
    <NextIntlClientProvider
      locale="en"
      messages={{ caughtErrors: en.caughtErrors, settings: en.settings }}
    >
      <ErrorArea error={new Error("private diagnostic sentinel")} />
      <div role="alert" />
    </NextIntlClientProvider>
  )
  fireEvent.click(screen.getByRole("button", { name: "Try archive" }))
  expect(screen.getByRole("alert").textContent).toBe("Private fallback")
  view.unmount()
})
