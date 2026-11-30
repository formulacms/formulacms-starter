import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import NotFound from "./not-found"
const state = vi.hoisted(() => ({ locale: "en" }))
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: keyof typeof en.pageNotFound) =>
    (state.locale === "fr" ? fr : en).pageNotFound[key],
}))
afterEach(cleanup)
test.each(["en", "fr"])("admin not-found renders only the approved state and destinations in %s", async (locale) => {
  state.locale = locale
  const messages = (locale === "fr" ? fr : en).pageNotFound
  const view = render(await NotFound())
  expect(screen.getByRole("heading", { name: messages.title })).toBeVisible()
  expect(screen.getByRole("link", { name: messages.content })).toHaveAttribute("href", "/admin/pages")
  expect(screen.getByRole("link", { name: messages.trash })).toHaveAttribute("href", "/admin/trash")
  expect(view.container.querySelector("html, body")).toBeNull()
  expect(view.container.textContent).toBe(messages.title + messages.content + messages.trash)
})
