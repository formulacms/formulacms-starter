import { expect, test, vi } from "vitest"

// A site whose owner changed some words: French, Portuguese and English files, none for the other languages.
vi.mock("@/lib/site/text.generated", () => ({
  siteText: {
    en: { rootNotFound: { title: "Nothing here" }, previewFallback: { body: "{locale} is missing, so here is {defaultLocale}." } },
    fr: { home: "Vers l’accueil", chrome: { signIn: "Entrer", logOut: "  ", openMenu: 3 }, contactForm: { required: "exigé" } },
    pt: { home: "Voltar" },
  },
}))

import { PUBLIC_MESSAGES } from "./public-message-catalog"
import { getPublicMessages, getPublicPreviewFallback, getRootNotFoundMessages } from "./public-messages"

test("a word of the site is shown; a missing, empty or damaged one falls back to ours, also inside a group", () => {
  const french = getPublicMessages("fr")
  expect(french.home).toBe("Vers l’accueil")
  expect(french.chrome).toEqual({ ...PUBLIC_MESSAGES.fr.chrome, signIn: "Entrer" })
  expect(french.notFound).toEqual(PUBLIC_MESSAGES.fr.notFound)
  expect(getPublicMessages("es")).toEqual(PUBLIC_MESSAGES.es)
})

test("a region without words of its own takes the site's words of its language; one that has its own keeps them", () => {
  expect(getPublicMessages("fr-CA").home).toBe("Vers l’accueil")
  expect(getPublicMessages("pt").home).toBe("Voltar")
  expect(getPublicMessages("pt-br").home).toBe(PUBLIC_MESSAGES["pt-br"].home)
})

test("the texts of the contact form are not the site's to change here", () => {
  expect(getPublicMessages("fr").contactForm).toEqual(PUBLIC_MESSAGES.fr.contactForm)
})

test("the note of a preview and the 404 page outside every language take the words of the site too", () => {
  expect(getPublicPreviewFallback("en", "fr")).toBe("English is missing, so here is French.")
  expect(getPublicPreviewFallback("es", "fr")).toContain("Esta página")
  expect(getRootNotFoundMessages()).toEqual({
    title: "Nothing here", body: "The page you're looking for doesn't exist or has been moved.", home: "Return home",
  })
})
