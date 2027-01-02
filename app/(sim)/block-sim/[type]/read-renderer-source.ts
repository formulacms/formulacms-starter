"use server"

import { blockPaths, assertBlockNotArchived, assertSiteBlockWritable } from "@/lib/site/paths"

import { readSpacingScreenSizes } from "@/lib/blocks/visual-tweak/spacing-theme"
import { readFile } from "node:fs/promises"
import path from "node:path"
import {
  BlockArchiveNotTakenError,
  writeBlockFileAtomically,
  withBlockWrite,
} from "@/lib/blocks/authoring/write-lock"
import { blockWriteAdminMessage } from "@/lib/blocks/authoring/write-action"
import { revalidatePath } from "next/cache"
import { fetchMutation } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { BLOCK_BACKGROUND_PROOF, signLocalAiAudit } from "@/convex/lib/localAiAuditProof"
import { fetchAuthMutation } from "@/lib/auth/server"
import type { BackgroundBatch } from "@/lib/blocks/visual-tweak/background-picture"
import type { BackgroundBackend } from "@/lib/blocks/visual-tweak/background-save"
import { asBlockWriteRefusal } from "@/lib/place"
import { requireInstallationOwner } from "@/lib/owner-server"
import { DESIGN_SYSTEM_ROUTE } from "@/config/block-simulator"
import {
  sampleDefinitionFile,
  sampleValueChanges,
  type SampleValueBatch,
} from "@/lib/blocks/authoring/sample-values"
import { hashTweakSource } from "@/lib/blocks/visual-tweak/class-operations"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { blockDefinitionProblems } from "@/convex/lib/definitions/blocks"
import { createSampleBlock } from "@/lib/blocks/sample"
import { walkValue } from "@/convex/lib/blocks/walk"
import { isEditorialTextPrimitive } from "@/convex/lib/blocks/primitives"
import {
  resolveFieldContract,
  type RichTextContractConfig,
} from "@/convex/lib/richtext/contracts"
import { validateStrict } from "@/convex/lib/richtext/strict"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import {
  applySpacingTweak,
  isSpacingAxis,
  isSpacingSuffix,
} from "@/lib/blocks/visual-tweak/write"
import type {
  SpacingAxis,
  TypographyProperty,
} from "@/lib/blocks/visual-tweak/write"
import {
  spacingBatchEditId,
  type SpacingBatchEdit,
  type SpacingBatchRowResult,
} from "./spacing-batch"

import {
  describeSpacingTweak,
  type VisualTweakDiff,
} from "@/lib/blocks/visual-tweak/diff"
import {
  addedBackground,
  applyClassOperationFileBatch,
  undoClassOperationCheckpoint,
} from "@/lib/blocks/visual-tweak/class-operation-files"
import type { ClassTweakDiff } from "@/lib/blocks/visual-tweak/class-operations"

import { readTweakTargets } from "./read-tweak-targets"
import type { TweakTargetMetadata } from "./tweak-target"

async function freshTweakTargets(
  type: string,
  expectedHash: string
): Promise<TweakTargetMetadata[]> {
  const targets = await readTweakTargets(type)
  return targets.every((target) => target.sourceHash === expectedHash)
    ? targets
    : []
}

function assertLocalRendererWrite(): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Renderer edits are only available in local development.")
  }
}

/*
 * The async verify/rollback machinery that used to live here belonged to the
 * site-wide token path only: a spacing tweak is a single utility swap that
 * cannot break `tsc`, so it never ran the gate. That path was retired in Plan
 * 033 Phase 2 (ADR-0046), and with it `scheduleRendererVerify` and the status
 * poll it fed — nothing wrote a status any more, so the poll could only ever
 * answer "unknown".
 */

/** A single contextual visual tweak the editor asks the server to persist.
 *  Spacing edits patch one utility on one element in the renderer `.tsx`.
 *  The typography variant is kept so a stale client still typechecks, but it is
 *  refused here: site-wide token edits moved to `/admin/design-system` in Plan
 *  033 Phase 2 (ADR-0046). */
export type VisualTweakInput =
  | {
      type: string
      kind: "spacing"
      path: string
      axis: SpacingAxis
      suffix: string
    }
  | {
      type: string
      kind: "typography"
      role: string
      property: TypographyProperty
      value: string
    }

export type ApplyVisualTweakResult =
  | {
      ok: true
      diff: VisualTweakDiff
      /** Repo-relative files the write touched (for the operator + git-diff). */
      files: string[]
      version: number
    }
  | { ok: false; error: string }

/**
 * Apply a contextual visual tweak surgically (ADR-0030, + the 2026-07-06
 * perf addendum).
 *
 * Reads the one renderer `.tsx`, computes the before/after diff, performs the
 * byte-level string edit, and writes it. Only spacing reaches this point —
 * site-wide token edits are refused and belong to `/admin/design-system`
 * (ADR-0046).
 *
 * **Spacing skips the heavy gate by design (ADR-0030 addendum):**
 * - A spacing tweak is a single Tailwind
 *   utility swap on an existing, hand-authored `className` literal (`py-section`
 *   → `py-16`): it is not code generation, cannot change the type surface, and
 *   cannot break `tsc` or `verify-block`. The heavy gate (~27–45s of subprocess
 *   work) exists to catch broken *AI-generated whole renderers*; running it per
 *   nudge was the interactive-latency bug. Validation reduces to "the surgical
 *   edit produced a well-formed change" — `applySpacingTweak` already returns
 *   `null`/no-op when it can't locate or the class is dynamic, so a malformed
 *   target never reaches disk. This makes the write sub-100ms, so the editor can
 *   debounce it behind an instant in-iframe optimistic preview.
 *
 * Dev-only and block-author-gated, like the other renderer writes here.
 */
export async function applyVisualTweakAction(
  input: VisualTweakInput
): Promise<ApplyVisualTweakResult> {
  try {
    assertLocalRendererWrite()
    await requireInstallationOwner(
      "Only the installation owner can edit block styling."
    )
    if (!(INSTALLED_BLOCK_TYPES as string[]).includes(input.type)) {
      return { ok: false, error: `Unknown block type: ${input.type}` }
    }

    // Site-wide token edits are no longer part of this action (ADR-0046).
    // A stale client is refused and told where the work moved, rather than
    // served by a writer that cannot name what it would change.
    if (input.kind !== "spacing") {
      return {
        ok: false,
        error: DESIGN_SYSTEM_ROUTE
          ? "Text sizes and line heights are changed on the design-system page " +
            "now, where you can see what else moves and undo it. Open " +
            `${DESIGN_SYSTEM_ROUTE}.`
          : "Text sizes and line heights are site-wide settings and " +
            "cannot be changed in the block simulator.",
      }
    }
    if (!isSpacingAxis(input.axis) || !isSpacingSuffix(input.suffix)) {
      return { ok: false, error: "Invalid spacing input." }
    }

    const root = process.cwd()
    assertSiteBlockWritable(input.type, root)
    return await withBlockWrite(
      root,
      { block: input.type, source: "block-lab:spacing" },
      async () => {
        assertBlockNotArchived(input.type, root)
        const target = {
          file: blockPaths(input.type, root).renderer,
        }
        const absolute = path.join(/* turbopackIgnore: true */ process.cwd(), target.file)
        const source = await readFile(absolute, "utf-8")

        const diff = describeSpacingTweak(
          source,
          target.file,
          input.path,
          input.axis,
          input.suffix
        )
        if (!diff) {
          return {
            ok: false,
            error:
              "No change to apply — the target couldn't be located, its className " +
              "is dynamic, or the value already matches.",
          }
        }

        const next = applySpacingTweak(
          source,
          input.path,
          input.axis,
          input.suffix
        )
        if (next === null || next === source) {
          return { ok: false, error: "No change to apply." }
        }

        writeBlockFileAtomically(root, target.file, next)
        // Spacing = surgical utility swap → skip verification (see docstring). The
        // site-wide token path that used to run an async typecheck + rollback here
        // is gone; `/admin/design-system` owns that work and its own recovery.

        revalidatePath(`/block-sim/${input.type}`)
        revalidatePath(`/admin/blocks/${input.type}`)
        return {
          ok: true,
          diff,
          files: [target.file],
          version: Date.now(),
        }
      }
    )
  } catch (error) {
    return {
      ok: false,
      error:
        (await blockWriteAdminMessage(error)) ??
        (error instanceof Error
          ? error.message
          : `Could not apply visual tweak for ${input.type}`),
    }
  }
}

export type ApplySpacingBatchResult =
  | {
      ok: true
      applied: number
      skipped: number
      results: SpacingBatchRowResult[]
      files: string[]
      version: number
      checkpointId: string
      sourceHash: string
      sampleSourceHash?: string
      picturesRestored?: boolean
      targets: TweakTargetMetadata[]
      diffs: ClassTweakDiff[]
    }
  | {
      ok: false
      error: string
      code?: string
      results?: SpacingBatchRowResult[]
    }

/** Fresh file revision for the write race; drafted fields retain their own expected values. */
export async function readSampleSourceAction(
  type: string
): Promise<{ ok: true; sourceHash: string } | { ok: false; error: string; code?: string }> {
  try {
    await requireAppearanceOwner(
      "Only the installation owner can edit block samples."
    )
    if (!(INSTALLED_BLOCK_TYPES as string[]).includes(type))
      return { ok: false, error: "Unknown block type." }
    return {
      ok: true,
      sourceHash: hashTweakSource(
        await readFile(
          path.join(/* turbopackIgnore: true */ process.cwd(), sampleDefinitionFile(type)),
          "utf8"
        )
      ),
    }
  } catch (error) {
    return {
      ok: false,
      code: appearanceFailureCode(error),
      error:
        (await blockWriteAdminMessage(error)) ??
        "Could not read block samples.",
    }
  }
}

class AppearanceWriteError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

async function requireAppearanceOwner(message: string) {
  if (process.env.NODE_ENV === "production")
    throw new AppearanceWriteError("local-only", "Renderer edits are only available in local development.")
  try {
    return await requireInstallationOwner(message)
  } catch (error) {
    if (error instanceof Error && error.message === message)
      throw new AppearanceWriteError("owner", message)
    throw error
  }
}

// Deferred: it brings the loader of the authoring files, which only a background picture needs.
const loadBackgroundSave = () => import("@/lib/blocks/visual-tweak/background-save")

/** What Convex has of this block, asked after a type check that can outlive the 60-second login of this request.
 * Call it only after the owner check: it signs that check for this one change (see `deleteStateReader`). Without the
 * secret it asks with the login. */
async function backgroundBackend(type: string, authId: string): Promise<BackgroundBackend> {
  const address = process.env.NEXT_PUBLIC_CONVEX_URL
  const ask = api.cms.blockLibrary.readBlockBackgroundState
  if (!process.env.CONTACT_IP_PROOF_SECRET)
    return { address, read: (withPhotos) => fetchAuthMutation(ask, { type, withPhotos }) }
  const its = { authId, changeId: crypto.randomUUID() }
  const { auditProofExpiresAt, auditProofSignature } = await signLocalAiAudit(
    { proof: BLOCK_BACKGROUND_PROOF, type, ...its },
    { expiresAt: Date.now() + 9 * 60_000 }
  )
  const right = { ...its, auditProofExpiresAt, auditProofSignature }
  return { address, read: (withPhotos) => fetchMutation(ask, { type, withPhotos, right }) }
}

function appearanceFailureCode(error: unknown) {
  // The screen says only that nothing was saved.
  if (error instanceof BlockArchiveNotTakenError) console.error(error.message)
  return error instanceof AppearanceWriteError
    ? error.code
    : asBlockWriteRefusal(error)?.problem.kind
}

async function validateSampleBatch(type: string, samples: SampleValueBatch): Promise<void> {
  if (typeof samples.sourceHash !== "string" || !Array.isArray(samples.edits))
    throw new Error("Invalid sample batch.")
  const definition = readBlockDefinition(type)
  if (!definition) throw new Error("Unknown block type.")
  if (definition.validator.kind !== "object") throw new Error("Invalid sample value.")
  const checkedDefinition = { ...definition, validator: definition.validator }
  const bases = new Map<string, unknown>()
  for (const edit of samples.edits) {
    if (!["en", "fr"].includes(edit.locale) || typeof edit.value !== "string" || typeof edit.expected !== "string")
      throw new Error("Invalid sample value.")
    const sample = createSampleBlock(
      type as Parameters<typeof createSampleBlock>[0],
      { locale: edit.locale }
    )
    let found = false
    const visit: Parameters<typeof walkValue>[2] = ({
      def,
      path: fieldPath,
      value,
    }) => {
      if (
        fieldPath.replace(/\[(\d+)\]/g, ".$1") !== edit.path ||
        !isEditorialTextPrimitive(def)
      )
        return
      found = true
      bases.set(JSON.stringify([edit.locale, edit.path]), value)
      if (def.kind === "richText") {
        const result = validateStrict(
          resolveFieldContract(def.config as RichTextContractConfig),
          edit.value
        )
        if (!result.ok) throw new Error(result.error)
      }
    }
    walkValue(definition.primary, sample.primary, visit, "primary")
    if ("items" in definition && definition.items)
      walkValue(
        definition.items,
        (sample as { items?: unknown }).items,
        visit,
        "items"
      )
    if (!found) throw new Error("This field is not editable sample text.")
  }
  const source = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), sampleDefinitionFile(type)), "utf8")
  if (hashTweakSource(source) !== samples.sourceHash)
    throw new AppearanceWriteError("hash-mismatch", "The sample source changed. Reload before saving.")
  const { insertions, localizedValues } = sampleValueChanges(source, samples.edits)
  for (const edit of insertions)
    if (bases.get(JSON.stringify([edit.locale, edit.path])) !== edit.expected)
      throw new AppearanceWriteError("hash-mismatch", "The sample source changed. Reload before saving.")
  const localizedSample = { ...definition.localizedSample }
  for (const { locale, key, value } of localizedValues)
    localizedSample[locale] = { ...localizedSample[locale], [key]: value }
  // Reuse the registry's pure definition check, without importing its storage
  // leaf. Compare with the current definition so unrelated problems do not
  // prevent a Save; only a new problem caused by these writes refuses it.
  const existing = new Set(
    blockDefinitionProblems({ definitions: { [type]: checkedDefinition } }).map(problem => JSON.stringify(problem))
  )
  if (blockDefinitionProblems({ definitions: { [type]: { ...checkedDefinition, localizedSample } } })
    .some(problem => !existing.has(JSON.stringify(problem))))
    throw new Error("Invalid sample value.")
}

/** Persist the complete draft with one atomic renderer and sample checkpoint. */
export async function applySpacingBatchAction({
  type,
  edits,
  samples,
  background,
  instead,
}: {
  type: string
  edits: SpacingBatchEdit[]
  samples?: SampleValueBatch
  background?: BackgroundBatch
  /** The checkpoint of the last Save: these edits take the place of all that it wrote in the renderer. */
  instead?: string
}): Promise<ApplySpacingBatchResult> {
  try {
    const owner = await requireAppearanceOwner(
      "Only the installation owner can edit block styling."
    )
    if (!(INSTALLED_BLOCK_TYPES as string[]).includes(type)) {
      return { ok: false, error: `Unknown block type: ${type}` }
    }
    if (samples) {
      try {
        await validateSampleBatch(type, samples)
      } catch (error) {
        if (error instanceof AppearanceWriteError || !(error instanceof Error) || "code" in error) throw error
        throw new AppearanceWriteError("invalid-sample", error.message)
      }
    }
    if (edits.length === 0 && !samples?.edits.length && !background && !instead)
      return { ok: false, code: "no-change", error: "No changes to save." }

    // The file/checkpoint helper owns the lock through promotion and rollback.
    return await (async () => {
      const batch = {
        root: process.cwd(),
        type,
        operations: edits,
        screenSizes: () => readSpacingScreenSizes(process.cwd()),
        samples,
        background,
        instead,
      }
      // The field of the picture is there since that Save, so only the renderer changes.
      const applied = background && !instead
        ? await (await loadBackgroundSave()).saveBackground(batch, {
            backend: await backgroundBackend(type, owner.authId),
            runGate: (await import("@/lib/blocks/authoring/gate")).runBlockGate,
          })
        : await applyClassOperationFileBatch(batch)
      if (!applied.ok) {
        return {
          ok: false,
          code: applied.code,
          error: applied.error,
          results: edits.map((edit) => ({
            id: spacingBatchEditId(edit),
            status: "skipped" as const,
            reason: applied.error,
          })),
        }
      }
      revalidatePath(`/block-sim/${type}`)
      revalidatePath(`/admin/blocks/${type}`)
      return {
        ok: true,
        applied: applied.applied,
        skipped: 0,
        results: edits.map((edit) => ({
          id: spacingBatchEditId(edit),
          status: "applied" as const,
        })),
        files: [
          applied.file,
          ...(samples?.edits.length || background ? [sampleDefinitionFile(type)] : []),
        ],
        version: Date.now(),
        checkpointId: applied.checkpointId,
        sourceHash: applied.sourceHash,
        ...(applied.sampleSourceHash
          ? { sampleSourceHash: applied.sampleSourceHash }
          : {}),
        targets: await freshTweakTargets(type, applied.sourceHash),
        diffs: applied.diffs,
      }
    })()
  } catch (error) {
    return {
      ok: false,
      code: appearanceFailureCode(error),
      error:
        (await blockWriteAdminMessage(error)) ??
        (error instanceof Error
          ? error.message
          : `Could not save spacing changes for ${type}`),
    }
  }
}

export type UndoSpacingBatchResult =
  | {
      ok: true
      files: string[]
      version: number
      sourceHash: string
      previousSourceHash: string
      sampleSourceHash?: string
      picturesRestored?: boolean
      picturesBefore?: { desktop: boolean; mobile: boolean }
      targets: TweakTargetMetadata[]
    }
  | { ok: false; error: string; code?: string }

export async function undoSpacingBatchAction({
  type,
  checkpointId,
}: {
  type: string
  checkpointId: string
}): Promise<UndoSpacingBatchResult> {
  try {
    const owner = await requireAppearanceOwner(
      "Only the installation owner can undo saved block styling."
    )
    if (!(INSTALLED_BLOCK_TYPES as string[]).includes(type)) {
      return { ok: false, error: `Unknown block type: ${type}` }
    }
    // The file/checkpoint helper owns the lock through promotion and rollback.
    return await (async () => {
      const receipt = { root: process.cwd(), type, checkpointId }
      const result = await addedBackground(receipt.root, type, checkpointId)
        ? await (await loadBackgroundSave()).undoBackground(receipt, await backgroundBackend(type, owner.authId))
        : await undoClassOperationCheckpoint(receipt)
      if (!result.ok) return { ok: false, code: result.code, error: result.error }
      revalidatePath(`/block-sim/${type}`)
      revalidatePath(`/admin/blocks/${type}`)
      return {
        ok: true,
        files: [result.file],
        picturesRestored: result.picturesRestored,
        picturesBefore: result.picturesBefore,
        version: Date.now(),
        sourceHash: result.sourceHash,
        previousSourceHash: result.previousSourceHash,
        ...(result.sampleSourceHash
          ? { sampleSourceHash: result.sampleSourceHash }
          : {}),
        targets: await freshTweakTargets(type, result.sourceHash),
      }
    })()
  } catch (error) {
    return {
      ok: false,
      code: appearanceFailureCode(error),
      error:
        (await blockWriteAdminMessage(error)) ??
        (error instanceof Error ? error.message : String(error)),
    }
  }
}
