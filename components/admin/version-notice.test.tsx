import { cleanup, render, screen } from "@testing-library/react"
import { createTranslator } from "next-intl"
import { afterEach, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { VersionNotice } from "./version-notice"

const site = vi.hoisted(() => ({
  newer: null as string | null,
  ownComputer: true,
  locale: "en",
}))

vi.mock("@/lib/newest-version", () => ({
  siteVersion: "0.5.10",
  newerVersion: async () => site.newer,
}))
vi.mock("@/lib/local-request", () => ({
  isLocalToolRequest: async () => site.ownComputer,
}))
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: never) =>
    createTranslator({ locale: site.locale, messages: site.locale === "fr" ? fr : en, namespace }),
}))

afterEach(cleanup)

async function notice(state: Partial<typeof site>) {
  Object.assign(site, state)
  return render(await VersionNotice()).container.textContent
}

test("own computer: the two versions and the link to the page of the new one", async () => {
  expect(await notice({ newer: "0.6.0", ownComputer: true, locale: "en" })).toBe(
    "formulacms 0.6.0 is available. This site has 0.5.10. See what is new and how to update"
  )
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    "https://github.com/formulacms/formulacms-starter/releases/tag/v0.6.0"
  )
  expect(screen.queryByRole("button")).toBeNull()
})

test("live site: it also says where to update, and offers no button", async () => {
  expect(await notice({ newer: "0.6.0", ownComputer: false, locale: "fr" })).toBe(
    "formulacms 0.6.0 est disponible. Ce site utilise la version 0.5.10. Faites la mise à jour dans votre environnement de développement, puis mettez le site en ligne. Voir les nouveautés et comment mettre à jour"
  )
  expect(screen.queryByRole("button")).toBeNull()
})

test("no newer version: nothing", async () => {
  expect(await notice({ newer: null })).toBe("")
})
