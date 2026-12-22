import type { Block } from "@/convex/lib/blocks"
import { INSTALLED_BLOCK_TYPES, type InstalledBlock } from "@/convex/lib/blocks"
export { createDefaultBlock } from "@/convex/lib/blocks"
// The lucide import and BLOCK_METADATA below are GENERATED from
// lib/blocks/blocks.manifest.json by `pnpm blocks:sync` (ADR-0021). Do not edit
// the regions between the @block-codegen markers by hand.
// @block-codegen:block-icons:start
import {
  FileText,
  Layers,
  Mail,
  type LucideIcon,
} from "lucide-react"
// @block-codegen:block-icons:end

export type BlockType = InstalledBlock["type"]
export type RegisteredBlockType = Block["type"]

/**
 * Closed union of picker section IDs. Blocks declare exactly one (no
 * multi-tagging) — a single-home picker is easier to scan, and the catalog is
 * authored as code so widening this later via PR is cheap. ADR-0016: new
 * blocks added by the block-author skill must pick an existing group;
 * introducing a new group is the exception and should be argued in the PR.
 */
export type BlockGroup =
  "heroes" | "cta" | "faq" | "features" | "forms" | "body-copy" | "misc"

export const BLOCK_GROUPS: { id: BlockGroup; label: string }[] = [
  { id: "heroes", label: "Heroes" },
  { id: "cta", label: "CTA" },
  { id: "faq", label: "FAQ" },
  { id: "features", label: "Features" },
  { id: "forms", label: "Forms" },
  { id: "body-copy", label: "Body copy" },
  { id: "misc", label: "Misc" },
]

/**
 * Provenance of a registered block. `system` = a reference block that ships
 * with formulacms (present since install); `user` = a block authored on this
 * site through the ADR-0019 funnel. Used by
 * the admin catalog to separate the shipped set from the owner's own blocks.
 * Every manifest entry declares its origin explicitly; the scaffolder stamps
 * `user` on every block it appends in an owner application.
 */
export type BlockOrigin = "system" | "user"

export type BlockMetadata = {
  label: string
  description: string
  icon: LucideIcon
  group: BlockGroup
  origin: BlockOrigin
}

/**
 * Display metadata for the installed authoring set. Registered stored content
 * may legitimately have no metadata after its Block Type is deselected.
 */
// @block-codegen:block-metadata:start
export const BLOCK_METADATA: Partial<Record<RegisteredBlockType, BlockMetadata>> &
  Record<BlockType, BlockMetadata> = {
  "contact-form": {
    label: "Contact Form",
    description: "A form for visitor messages.",
    icon: Mail,
    group: "forms",
    origin: "user",
  },
  "hero": {
    label: "Hero",
    description: "Introduce your page with a headline, image and buttons.",
    icon: Layers,
    group: "heroes",
    origin: "user",
  },
  "rich-text": {
    label: "Rich text",
    description: "Write text with headings, lists and links.",
    icon: FileText,
    group: "body-copy",
    origin: "user",
  },
}
// @block-codegen:block-metadata:end

/** @deprecated Choose INSTALLED_BLOCK_TYPES explicitly in new consumers. */
export const BLOCK_TYPES = INSTALLED_BLOCK_TYPES

/** A read view; the registered/installed metadata intersection above stays exact. */
export function readBlockMetadata(type: string): BlockMetadata | undefined {
  const metadata: Readonly<Partial<Record<string, BlockMetadata>>> =
    BLOCK_METADATA
  return metadata[type]
}
