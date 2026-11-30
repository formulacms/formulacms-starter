import { REGISTERED_BLOCK_TYPES } from "./index"

// Server-safe owned dispatch inventory. The registry test binds these finite
// choices to the actual React dispatch without importing React into Convex.
const defaultRendererTypes: readonly string[] = REGISTERED_BLOCK_TYPES

export function hasOwnedBlockPresentationRenderer(
  type: string,
  id: string
): boolean {
  return defaultRendererTypes.includes(type) && id === "default"
}
