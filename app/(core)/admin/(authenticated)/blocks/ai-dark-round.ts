import "server-only"

import { darkQuestion, darkVersion, siteColoursOf } from "@/lib/blocks/authoring/code/dark-version"
import { bringsDark } from "@/lib/blocks/authoring/code/take-out"
import { darkPrompt } from "@/lib/blocks/authoring/dark-prompt"
import { fixedSiteMode } from "@/lib/site-mode"
import { runVersionRound, type Version } from "./ai-version-round"

/** `dark`: the id of the held copy. `again`: the repair, after an answer with faults. */
export type DarkRoundInput = { dark: string; again: boolean }

const version: Version<object> = {
  jobs: Symbol.for("formulacms.darkJobs"), name: "dark version", gives: "tag number to classes",
  refuses: ({ paste }) => fixedSiteMode() === "light" || bringsDark(paste),
  // The classes of pasted CSS say nothing about colours, so there AI has nothing to answer. The dark rules of the paste work in both versions.
  question: ({ body, css: own }, css, last) => own ? undefined : darkPrompt(darkQuestion(body, siteColoursOf(css)), last),
  read: ({ body, spec, css: own }, css, table) => own ? { body, faults: [], more: {} } : ({ ...darkVersion(body, spec.primary.fields, table, siteColoursOf(css)), more: {} }),
}
/** The dark version of a held copy. */
export const runDarkRound = ({ dark, again }: DarkRoundInput, signal: AbortSignal) => runVersionRound(version, dark, again, signal)
