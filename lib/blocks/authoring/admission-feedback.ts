import type { BlockAdmissionRule } from "./registration"

/** Finite public causes; developer diagnostics stay in the server/CLI Error. */
export const ADMISSION_CAUSES = {
  "unnamed-list": "top-level-items",
  "heading-tag": "heading-as",
  "title-role": "title-contract",
  "opener-title": "title-contract",
  "parent-missing": "heading-floor-parent",
  "parent-invalid": "heading-floor-parent",
  "parent-page": "heading-floor-parent",
  "outline-parent": "heading-outline",
  "outline-item": "heading-outline",
  "outline-cycle": "heading-outline",
  "outline-overflow": "heading-outline",
} as const satisfies Record<string, BlockAdmissionRule>
export type AdmissionCause = keyof typeof ADMISSION_CAUSES
export type AdmissionRefusal = {
  status: "refused"
  reason: "admission"
  rule: BlockAdmissionRule
  cause: AdmissionCause
}
/** The internal name is reserved or could not be checked; `message` is translated. */
export type BlockNameRefusal = { status: "refused"; reason: "name"; message: string }

export type HeadingWarning = "count" | "order"
export const HEADING_WARNING_RESULT = "BLOCK_HEADING_WARNINGS:"
export function headingWarningMessage(
  warnings: readonly HeadingWarning[] | undefined,
  translate: (key: `headingWarnings.${HeadingWarning}`) => string
): string | undefined {
  const text = (["count", "order"] as const)
    .filter((flag) => warnings?.includes(flag))
    .map((flag) => translate(`headingWarnings.${flag}`))
    .join(" ")
  return text || undefined
}
