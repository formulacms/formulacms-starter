import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import { LanguagePicker } from "./language-picker"

test("the selected language stays neutral and keeps its selection indicator", async () => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <LanguagePicker value="fr" options={["en", "fr"]} onChange={vi.fn()} />
    </NextIntlClientProvider>
  )

  const trigger = screen.getByRole("button", { name: "Language to add" })
  expect(trigger).toHaveTextContent("Français")
  expect(trigger).not.toHaveClass("bg-emerald-600")
  fireEvent.click(trigger)
  const selected = await screen.findByRole("option", { selected: true })
  expect(selected).toHaveTextContent("Français")
  expect(selected).not.toHaveClass("bg-emerald-600")
  expect(selected.querySelector("svg")).toBeInTheDocument()
})

test.each(["en", "fr"] as const)("%s keyboard search keeps the language picker behavior", async (locale) => {
  const messages = locale === "en" ? en : (await import("@/messages/admin/fr.json")).default
  const onChange = vi.fn()
  render(<NextIntlClientProvider locale={locale} messages={messages}>
    <LanguagePicker value="" options={["en", "fr", "de"]} onChange={onChange} />
  </NextIntlClientProvider>)
  const t = messages.settings.multilingualLanguages.list
  const trigger = screen.getByRole("button", { name: t.addLabel })
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  const search = await screen.findByRole("combobox", { name: t.searchPlaceholder })
  fireEvent.change(search, { target: { value: "fran" } })
  expect(screen.getByRole("option", { name: /Français/ })).toBeInTheDocument()
  fireEvent.keyDown(search, { key: "ArrowDown" })
  fireEvent.keyDown(search, { key: "Home" })
  fireEvent.keyDown(search, { key: "End" })
  fireEvent.keyDown(search, { key: "Enter" })
  expect(onChange).toHaveBeenCalledWith("fr")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  fireEvent.keyDown(await screen.findByRole("combobox", { name: t.searchPlaceholder }), { key: "Escape" })
  expect(trigger).toHaveFocus()
})

test.each([
  ["en", "french", "Français"],
  ["en", "german", "Deutsch"],
  ["fr", "allemand", "Deutsch"],
  ["fr", "german", "Deutsch"],
] as const)("in the %s admin %s finds %s", async (locale, typed, name) => {
  const messages = locale === "en" ? en : (await import("@/messages/admin/fr.json")).default
  render(<NextIntlClientProvider locale={locale} messages={messages}>
    <LanguagePicker value="" options={["en", "fr", "de"]} onChange={vi.fn()} />
  </NextIntlClientProvider>)
  const t = messages.settings.multilingualLanguages.list
  fireEvent.click(screen.getByRole("button", { name: t.addLabel }))
  fireEvent.change(await screen.findByRole("combobox", { name: t.searchPlaceholder }), { target: { value: typed } })
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([expect.stringContaining(name)])
})
