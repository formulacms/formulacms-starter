"use server"

import { api } from "@/convex/_generated/api"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { fetchAuthQuery, requireAuth } from "@/lib/auth/server"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"
import { convexConnectionFailed } from "@/lib/convex-connection"
import { requireInstallationOwner } from "@/lib/owner-server"

async function loadReadiness() {
  assertLocalDevelopment("Block edits")
  return import("@/lib/blocks/authoring/readiness")
}

/** The state of every block that is not archived. Null: not known, for example signed out. */
export async function readBlockStatesAction(): Promise<BlockStates | null> {
  const { blockStates } = await loadReadiness()
  try {
    // The query checks the installation owner.
    const answer = await fetchAuthQuery(api.cms.blocks.getBlockAuthoringState, {})
    return answer && await blockStates(process["cwd"](), answer)
  } catch (error) {
    return convexConnectionFailed(error) ? blockStates(process["cwd"](), null) : null
  }
}

/** "Try again": the same block, no AI, no block file is changed. */
export async function bringBlockToConvexAction(type: string): Promise<void> {
  await requireAuth("Sign in to manage blocks.")
  const { bringBlockToConvex } = await loadReadiness()
  await requireInstallationOwner("Only the installation owner can edit blocks.")
  void bringBlockToConvex(process["cwd"](), type)
}
