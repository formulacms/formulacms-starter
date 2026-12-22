import type { AdditiveSpec } from "../additive"
import type { FirstCopyItem } from "./index"

/**
 * Core part B: the two site manifests, read by the block and content-type
 * syncs. They start with no entries; the library blocks (L1c) and the Page
 * content type (L2a) add the first ones through their own fragments. Part C
 * adds the style templates to this fragment (C4).
 */
export const coreItems: readonly FirstCopyItem[] = [
  {
    kind: "manifest",
    name: "blocks",
    template: "blocks.manifest.json",
    required: true,
    files: [{ to: "site/blocks.manifest.json", from: "lib/site/templates/blocks.manifest.json" }],
  },
  {
    kind: "manifest",
    name: "content-types",
    template: "content-types.manifest.json",
    required: true,
    files: [{ to: "site/content-types.manifest.json", from: "lib/site/templates/content-types.manifest.json" }],
  },
]

/** Token names and text keys that the additive step appends. Part C (C4) adds the real template here. */
export const coreAdditive: readonly AdditiveSpec[] = []
