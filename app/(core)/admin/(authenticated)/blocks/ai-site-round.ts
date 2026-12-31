import "server-only"

import { placeNames, type PlaceNames } from "@/lib/blocks/authoring/code/place-names"
import { siteStyles } from "@/lib/blocks/authoring/code/site-styles"
import { siteQuestion } from "@/lib/blocks/authoring/code/site-table"
import { sitePrompt } from "@/lib/blocks/authoring/site-prompt"
import { runVersionRound, type Version, type VersionRound } from "./ai-version-round"

/** `site`: the id of the held copy. `again`: the repair, after an answer with faults. */
export type SiteRoundInput = { site: string; again: boolean }

const version: Version<PlaceNames> = {
  jobs: Symbol.for("formulacms.siteJobs"), name: "version with the styles of the site", gives: "row to pasted class to new class",
  question({ body, spec }, css, last) {
    const made = siteStyles(body, spec.primary.fields, css)
    return made.asked.length ? sitePrompt(siteQuestion(made, css), last) : undefined
  },
  read({ body: pasted, spec, css: own }, css, table) {
    const { fields } = spec.primary
    const { body: changed, faults, open, contrasts } = siteStyles(pasted, fields, css, table)
    // Pasted CSS keeps its look whole. The font of the site alone would not fit it.
    const body = own ? pasted : changed
    return { body, faults, partly: true, more: placeNames({ fields, sample: spec.preview?.primary as Record<string, unknown>, body }, css, open, contrasts) }
  },
}
export type SiteRound = VersionRound<PlaceNames>
/** The version of a held copy with the colours, the font and the corners of the site. */
export const runSiteRound = ({ site, again }: SiteRoundInput, signal: AbortSignal) => runVersionRound(version, site, again, signal)
