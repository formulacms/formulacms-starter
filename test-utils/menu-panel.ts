import { isColumnPanel, type PanelTree } from "../convex/lib/menu"

/** Assert fixture shape at runtime while retaining its canonical or locale sections. */
export function expectLegacyPanel<B, L, K>(panel: PanelTree<B, L, K> | undefined) {
  if (!panel || isColumnPanel(panel))
    throw new Error("Expected a legacy panel fixture")
  return panel
}
