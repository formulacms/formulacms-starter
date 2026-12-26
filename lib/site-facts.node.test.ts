import { expect, test } from "vitest"
import { ABOUT_SITE_MAX, cutText, readSiteFacts } from "./site-facts"

const site = { siteName: "Studio Nord", defaultLocale: "fr", enabledLocales: ["en", "fr"] }

test("the facts are the name, the description of the default language and the owner's own words, and the voice only for a block", () => {
  const settings = {
    ...site, siteDescriptions: { en: "Piano lessons in Lyon", fr: "Cours de piano à Lyon" },
    aboutSite: "  Un cours : 45 minutes, 38 €.\nDix cours : 340 €.  ", brandVoice: " Calme et simple. ",
  }
  const facts = "Site name: Studio Nord\nSite description: Cours de piano à Lyon\nAbout the site:\nUn cours : 45 minutes, 38 €.\nDix cours : 340 €."
  expect(readSiteFacts(settings)).toBe(facts)
  expect(readSiteFacts(settings, true)).toBe(`${facts}\nVoice of the texts: Calme et simple.`)
})

test("a default language without a description takes the first language that has one", () => {
  expect(readSiteFacts({ ...site, enabledLocales: ["fr", "de", "en"], siteDescriptions: { en: "Piano lessons", fr: " " } }))
    .toBe("Site name: Studio Nord\nSite description: Piano lessons")
  // A site that still has the one description of before.
  expect(readSiteFacts({ ...site, siteDescription: "Cours de piano" })).toBe("Site name: Studio Nord\nSite description: Cours de piano")
})

test("empty fields give no line, and a site without settings gives nothing", () => {
  expect(readSiteFacts({ ...site, aboutSite: " ", brandVoice: "" }, true)).toBe("Site name: Studio Nord")
  for (const settings of [null, undefined, {}]) expect(readSiteFacts(settings, true)).toBe("")
})

test("contact details do not go to AI", () => {
  const settings = { ...site, contactPhone: "+33 4 72 00 00 00", contactEmail: "bonjour@example.com" }
  expect(readSiteFacts(settings, true)).toBe("Site name: Studio Nord")
})

test("a name and a description that are too long for AI are cut at a full word or sentence", () => {
  const sentence = "We teach the piano to adults. "
  const facts = readSiteFacts({ ...site, siteName: "Studio Nord ".repeat(30), siteDescriptions: { fr: sentence.repeat(30) } })
  const [name, description] = facts.split("\n").map((line) => line.slice(line.indexOf(": ") + 2))
  expect(name).toBe("Studio Nord ".repeat(16) + "Studio")
  expect(description).toBe(sentence.repeat(16).trim())
})

// Real case: a price list that is longer than the limit. Half a price is a wrong price.
test.each([
  ["a full sentence", "Lessons for adults. One lesson costs 1 200 € here.", 41, "Lessons for adults."],
  ["a full sentence that ends just at the limit", "Lessons for adults. More", 19, "Lessons for adults."],
  ["a French sentence", "Bienvenue à tous ! Un cours coûte 38 € ici", 36, "Bienvenue à tous !"],
  ["a full line when there is no full sentence", "Hours: 9 to 17\nTen lessons: 1 200 €", 32, "Hours: 9 to 17"],
  ["a full line, not the number of the next one", "1. Lessons\n2. Concerts for groups", 18, "1. Lessons"],
  ["a full word that no number follows half", "Ten lessons cost 1 200 €", 20, "Ten lessons cost"],
  ["a Japanese sentence", "ピアノ教室です。月曜から金曜まで開いています。", 12, "ピアノ教室です。"],
  ["one word without an end", "https://example.com/a?price=1200", 30, "https://example.com/a?price="],
])("a cut ends at %s", (_name, text, max, cut) => {
  expect(cutText(text, max)).toBe(cut)
  expect(cutText(text, text.length)).toBe(text)
})

test("the text about the site goes whole up to its limit", () => {
  const about = "a".repeat(ABOUT_SITE_MAX)
  expect(readSiteFacts({ aboutSite: about })).toBe(`About the site:\n${about}`)
})
