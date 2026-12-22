"use server"

import type { AdmissionRefusal, BlockNameRefusal, HeadingWarning } from "@/lib/blocks/authoring/admission-feedback"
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
 * comparison baseline is meaningless without it (block-fidelity plan §5 B2).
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

async function saveBlock<Refusal extends ReactPasteRefusal = never>(prepare: () => Promise<{
  spec: BlockSpec
  rendererBody?: string | null
  styleSource?: string
  design: ReturnType<typeof readSourceReference>
  paste?: readonly string[]
} | Refusal>): Promise<PersistedBlock | AdmissionRefusal | BlockNameRefusal | Refusal> {
  await requireAuth("Sign in to create blocks.")
  assertLocalDevelopment("Block creation")
  await requireInstallationOwner("Only the installation owner can create blocks.")
  return withBlockAdmissionResult(async () => {
    const prepared = await prepare()
    // Refused before persistence: nothing is written.
    if ("status" in prepared) return prepared
    const { spec, rendererBody, styleSource, design, paste } = prepared
    const [{ createBlockRecoverably }, { persistBlockReference }] = await Promise.all([
      loadRecoverableBlockCreation(), loadBlockReferences(),
    ])
    let headingWarnings: HeadingWarning[] = []
    const result = await withBlockWriteTextAction(() => withBlockNameResult(() =>
      createBlockRecoverably(spec, {
        assertNameUnused: () => assertNameUnused(spec.type, (type) =>
          fetchAuthQuery(api.cms.blockLibrary.getBlockUsageSummary, { type })),
        rendererBody: rendererBody ?? undefined,
        styleSource,
        // Only the server-built paste marks a From code body.
        ...(paste ? { fromCode: true as const } : {}),
        finalizers: [
          {
            async run() {
              await runBlockGate(spec.type, undefined, (warnings) => {
                headingWarnings = warnings
              })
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

    revalidatePath("/admin/blocks")
    revalidatePath(`/admin/blocks/${result.type}`)
    revalidatePath(`/block-sim/${result.type}`)

    if (design) {
      revalidatePath(`/block-references/${result.type}`)
    }

    if (paste) await clearMatchingPreview(paste)
    return headingWarnings.length ? { ...result, headingWarnings } : result
  })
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
