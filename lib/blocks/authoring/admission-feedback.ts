import type { BlockAdmissionRule } from "./registration"

/** Finite public causes; developer diagnostics stay in the server/CLI Error. */
export const ADMISSION_CAUSES = {
  "unnamed-list": "top-level-items",
  "heading-tag": "heading-as",
  "title-role": "title-contract",
  "title-level": "title-contract",
  "parent-invalid": "heading-floor-parent",
  "outline-parent": "heading-outline",
  "outline-item": "heading-outline",
  "outline-cycle": "heading-outline",
} as const satisfies Record<string, BlockAdmissionRule>
export type AdmissionCause = keyof typeof ADMISSION_CAUSES
export type AdmissionRefusal = {
  status: "refused"
  reason: "admission"
  rule: BlockAdmissionRule
  cause: AdmissionCause
}
/** The longest name of a block, without the spaces around it. The screen asks this before AI starts. */
export const BLOCK_NAME_LIMIT = 80
/** The internal name is reserved or could not be checked; `message` is translated. */
export type BlockNameRefusal = { status: "refused"; reason: "name"; message: string }
