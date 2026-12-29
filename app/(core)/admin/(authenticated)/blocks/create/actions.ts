"use server"

import type { AdmissionRefusal, BlockNameRefusal } from "@/lib/blocks/authoring/admission-feedback"
import { withBlockAdmissionResult, withBlockNameResult, withBlockWriteTextAction } from "@/lib/blocks/authoring/write-action"
import { revalidatePath } from "next/cache"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { api } from "@/convex/_generated/api"
import { assertNameUnused } from "@/lib/blocks/authoring/name-reservation"
import { fetchAuthQuery, requireAuth } from "@/lib/auth/server"
import { requireInstallationOwner } from "@/lib/owner-server"
import type { BlockSpec } from "@/lib/blocks/authoring/scaffold"
import type { PersistedBlock } from "@/lib/blocks/authoring/persist"
import type { BlockReferenceVariant } from "@/lib/blocks/authoring/reference"
import {
  DESIGN_WIDTH_REQUIRED,
  isDesignWidth,
} from "@/lib/blocks/authoring/design-width"
import { runBlockGate } from "../gate"
import { BLOCK_INPUT_CAPS } from "@/lib/blocks/authoring/contracts"
import { isReactPaste, REACT_PASTE_REFUSAL, type ReactPasteRefusal } from "@/lib/blocks/authoring/code/is-react-paste"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"

// Deferred on purpose (see the note in ../actions.ts): dev-only authoring code
// stays in a lazy chunk behind the gate. No `turbopackIgnore` — it would leave
// the "@/" alias unresolved for raw Node at call time.
async function loadBlockPersistence() {
  assertLocalDevelopment("Block creation")
  return import("@/lib/blocks/authoring/persist")
}

async function loadRecoverableBlockCreation() {
  assertLocalDevelopment("Block creation")
  return import("@/lib/blocks/authoring/create")
}

async function loadStyleValues() {
  assertLocalDevelopment("Block creation")
  return import("@/lib/blocks/authoring/style-values")
}

async function loadBlockReferences() {
  assertLocalDevelopment("Block creation")
  return import("@/lib/blocks/authoring/reference")
}

/**
 * The design a new block is created from, carried as `FormData` so the file
 * arrives at full resolution. `cssWidth` is the answer to "How wide was this
 * design made for?" and is required whenever a design is supplied — the
 * comparison baseline is meaningless without it.
 */
function readSourceReference(form: FormData | undefined): {
  file: File
  cssWidth: number
  variant: BlockReferenceVariant
} | null {
  if (!form) return null
  const snapshot = form.get("snapshot")
  if (snapshot == null) return null
  if (!(snapshot instanceof File)) {
    throw new Error("Snapshot file is required.")
  }
  if (!snapshot.type.startsWith("image/")) {
    throw new Error("Snapshot must be an image.")
  }

  const cssWidth = Number(form.get("cssWidth"))
  if (!isDesignWidth(cssWidth)) throw new Error(DESIGN_WIDTH_REQUIRED)

  const variant = form.get("variant")
  if (variant !== "desktop" && variant !== "mobile") {
    throw new Error("Pick either the desktop or the mobile design.")
  }

  return { file: snapshot, cssWidth, variant }
}

export async function persistGeneratedBlock(
  specJson: string,
  sourceReference?: FormData,
  rendererBody?: string | null,
  designStyle?: { declarations: string; paste: string }
): Promise<PersistedBlock | AdmissionRefusal | BlockNameRefusal> {
  return saveBlock<never>(async () => {
    const { parseBlockSpecJson } = await loadBlockPersistence()
    const spec = parseBlockSpecJson(specJson, { newBlock: true })
    const design = readSourceReference(sourceReference)
    let styleSource: string | undefined
    if (designStyle && rendererBody) {
      // The paste itself is bounded by the Server Actions body limit.
      if (designStyle.declarations.length > BLOCK_INPUT_CAPS.styleDeclarations) {
        throw new Error("The design values or the pasted code are too large to check.")
      }
      const { styleSourceOrRefusal } = await loadStyleValues()
      styleSource = styleSourceOrRefusal({
        type: spec.type,
        declarations: designStyle.declarations,
        pasteText: designStyle.paste,
        rendererBody,
      })
    }

    // A design that brings its own styles keeps its own font.
    if (rendererBody && !designStyle) {
      const { withTitleFont } = await import("@/lib/blocks/authoring/code/site-styles")
      rendererBody = withTitleFont(rendererBody, spec.primary.fields)
    }
    return { spec, rendererBody, styleSource, design }
  })
}

export async function createBlockFromCodeAction(...input: [code: string, name: string]) {
  return saveBlock<ReactPasteRefusal>(async () => {
    const [code, name] = input
    if (input.length !== 2 || typeof code !== "string" || typeof name !== "string") throw new Error("Invalid block input.")
    // From code converts HTML only; an oversized paste keeps the size refusal.
    if (!exceedsServerActionBody([code]) && isReactPaste(code)) return REACT_PASTE_REFUSAL
    const { generateFromCode } = await import("@/lib/blocks/authoring/code/server")
    const paste = [code, name.trim(), "as-pasted"] as const
    const generated = await generateFromCode(code, "html", paste[1], paste[2])
    return { ...generated, design: null, paste }
  })
}

/** Saves the block that the server holds and the preview shows. The browser sends its id only.
 * Every refusal is an answer: a call that throws was broken on its way, and its text is not for the site owner. */
export async function createHeldBlockAction(...input: [id: string]): Promise<PersistedBlock | AdmissionRefusal | BlockNameRefusal | HeldBlockRefusal> {
  try {
    assertLocalDevelopment("Block creation")
    return await saveHeldBlock(...input)
  } catch (error) {
    if (isOwnRefusal(error)) return { status: "refused", reason: "own", message: error.message }
    console.error("[block-creator] Create failed:", error)
    return { status: "refused", reason: "failed" }
  }
}

/** The answer of Convex about the owner, which is not the answer "no". */
class OwnerCheckError extends Error {}

/** The product refuses with a plain Error or a class of its own. A broken file or connection has a code, or a class of JavaScript. */
function isOwnRefusal(error: unknown): error is Error {
  return error instanceof Error && !(error instanceof OwnerCheckError) &&
    typeof (error as NodeJS.ErrnoException).code !== "string" && !/^(?:Type|Syntax|Range|Reference|Aggregate)Error$/.test(error.name)
}

async function saveHeldBlock(...input: [id: string]) {
  return saveBlock<HeldBlockRefusal>(async () => {
    const [id] = input
    if (input.length !== 1 || typeof id !== "string") throw new Error("Invalid block input.")
    const { heldBlock } = await import("@/app/(sim)/block-sim/from-code/held")
    const held = await heldBlock(id)
    if (!held) return { status: "refused", reason: "held" }
    let design: ReturnType<typeof readSourceReference> = null
    if (held.source === "image") {
      const { bytes, mediaType, cssWidth, variant } = held.image
      design = { file: new File([Buffer.from(bytes, "base64")], "design", { type: mediaType }), cssWidth, variant }
    }
    return { spec: held.spec, rendererBody: held.body, styleSource: held.styleSource, design, held: id }
  })
}

/** `held`: unknown, too old or changed on disk. There is nothing to save, and the site owner needs a new preview.
 * `own`: the product refuses, with its sentence. `failed`: the reason is in the log of the server. */
type HeldBlockRefusal = { status: "refused"; reason: "held" | "failed" } | { status: "refused"; reason: "own"; message: string }

async function saveBlock<Refusal extends ReactPasteRefusal | HeldBlockRefusal = never>(prepare: () => Promise<{
  spec: BlockSpec
  rendererBody?: string | null
  styleSource?: string
  design: ReturnType<typeof readSourceReference>
  paste?: readonly string[]
  held?: string
} | Refusal>): Promise<PersistedBlock | AdmissionRefusal | BlockNameRefusal | Refusal> {
  await requireAuth("Sign in to create blocks.")
  assertLocalDevelopment("Block creation")
  const ownerOnly = "Only the installation owner can create blocks."
  try {
    await requireInstallationOwner(ownerOnly)
  } catch (error) {
    throw error instanceof Error && error.message === ownerOnly ? error : new OwnerCheckError(String(error), { cause: error })
  }
  return withBlockAdmissionResult(async () => {
    const prepared = await prepare()
    // Refused before persistence: nothing is written.
    if ("status" in prepared) return prepared
    const { spec, rendererBody, styleSource, design, paste, held } = prepared
    const [{ createBlockRecoverably }, { persistBlockReference }] = await Promise.all([
      loadRecoverableBlockCreation(), loadBlockReferences(),
    ])
    const result = await withBlockWriteTextAction(() => withBlockNameResult(() =>
      createBlockRecoverably(spec, {
        assertNameUnused: () => assertNameUnused(spec.type, (type) =>
          fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type })),
        rendererBody: rendererBody ?? undefined,
        styleSource,
        // Only the server names the rules: a paste that it converted, or an answer that it holds.
        ...(held ? { bodyRules: "ai" as const } : paste ? { bodyRules: "converter" as const } : {}),
        finalizers: [
          {
            async run() {
              await runBlockGate(spec.type)
            },
          },
          ...(design
            ? [
                {
                  async run() {
                    await persistBlockReference({
                      type: spec.type,
                      variant: design.variant,
                      source: Buffer.from(await design.file.arrayBuffer()),
                      mediaType: design.file.type || "image/png",
                      // A width stated at upload is an accepted baseline;
                      // "recovered" is a reviewed claim about real source
                      // evidence, made when editing the tracked contract.
                      provenance: "accepted-baseline",
                      sectionCropAccepted: true,
                      cssWidth: design.cssWidth,
                      // The new type is not in this running process's registry yet.
                      additionalBlockTypes: [spec.type],
                    })
                  },
                },
              ]
            : []),
        ],
      })
    ))
    if ("status" in result) return result

    // The files are complete. Bringing them to Convex starts at once and goes on after this answer.
    const { bringBlockToConvex } = await import("@/lib/blocks/authoring/readiness")
    void bringBlockToConvex(process["cwd"](), result.type)

    revalidatePath("/admin/blocks")
    revalidatePath(`/admin/blocks/${result.type}`)
    revalidatePath(`/block-sim/${result.type}`)

    if (design) {
      revalidatePath(`/block-references/${result.type}`)
    }

    if (paste) await clearMatchingPreview(paste)
    if (held) await clearHeldAnswer(held)
    return result
  })
}

async function clearHeldAnswer(id: string) {
  try {
    const { dropAnswer } = await import("@/app/(sim)/block-sim/from-code/held")
    dropAnswer(id)
  } catch {
    // The block is saved. The file goes with a later answer, once it is an hour old.
  }
}

// Scratch exposes nonce-based deletion only. Recover the nonce from its header,
// then let scratch validate the file and check ownership before removing it.
async function clearMatchingPreview(paste: readonly string[]) {
  try {
    const [{ readFileSync }, { rootFile }, { current, clearPreview }] = await Promise.all([
      import("node:fs"), import("@/lib/blocks/authoring/paths"),
      import("@/app/(sim)/block-sim/from-code/scratch"),
    ])
    const path = rootFile(process.cwd(), "app/(sim)/block-sim/from-code/preview.jsx")
    const header = readFileSync(path, "utf8").split("\n", 1)[0].slice(3)
    const [nonce] = JSON.parse(Buffer.from(header, "base64url").toString())
    const saved = current(nonce)
    if (saved && saved.input.every((value, i) => value === paste[i])) clearPreview(nonce)
  } catch {
    // Missing or unavailable scratch must never turn a committed write into a retry.
  }
}
