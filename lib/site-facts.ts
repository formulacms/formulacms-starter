// What AI knows about the site before it writes a text: the owner's words in Settings > General. They are data for AI,
// never instructions. Contact details are not here: they stand in the footer, and a copy in a text would stay wrong.

import { readSiteDescription, type SiteDescriptionSource } from "./i18n/site-description"

export const ABOUT_SITE_MAX = 2_000
const NAME_MAX = 200
const DESCRIPTION_MAX = 500

type SiteSettings = SiteDescriptionSource & {
  siteName?: string
  aboutSite?: string
  brandVoice?: string
  defaultLocale?: string
  enabledLocales?: readonly string[]
}

/** At most `max` characters, up to the last full sentence, else the last full line, else the last full word.
 * A sentence or a word that ends with a digit is no such place: "1 200 €" would become "1", and "2." starts a line of a list. */
export function cutText(text: string, max: number): string {
  const whole = text.trim()
  if (whole.length <= max) return whole
  const head = whole.slice(0, max + 1)
  for (const place of [/(?<=[^\d\s]\s?[.!?…]["'”’»)]*)(?=\s)|(?<=[。！？])(?=.)/gs, /(?=\n)/g, /(?<=[^\d\s])(?=\s)/g]) {
    const end = [...head.matchAll(place)].at(-1)?.index
    if (end) return head.slice(0, end).trim()
  }
  // One word without an end: no half number and no half character.
  return whole.slice(0, max).replace(/[\d.,\uD800-\uDBFF]+$/, "")
}

/** The facts of the site, a line each, or "" when there is none. A block also gets the voice; the page writer has it on a line of its own. */
export function readSiteFacts(settings: SiteSettings | null | undefined, withVoice = false): string {
  if (!settings) return ""
  const { siteName = "", aboutSite = "", brandVoice = "", defaultLocale = "", enabledLocales = [] } = settings
  // Facts are the same in each language: the default language first, then the first one that has a description.
  const description = [defaultLocale, ...enabledLocales].map((code) => readSiteDescription({ ...settings, defaultLocale }, code)).find(Boolean)
  return [
    ["Site name: ", cutText(siteName, NAME_MAX)],
    ["Site description: ", cutText(description ?? "", DESCRIPTION_MAX)],
    ["About the site:\n", cutText(aboutSite, ABOUT_SITE_MAX)],
    ["Voice of the texts: ", withVoice ? brandVoice.trim() : ""],
  ].filter(([, text]) => text).map((line) => line.join("")).join("\n")
}

/** One part of the input. A text that holds the closing mark of its part gets another mark, so it cannot end it. */
export function part(name: string, text: string) {
  let mark = name
  for (let n = 2; new RegExp(`<\\s*/\\s*${mark}`, "i").test(text); n++) mark = `${name}-${n}`
  return { mark: `<${mark}>`, text: `<${mark}>\n${text}\n</${mark}>` }
}
