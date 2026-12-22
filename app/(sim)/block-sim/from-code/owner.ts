import "server-only"
import { notFound } from "next/navigation"
import { requireInstallationOwner } from "@/lib/owner-server"

// Create's own check and message: Preview converts and stores the paste too.
const ownerOnly = "Only the installation owner can create blocks."

export async function requirePreviewOwner() {
  await requireInstallationOwner(ownerOnly)
}

/** The preview page answers a refused caller as a missing page; other errors stay. */
export async function previewOwnerOrNotFound() {
  try {
    await requirePreviewOwner()
  } catch (error) {
    if (error instanceof Error && error.message === ownerOnly) notFound()
    throw error
  }
}
