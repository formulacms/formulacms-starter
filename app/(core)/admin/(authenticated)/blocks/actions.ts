"use server"

import type { AdmissionRefusal } from "@/lib/blocks/authoring/admission-feedback"
import { assertNameUnused } from "@/lib/blocks/authoring/name-reservation"
import { blockNameAdminMessage, admissionRefusal, withBlockAdmissionResult } from "@/lib/blocks/authoring/write-action"

import { withBlockWriteAction, withBlockWriteTextAction } from "@/lib/blocks/authoring/write-action"
import { revalidatePath } from "next/cache"
import { fetchMutation } from "convex/nextjs"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import {
  fetchAuthMutation,
  fetchAuthQuery,
  requireAuth,
} from "@/lib/auth/server"
import { requireInstallationOwner } from "@/lib/owner-server"
import { convexConnectionFailed } from "@/lib/convex-connection"
import { BLOCK_DELETE_PROOF, signLocalAiAudit } from "@/convex/lib/localAiAuditProof"
import { blockWriteProblem } from "@/lib/blocks/authoring/write-messages"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import type { BlockPresentationCatalog } from "@/convex/lib/blocks/presentationResolution"
import type { RenamedBlock, UpdatedBlock } from "@/lib/blocks/authoring/persist"
import { BlockDeletionGateError, runBlockGate, runDeletionGate } from "./gate"
import { shouldForceBlockDeletionGateFailure } from "@/lib/blocks/verification"
import { readBlockModelSourceRevision } from "@/lib/blocks/authoring/model-source-revision"
import { assertBlockNotArchived } from "@/lib/site/paths"

function assertLocalBlockWrite(): void {
  assertLocalDevelopment("Block edits")
}

import type { DeleteBlockResult as ServiceDeleteBlockResult } from "@/lib/blocks/authoring/service"

/** The Delete guard's refusal codes come back as values, so the owner sees a
 * plain, translated message (by `reason`) instead of a raw server error. The
 * `message` keeps the stable code for non-UI callers. */
const DELETE_REFUSALS = {
  BLOCK_TYPE_REFERENCED_BY_PUBLICATION: "referenced",
  BLOCK_USAGE_CHECK_INCOMPLETE: "incomplete",
  // A stored usage count that cannot be read is also an unfinished check.
  INVALID_BLOCK_PUBLICATION_USAGE: "incomplete",
  UNAUTHENTICATED: "signed_out",
} as const

export type DeleteBlockResult =
  | ServiceDeleteBlockResult
  | {
      status: "blocked"
      reason: (typeof DELETE_REFUSALS)[keyof typeof DELETE_REFUSALS]
      message: string
    }
  /** The code does not type-check without the block; `files` still use it. */
  | { status: "blocked"; reason: "code"; files: string[] }
  | { status: "blocked"; reason: "signed_out" }
  /** The backend did not take the delete (see `withConfirmedBlockWrite`). */
  | { status: "blocked"; reason: "earlier" | "unknown" | "kept" }
  /** Any other error. Its text stays in the terminal. */
  | { status: "blocked"; reason: "failed" }

/** Convex Auth says "not signed in" also when Convex cannot be reached. This read
 * tells the two apart, because it throws the error of the connection. */
async function convexIsUnreachable() {
  return fetchAuthQuery(api.auth.isAuthenticated, {}).then(() => false, convexConnectionFailed)
}

/** The reads of a delete after its type check, which can outlive the 60-second
 * login of this request. Call it only after the owner check: it signs that check
 * for this one delete. The right stays in this closure, never in the browser or a
 * log. Without the secret the delete reads with the login. */
async function deleteStateReader(type: string, authId: string) {
  if (!process.env.CONTACT_IP_PROOF_SECRET) return undefined
  const right = { type, authId, deleteId: crypto.randomUUID() }
  const { auditProofExpiresAt, auditProofSignature } = await signLocalAiAudit(
    { proof: BLOCK_DELETE_PROOF, ...right },
    // Convex accepts 10 minutes; the two clocks may differ a little.
    { expiresAt: Date.now() + 9 * 60_000 }
  )
  return () =>
    fetchMutation(api.cms.blockLibrary.readBlockDeleteState, { ...right, auditProofExpiresAt, auditProofSignature })
}

// Deferred on purpose: the authoring graph is heavy (it pulls in the scaffolder
// and its template fs work) and is only ever reachable in local development, so
// it stays in a lazy chunk behind the gate above rather than loading with this
// action module. It must NOT carry `turbopackIgnore` — that leaves the "@/"
// alias in the emitted chunk for raw Node to resolve, which throws
// "Cannot find package '@/lib'" at call time.
async function loadBlockAuthoring() {
  assertLocalBlockWrite()
  return import("@/lib/blocks/authoring/persist")
}

async function loadBlockService() {
  assertLocalBlockWrite()
  return import("@/lib/blocks/authoring/service")
}

/**
 * Archive or restore a Block Type: a change of the blocks manifest, so local
 * development only, even when called by ID. The live site gets it with the code.
 * "blocked": a page uses the block, or the check of the pages is not complete.
 */
export async function setBlockArchivedAction({
  type,
  archived,
}: {
  type: string
  archived: boolean
}): Promise<{ status: "done" | "blocked" }> {
  await requireAuth("Sign in to manage blocks.")
  assertLocalBlockWrite()
  await requireInstallationOwner("Only the installation owner can edit blocks.")
  const { setBlockArchived, BlockArchiveNotTakenError } =
    await loadBlockAuthoring()
  try {
    await withBlockWriteAction(() =>
      setBlockArchived(type, archived, {
        address: process.env.NEXT_PUBLIC_CONVEX_URL,
        read: async () =>
          (await fetchAuthQuery(api.cms.blocks.getBlockAuthoringState, {}))
            ?.archivedTypes,
        readUsage: () =>
          fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type }),
      })
    )
  } catch (error) {
    if (
      error instanceof ConvexError &&
      (error.data === "BLOCK_TYPE_REFERENCED_BY_PUBLICATION" ||
        error.data === "BLOCK_USAGE_CHECK_INCOMPLETE")
    )
      return { status: "blocked" }
    // The button shows its own short message; the reason stands here.
    if (error instanceof BlockArchiveNotTakenError) console.error(error.message)
    throw error
  }
  revalidatePath("/admin/blocks")
  revalidatePath(`/admin/blocks/${type}`)
  return { status: "done" }
}

/** Curate presentation choices through the trusted effective catalog. */
export async function setPresentationArchivedAction(args: {
  type: string
  presentationId: string
  archived: boolean
  expectedCatalogRevision: string
}): Promise<BlockPresentationCatalog> {
  await requireAuth("Sign in to manage blocks.")
  assertLocalBlockWrite()
  await requireInstallationOwner("Only the installation owner can edit blocks.")
  await withBlockWriteAction(async () => assertBlockNotArchived(args.type))
  const catalog = await fetchAuthMutation(
    api.cms.blocks.setPresentationArchived,
    args
  )
  revalidatePath("/admin/blocks")
  revalidatePath(`/admin/blocks/${args.type}`)
  return catalog
}

/**
 * Mark or unmark a block type for shipping to formulacms-starter (engine-only
 * curation). Writes the committed `scripts/starter/ship-list.json` selection —
 * a release-generation input, deliberately kept out of the starter (ADR-0025),
 * so this is a local-development file write like rename/delete, but without the
 * typecheck/rollback gates since it only edits a string array.
 */
export async function setStarterShippedAction({
  type,
  shipped,
}: {
  type: string
  shipped: boolean
}): Promise<void> {
  await requireAuth("Sign in to manage blocks.")
  assertLocalBlockWrite()
  await requireInstallationOwner(
    "Only the installation owner can curate starter Block Types."
  )
  const { setStarterShipped } = await import("@/lib/blocks/starter-ship")
  await withBlockWriteAction(() => setStarterShipped(type, shipped))
  revalidatePath("/admin/blocks")
  revalidatePath(`/admin/blocks/${type}`)
}

export async function renameBlockAction({
  type,
  label,
}: {
  type: string
  label: string
}): Promise<RenamedBlock | AdmissionRefusal> {
  await requireAuth("Sign in to edit blocks.")
  assertLocalBlockWrite()
  await requireInstallationOwner("Only the installation owner can edit blocks.")
  return withBlockAdmissionResult(async () => {
    const { renameBlockMetadata } = await loadBlockAuthoring()

    const result = await withBlockWriteAction(() =>
      renameBlockMetadata(type, label)
    )

    revalidatePath("/admin/blocks")
    revalidatePath(`/admin/blocks/${result.type}`)

    return result
  })
}

export async function deleteBlockAction({
  type,
}: {
  type: string
}): Promise<DeleteBlockResult> {
  try {
    await requireAuth("Sign in to edit blocks.")
  } catch {
    if (await convexIsUnreachable()) return { status: "blocked", reason: "earlier" }
    return { status: "blocked", reason: "signed_out" }
  }
  assertLocalBlockWrite()
  const owner = await requireInstallationOwner("Only the installation owner can edit blocks.").catch(async (error) => {
    if (await convexIsUnreachable()) return null
    throw error
  })
  if (!owner) return { status: "blocked", reason: "earlier" }
  const readStateAfterGate = await deleteStateReader(type, owner.authId)
  const {
    deleteBlockModelForCurrentRequest,
    BlockArchiveNotTakenError,
    SystemBlockDeletionError,
  } = await loadBlockService()
  let result: DeleteBlockResult
  let filesWritten = false
  try {
    result = await withBlockWriteAction(() =>
      deleteBlockModelForCurrentRequest(
        { type },
        {
          assertRetirementAllowed: (type) =>
            fetchAuthQuery(
              api.cms.blockLibrary.assertBlockTypeRetirementAllowed,
              {
                type,
              }
            ),
          readRetirementUsage: (type) =>
            fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, {
              type,
              forRetirement: true,
            }),
          runDeletionGate: () => {
            filesWritten = true
            return runDeletionGate(type)
          },
          backendAddress: process.env.NEXT_PUBLIC_CONVEX_URL,
          readBackendTypes: async () =>
            (await fetchAuthQuery(api.cms.blocks.getBlockAuthoringState, {}))
              ?.installedTypes,
          readStateAfterGate,
          forceGateFailure: shouldForceBlockDeletionGateFailure,
        },
        process["cwd"]()
      )
    )
  } catch (error) {
    // Convex stopped during the reads before the first write.
    if (!filesWritten && convexConnectionFailed(error))
      return { status: "blocked", reason: "earlier" }
    // System blocks are never deleted (ADR-0045 amendment, 2026-11-22).
    if (error instanceof SystemBlockDeletionError)
      return { status: "blocked", reason: "system", message: error.message }
    // The files are back. The screen names a file; the terminal has the errors.
    if (error instanceof BlockDeletionGateError) {
      console.error(error.message)
      return { status: "blocked", reason: "code", files: error.files }
    }
    if (error instanceof BlockArchiveNotTakenError && error.reason !== "stale") {
      // The screen does not name the file that another program changed.
      if (error.reason === "kept") console.error(error.message)
      return { status: "blocked", reason: error.reason }
    }
    if (
      error instanceof ConvexError &&
      typeof error.data === "string" &&
      Object.hasOwn(DELETE_REFUSALS, error.data)
    )
      return {
        status: "blocked",
        reason: DELETE_REFUSALS[error.data as keyof typeof DELETE_REFUSALS],
        message: error.data,
      }
    // The screen has a sentence for this refusal of ours.
    if (blockWriteProblem(error)) throw error
    console.error(error)
    return { status: "blocked", reason: "failed" }
  }
  if (result.status === "blocked") return result
  revalidatePath("/admin/blocks")
  revalidatePath(`/admin/blocks/${result.type}`)
  revalidatePath(`/block-sim/${result.type}`)
  return result
}

/** Validate a manually authored model for review without writing source or content. */
export async function reviewBlockModelAction({
  specJson,
  expectedType,
  expectedSourceRevision,
}: {
  specJson: string
  expectedType: string
  expectedSourceRevision: string
}): Promise<
  | AdmissionRefusal
  | { status: "reviewed"; specJson: string }
  | {
      status: "refused"
      reason: "stale_source" | "wrong_type" | "invalid_spec"
    }
> {
  await requireAuth("Sign in to review Block models.")
  assertLocalBlockWrite()
  await requireInstallationOwner(
    "Only the installation owner can review Block models."
  )
  async function baseIsCurrent() {
    if (
      !new Set<string>(REGISTERED_BLOCK_TYPES).has(expectedType) ||
      !/^[a-f0-9]{64}$/.test(expectedSourceRevision ?? "")
    )
      return false
    try {
      return (
        (await readBlockModelSourceRevision(expectedType)) ===
        expectedSourceRevision
      )
    } catch {
      return false
    }
  }
  const stale = { status: "refused", reason: "stale_source" } as const
  if (!(await baseIsCurrent())) return stale
  const { parseBlockSpecJson } = await loadBlockAuthoring()
  const { readStoredBlockSpec } = await loadBlockService()
  let spec
  try {
    spec = parseBlockSpecJson(specJson, { stored: await readStoredBlockSpec(expectedType) })
  } catch (error) {
    if (!(await baseIsCurrent())) return stale
    return await admissionRefusal(error) ?? { status: "refused", reason: "invalid_spec" }
  }
  if (!(await baseIsCurrent())) return stale
  if (spec.type !== expectedType)
    return { status: "refused", reason: "wrong_type" }
  return { status: "reviewed", specJson: JSON.stringify(spec) }
}

export async function updateBlockAction({
  specJson,
  expectedType,
  expectedSourceRevision,
}: {
  specJson: string
  expectedType: string
  expectedSourceRevision: string
}): Promise<UpdatedBlock | AdmissionRefusal | { status: "refused"; reason: "stale_source" }> {
  await requireAuth("Sign in to edit blocks.")
  assertLocalBlockWrite()
  await requireInstallationOwner("Only the installation owner can edit blocks.")
  return withBlockAdmissionResult(async () => {
    const { updateBlockModel } = await loadBlockService()
    const result = await withBlockWriteTextAction(() =>
      updateBlockModel(
        { specJson, expectedType, expectedSourceRevision },
        {
          readUsage: (type) =>
            fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type }),
          runModelGate: (type) => runBlockGate(type),
        },
        process["cwd"]()
      )
    )

    if ("status" in result) return result
    revalidatePath("/admin/blocks")
    revalidatePath(`/admin/blocks/${result.type}`)
    revalidatePath(`/block-sim/${result.type}`)
    return result
  })
}

export async function duplicateBlockAction(type: string, revision: string, name: string) {
  try {
    await requireAuth("Sign in to manage blocks.")
    assertLocalBlockWrite()
    await requireInstallationOwner("Only the installation owner can edit blocks.")
    if (!(REGISTERED_BLOCK_TYPES as readonly string[]).includes(type))
      return { reason: "source" } as const
    const { duplicateBlock } = await import("@/lib/blocks/authoring/duplicate")
    const result = await duplicateBlock(type, revision, name, {
      catalog: () => fetchAuthQuery(api.cms.blocks.getPresentationCatalog, {}),
      unused: async (key) => {
        await assertNameUnused(key, (type) =>
          fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type }))
        return true
      },
    })
    if ("type" in result) {
      revalidatePath("/admin/blocks")
      revalidatePath(`/admin/blocks/${result.type}`)
      const { bringBlockToConvex } = await import("@/lib/blocks/authoring/readiness")
      void bringBlockToConvex(process["cwd"](), result.type)
    }
    return result
  } catch (error) {
    const message = await blockNameAdminMessage(error)
    if (message) return { reason: "nameRefusal", field: message } as const
    return { reason: "failed" } as const
  }
}
