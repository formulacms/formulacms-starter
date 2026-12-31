import { RELEASE_PROVENANCE_EXCEPTIONS } from "../../scripts/check-release-provenance"

/** Pure update decisions. Inputs describe the current child, not the target. */
export type SharedRegistry = {
  id: string
  manifest: string
  childManifest: string
  generated: string[]
  regenerate: string
  check: string
  rule: string
}
export type PathRule = { id: string; paths: string[]; rule: string }
export type UpgradeOwnershipManifest = {
  sharedRegistries: SharedRegistry[]
  pathRules: PathRule[]
  defaultRule: string
  engineOwnedPaths: string[]
  ownerOwnedPaths: string[]
  releaseOnlyPaths: string[]
}
export type UpgradePathClass = "owner" | "generated" | "shared" | "tool-rewritten" | "engine"
export type UpgradePathClassification = {
  class: UpgradePathClass
  action: "keep-and-list" | "replace" | "regenerate" | "merge-and-list"
  rule: string
  listing: "kept" | "replaced-unchanged" | "restored" | "exception" | "shared" | "none"
  registryId?: string
  reason?: "missing" | "unchanged" | "exception" | "changed" | "unsupported"
}
export type ChildProvenance = {
  files: readonly { target: string; outputSha256: string }[]
  exceptions: readonly { id: string; paths: readonly string[] }[]
}
export type ChildHashes = Readonly<Record<string, string | null | "unsupported">>

const additionalGenerated = new Set([
  "lib/site/parts.generated.tsx", "app/site-styles.generated.css", "lib/site/chrome.generated.tsx",
  "lib/site/fonts.generated.ts", "lib/site/scripts.generated.ts", "lib/site/text.generated.ts", "convex/lib/siteTables.generated.ts",
])
/** Files that tools write in a child: the installer's two records, the record of the updates and AGENTS.md. */
const toolRewritten = new Set([
  "AGENTS.md",
  ".formulacms/creation-receipt.json",
  ".formulacms/post-create-baseline.json",
  ".formulacms/update.json",
])
export function registryFor(manifest: UpgradeOwnershipManifest, id: string): SharedRegistry | undefined {
  return manifest.sharedRegistries.find((registry) => registry.id === id)
}
export function classifyUpgradePath(
  manifest: UpgradeOwnershipManifest,
  path: string,
  assetPaths: readonly string[],
  provenance: ChildProvenance,
  hashes: ChildHashes
): UpgradePathClassification {
  if (path.startsWith("site/")) return { class: "owner", action: "keep-and-list", listing: "kept", rule: "Site files are kept and listed." }
  const unsupported = hashes[path] === "unsupported"
  const registry = manifest.sharedRegistries.find((entry) => entry.generated.includes(path))
  if (registry || additionalGenerated.has(path) || path.startsWith("convex/_generated/"))
    return { class: "generated", action: unsupported ? "keep-and-list" : "regenerate", listing: unsupported ? "kept" : "none", rule: "Regenerate this file.", ...(registry ? { registryId: registry.id } : {}) }
  if (assetPaths.includes(path)) return { class: "owner", action: "keep-and-list", listing: "kept", rule: "Recorded block assets are kept and listed." }
  const shared = manifest.pathRules.find((entry) => (entry.id === "package-json" || entry.id === "pnpm-lock") && entry.paths.includes(path))
  if (shared) return { class: "shared", action: unsupported ? "keep-and-list" : "merge-and-list", listing: unsupported ? "kept" : "shared", rule: shared.rule }
  if (toolRewritten.has(path)) return { class: "tool-rewritten", action: "keep-and-list", listing: "kept", rule: "Tools rewrite this file; keep and list it." }
  const hash = hashes[path]
  const shipped = provenance.files.find((file) => file.target === path)?.outputSha256
  const exception = RELEASE_PROVENANCE_EXCEPTIONS.some((entry) => entry.id === "self-referential-release-metadata" && (entry.paths as readonly string[]).includes(path))
  const reason = hash === "unsupported" ? "unsupported" : hash === null ? "missing" : exception ? "exception" : hash !== undefined && hash === shipped ? "unchanged" : "changed"
  return { class: "engine", action: reason === "missing" || reason === "exception" || reason === "unchanged" ? "replace" : "keep-and-list", listing: reason === "missing" ? "restored" : reason === "exception" ? "exception" : reason === "unchanged" ? "replaced-unchanged" : "kept", rule: manifest.defaultRule, reason }
}
