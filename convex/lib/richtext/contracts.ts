import {
  PROFILE_SPECS,
  type ProfileSpec,
  type RichTextProfile,
} from "./profiles"

export type FieldContract = "title" | RichTextProfile
export type HeadingRole = "blockTitle" | "itemTitle"
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

export interface FieldAddress {
  blockType: string
  fieldPath: string
}

export type RichTextContractConfig = {
  contract?: FieldContract
  /** Compatibility alias for the three pre-existing profiles. */
  profile?: RichTextProfile
  /** `level` is the start level of a new title; a saved title keeps its own. */
  heading?: { role: HeadingRole; parent?: string; level?: HeadingLevel }
  /** The page form shows a small editor for this short text. FormulaCMS writes it in new blocks. */
  smallEditor?: true
  /** The sentence that a visitor agrees to in a form. Only a person writes it: AI never writes or translates it, and no language takes it from another. */
  consent?: true
}

export interface ResolvedFieldContract {
  contract: FieldContract
  profile?: RichTextProfile
  headingRole: HeadingRole
  headingDefaultLevel: HeadingLevel
  parent?: string
  spec: ProfileSpec
}

const TITLE_MARKS = [
  "bold",
  "italic",
  "strike",
  "underline",
  "highlight",
  "subscript",
  "superscript",
] as const

const TITLE_SPEC: ProfileSpec = {
  nodes: new Set(["doc", "heading", "text", "hardBreak"]),
  marks: new Set(TITLE_MARKS),
  headingLevels: new Set([1, 2, 3, 4, 5, 6]),
}

export function isHeadingLevel(value: unknown): value is HeadingLevel {
  return TITLE_SPEC.headingLevels.has(value as HeadingLevel)
}

export function contractSpec(contract: FieldContract): ProfileSpec {
  return contract === "title" ? TITLE_SPEC : PROFILE_SPECS[contract]
}

export function resolveFieldContract(
  value: FieldContract | RichTextContractConfig
): ResolvedFieldContract {
  const config = typeof value === "string" ? { contract: value } : value
  if (config.contract && config.profile && config.contract !== config.profile) {
    throw new Error(
      `Rich-text contract "${config.contract}" conflicts with profile "${config.profile}"`
    )
  }
  const contract = config.contract ?? config.profile
  if (!contract) {
    throw new Error("Rich-text fields require a contract or legacy profile")
  }
  if (config.heading && contract !== "title") {
    throw new Error("Heading role configuration is only valid for title fields")
  }
  const headingRole = config.heading?.role ?? "blockTitle"
  return {
    contract,
    profile: contract === "title" ? undefined : contract,
    headingRole,
    headingDefaultLevel:
      config.heading?.level ?? (headingRole === "itemTitle" ? 3 : 2),
    parent: config.heading?.parent,
    spec: contractSpec(contract),
  }
}

export function normalizeFieldPath(fieldPath: string): string {
  return fieldPath
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter((segment) => !/^\d+$/.test(segment))
    .join(".")
}
