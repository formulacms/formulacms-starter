"use client"

import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
} from "react"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { assistantProviderName, type AssistantProvider, type AssistantRecovery } from "@/lib/assistant-readiness"
import { AmberNotice } from "@/components/admin/amber-notice"
import { FromCodePreviewFrame } from "./from-code-preview-frame"
import { FromCodeSplit } from "./from-code-split"
import { clearCodePreviewAction, previewCodeAction } from "@/app/(sim)/block-sim/from-code/actions"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
import { isReactPaste, REACT_PASTE_REFUSAL, type ReactPasteRefusal } from "@/lib/blocks/authoring/code/is-react-paste"
import { headingWarningMessage, type AdmissionRefusal, type HeadingWarning } from "@/lib/blocks/authoring/admission-feedback"
import {
  CircleAlert,
  ImagePlus,
  Info,
  Loader2,
  Upload,
  WandSparkles,
} from "lucide-react"
import { toast } from "@/lib/toast"
import {
  createBlockProposalDev,
  createBlockRendererProposalDev,
  createTextBlockProposalDev,
} from "@/app/(core)/admin/(authenticated)/blocks/ai-actions"
import { createBlockFromCodeAction, persistGeneratedBlock } from "@/app/(core)/admin/(authenticated)/blocks/create/actions"
import { useModuleGate } from "@/components/admin/admin-module-state-provider"
import { DevAiReadinessNotice } from "@/components/admin/blocks/dev-ai-readiness-notice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  MAX_MEDIA_FILE_SIZE,
  formatBytes,
  prepareSnapshotForInlineAi,
} from "@/lib/media/snapshot-image-client"
import type { SectionBrief } from "@/lib/blocks/authoring/author-result"
import {
  parseBlockProposalView,
  type BlockProposalView,
} from "@/lib/blocks/authoring/proposal-view"
import { readDesignPixelWidth } from "@/lib/blocks/authoring/design-upload"
import { parseDesignWidth } from "@/lib/blocks/authoring/design-width"
import type { BlockVerificationScenario } from "@/lib/blocks/verification"

type Translate = ReturnType<typeof useTranslations<"blocks.create">>

type CatalogField = {
  path: string
  label: string
  kind: string
  scope: "Primary" | "Items"
  depth: number
  optional: boolean
  detail?: string
}

type CatalogItem = {
  type: string
  label: string
  description: string
  purpose: string
  fields: CatalogField[]
  fieldCount: number
  hasItems: boolean
}

type SnapshotImage = {
  file: File
  source: "paste" | "upload"
  /** Pixel width of the upload, shown beside the design-width question. */
  pixelWidth: number | null
}

type CreationStatus =
  | "idle"
  | "generating-proposal"
  | "reviewing-proposal"
  | "writing"
  | "renderer-failed"
  | "done"

type CreationMode = "prompt" | "snapshot" | "code"

type PreparedImage = { dataUrl: string; mediaType: string }

type PreparedProposal = {
  mode: CreationMode
  specJson: string
  modelId: string
  view: BlockProposalView
  image?: PreparedImage
  reference?: PreparedImage
  originalSnapshot?: File
  /** Answer to "How wide was this design made for?"; required to persist it. */
  designCssWidth?: number
}

/** Local Create attempt identity; it does not cancel an already dispatched action. */
type CreationRequest = Readonly<{
  epoch: number
  domain: "block-create"
  mode: CreationMode
  contextKey: string
  imageFile: File | null
  verificationScenario?: BlockVerificationScenario
  accepted?: PreparedProposal
}>

class AdmissionFeedbackError extends Error {
  constructor(readonly refusal: AdmissionRefusal, readonly localizedMessage: string) { super(localizedMessage) }
}

/** A reserved or unchecked name: a new layout cannot change it, so never retry. */
class NameRefusalError extends Error {
  constructor(readonly localizedMessage: string) { super(localizedMessage) }
}

// The server's setup refusal (ai-actions.ts setupRefusal) crosses the Server
// Action boundary as its localized recovery text only, so Write code knows it
// by that exact text: a new layout cannot fix Settings › AI, never retry.
const SETUP_ACTIONS = ["install", "signIn", "addKey", "replaceKey", "check", "checkModels", "chooseModel", "localComputer"] as const satisfies readonly AssistantRecovery["action"][]
const SETUP_PROVIDERS = ["claude", "codex", "anthropic", "openai", "openrouter"] as const satisfies readonly AssistantProvider[]

function isSetupRefusal(aiScreen: ReturnType<typeof useTranslations<"settings.aiScreen">>, error: unknown): error is Error {
  return error instanceof Error && SETUP_ACTIONS.some((action) => SETUP_PROVIDERS.some((provider) =>
    aiScreen(`recovery.${action}`, { provider: aiScreen(`names.${assistantProviderName(provider)}`) }) === error.message))
}

type RendererFailure = {
  error: string
  repairDetail?: string
  previousAttempt?: string
}

type DecompositionContext = {
  sections: SectionBrief[]
  hadPageImage: boolean
}

type CreationFlow = {
  status: CreationStatus
  message: string
  decomposition: DecompositionContext | null
  proposal: PreparedProposal | null
  rendererFailure: RendererFailure | null
}

type CreationFlowAction =
  | { type: "reset" }
  | { type: "retire-configuration" }
  | { type: "patch"; patch: Partial<CreationFlow> }

const INITIAL_CREATION_FLOW: CreationFlow = {
  status: "idle",
  message: "",
  decomposition: null,
  proposal: null,
  rendererFailure: null,
}

function reduceCreationFlow(
  state: CreationFlow,
  action: CreationFlowAction
): CreationFlow {
  if (action.type === "reset") return INITIAL_CREATION_FLOW
  if (action.type === "retire-configuration") {
    // Successful creation refreshes the catalog and opens the block's page.
    // The completed state is not a proposal that needs new configuration review.
    return state.status === "done" ? state : INITIAL_CREATION_FLOW
  }
  return { ...state, ...action.patch }
}

/** The proposal lives only in this browser tab (ADR-0053 A8 discloses it). */
function TabBoundNote() {
  const t = useTranslations("blocks.create")
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Info className="size-3.5 shrink-0" aria-hidden />
      {t("tabBound")}
    </p>
  )
}

export function CreateBlockBrief({
  catalog,
  devAiReady,
  verificationScenario,
}: {
  catalog: CatalogItem[]
  /** Whether the Block creator has a local key for the provider it would use
   *  (its saved choice in Settings → AI, or the default). Resolved on a local
   *  development server and passed in so this dev-only admin UI stops
   *  advertising Create buttons that would fail closed at the server action. */
  devAiReady: boolean
  verificationScenario?: BlockVerificationScenario
}) {
  const t = useTranslations("blocks.create")
  const router = useRouter()
  const createBlockProposal = createBlockProposalDev
  const createTextBlockProposal = createTextBlockProposalDev
  const createBlockRendererProposal = createBlockRendererProposalDev
  const inputRef = useRef<HTMLInputElement>(null)
  const previewUrlRef = useRef<string | null>(null)
  const [image, setImage] = useState<SnapshotImage | null>(null)
  const [designWidth, setDesignWidth] = useState("")
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [suggestedName, setSuggestedName] = useState("")
  const [operatorNote, setOperatorNote] = useState("")
  const [promptBrief, setPromptBrief] = useState("")
  const [markup, setMarkup] = useState("")
  const [preview, setPreview] = useState<CodePreview | null>(null)
  const [theme, setTheme] = useState<"light" | "dark">("light")
  const [checking, setChecking] = useState(false)
  const [shortcut, setShortcut] = useState(false)
  const codeRef = useRef<HTMLTextAreaElement>(null)
  const aiGate = useModuleGate("ai")
  // The AI module's readiness counts Page creator, Writing, Translation and
  // Help, never the Block creator, so "needs setup" still allows a Block
  // creator that is ready on its own (devAiReady), as the server action does.
  // Off, loading and error still block.
  const aiReady =
    devAiReady && (aiGate.state === "on" || aiGate.state === "needs_setup")
  const modules = useTranslations("settings.modules")
  // Preserve the server's initial tab while the live gate loads. Generation still waits for the gate.
  const [activeMode, setActiveMode] = useState<CreationMode>(
    aiReady || (aiGate.state === "loading" && devAiReady) ? "prompt" : "code"
  )
  const [flow, dispatchFlow] = useReducer(
    reduceCreationFlow,
    INITIAL_CREATION_FLOW
  )
  const feedback = useTranslations("blocks")
  const aiScreen = useTranslations("settings.aiScreen")
  const { status, message, decomposition, proposal, rendererFailure } = flow
  const isBusy = checking || status === "generating-proposal" || status === "writing"

  const requestEpochRef = useRef(0)
  const acceptedProposalRef = useRef<PreparedProposal | null>(null)
  // A catalog refresh during Create must not retire an exact copy. Only
  // AI proposals depend on the catalog, readiness and verification scenario.
  const configurationKey = activeMode === "code" ? "" : JSON.stringify({
    catalog,
    aiReady,
    verificationScenario,
  })
  const contextKey = JSON.stringify({
    configurationKey,
    activeMode,
    suggestedName,
    operatorNote,
    promptBrief,
    markup,
    designWidth,
    imageSource: image?.source,
  })
  const imageFile = image?.file ?? null
  const inputContextRef = useRef({ contextKey, configurationKey, imageFile })

  // Prop changes retire the same attempt as input edits. Pixel-width metadata
  // does not change the request; the exact uploaded File identity does.
  useLayoutEffect(() => {
    const previous = inputContextRef.current
    if (
      previous.contextKey !== contextKey ||
      previous.imageFile !== imageFile
    ) {
      requestEpochRef.current++
      acceptedProposalRef.current = null
      if (previous.configurationKey !== configurationKey) {
        dispatchFlow({ type: "retire-configuration" })
      }
    }
    inputContextRef.current = { contextKey, configurationKey, imageFile }
  }, [contextKey, configurationKey, imageFile])

  useLayoutEffect(
    () => () => {
      requestEpochRef.current++
      acceptedProposalRef.current = null
    },
    []
  )

  function beginRequest(
    mode: CreationMode,
    accepted?: PreparedProposal
  ): CreationRequest | null {
    if (
      !aiReady ||
      mode !== activeMode ||
      (accepted && acceptedProposalRef.current !== accepted)
    ) {
      return null
    }
    const current = inputContextRef.current
    if (current.contextKey !== contextKey || current.imageFile !== imageFile) {
      return null
    }
    const epoch = ++requestEpochRef.current
    if (!accepted) acceptedProposalRef.current = null
    return {
      epoch,
      domain: "block-create",
      mode,
      contextKey,
      imageFile,
      verificationScenario,
      accepted,
    }
  }

  function isCurrentRequest(request: CreationRequest): boolean {
    const current = inputContextRef.current
    return (
      request.domain === "block-create" &&
      request.epoch === requestEpochRef.current &&
      request.contextKey === current.contextKey &&
      request.imageFile === current.imageFile &&
      (!request.accepted || request.accepted === acceptedProposalRef.current)
    )
  }

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    }
  }, [])

  function resetOutputState() {
    if (preview?.nonce) void clearCodePreviewAction(preview.nonce).catch(() => {})
    setPreview(null)
    requestEpochRef.current++
    acceptedProposalRef.current = null
    dispatchFlow({ type: "reset" })
  }

  function startSection(section: SectionBrief) {
    if (
      section.triage.decision !== "new-sibling" &&
      section.triage.decision !== "new-block"
    ) {
      return
    }

    resetOutputState()
    const removedPageImage = decomposition?.hadPageImage === true
    if (removedPageImage) {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
      setPreviewUrl(null)
      setImage(null)
    }

    setActiveMode("prompt")
    setSuggestedName(section.slug)
    setPromptBrief(buildSectionContinuationBrief(section))
    dispatchFlow({
      type: "patch",
      patch: {
        ...INITIAL_CREATION_FLOW,
        message: removedPageImage ? t("continuation.pageImage") : t("continuation.ready"),
      },
    })
  }

  function showDecomposition(
    sections: SectionBrief[],
    source: Pick<PreparedProposal, "mode" | "image">
  ) {
    dispatchFlow({
      type: "patch",
      patch: {
        status: "idle",
        message: "",
        decomposition: {
          sections,
          hadPageImage: Boolean(source.image),
        },
        proposal: null,
        rendererFailure: null,
      },
    })
  }

  function finishCreatedBlock(
    persisted: {
      type: string
      label: string
      unrenderedFields?: string[]
      headingWarnings?: HeadingWarning[]
    },
    usedDefaultLayout: boolean
  ) {
    const unrenderedFields = persisted.unrenderedFields ?? []
    const warning = headingWarningMessage(persisted.headingWarnings, feedback)
    if (warning) toast.success(t("toast.created", { label: persisted.label }), { description: warning })
    else toast.success(t("toast.created", { label: persisted.label }))
    router.refresh()
    dispatchFlow({
      type: "patch",
      patch: {
        status: "done",
        message: t("status.created", {
          label: persisted.label,
          type: persisted.type,
        }),
        rendererFailure: null,
      },
    })

    if (usedDefaultLayout || unrenderedFields.length > 0) {
      toast.warning(t("toast.rendererFollowUp"), {
        description: usedDefaultLayout
          ? t("toast.defaultLayout")
          : t("toast.notShownYet", { fields: unrenderedFields.join(", ") }),
      })
    }

    // Open the block editor with layout notes. The refresh is
    // requested before the push, so the catalog is fresh if the owner comes
    // back; the code never asks for a refresh after the push, whose address
    // has a query string (vercel/next.js#99028). Next.js may still run the
    // queued refresh after the navigation; that is harmless here.
    const notes = new URLSearchParams({ created: "1" })
    if (usedDefaultLayout) notes.set("defaultLayout", "1")
    if (unrenderedFields.length > 0) {
      notes.set("fields", unrenderedFields.join(","))
    }
    router.push(
      `/admin/blocks/${encodeURIComponent(persisted.type)}?${notes.toString()}`
    )
  }

  function failProposal(error: unknown) {
    const text = errorText(error, t("errors.proposalFailed"))
    dispatchFlow({
      type: "patch",
      patch: { status: "idle", message: text },
    })
    toast.error(text)
  }

  function reviewProposal(
    request: CreationRequest,
    result: {
      specJson: string | null
      decomposition: SectionBrief[] | null
      modelId: string
    } | AdmissionRefusal,
    source: Omit<PreparedProposal, "specJson" | "modelId" | "view">,
  ) {
    if (!isCurrentRequest(request)) return
    if ("status" in result) {
      dispatchFlow({
        type: "patch",
        patch: { status: "idle", message: feedback(`admission.${result.cause}`) },
      })
      return
    }
    if (result.decomposition) {
      showDecomposition(result.decomposition, source)
      return
    }
    if (!result.specJson) {
      dispatchFlow({
        type: "patch",
        patch: {
          status: "idle",
          message: t("status.noSpec", { model: result.modelId }),
        },
      })
      toast.warning(t("toast.noSpec"))
      return
    }

    const view = parseBlockProposalView(result.specJson)
    const prepared = {
      ...source,
      specJson: result.specJson,
      modelId: result.modelId,
      view,
    }
    acceptedProposalRef.current = prepared
    dispatchFlow({
      type: "patch",
      patch: {
        status: "reviewing-proposal",
        message: t("status.proposalReady", { model: result.modelId }),
        decomposition: null,
        proposal: prepared,
        rendererFailure: null,
      },
    })
  }

  function acceptImage(
    file: File | null | undefined,
    source: SnapshotImage["source"]
  ) {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      dispatchFlow({
        type: "patch",
        patch: { message: t("validation.chooseImage") },
      })
      return
    }
    if (file.size > MAX_MEDIA_FILE_SIZE) {
      dispatchFlow({
        type: "patch",
        patch: {
          message: t("validation.smallerScreenshot", {
            size: formatBytes(MAX_MEDIA_FILE_SIZE),
          }),
        },
      })
      return
    }

    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    const nextUrl = URL.createObjectURL(file)
    previewUrlRef.current = nextUrl
    setPreviewUrl(nextUrl)
    setImage({ file, source, pixelWidth: null })
    setDesignWidth("")
    resetOutputState()
    // Reported for context in the design-width question; a file the browser
    // cannot decode simply shows no width rather than blocking the upload.
    void readDesignPixelWidth(file)
      .then((pixelWidth) =>
        setImage((current) =>
          current?.file === file ? { ...current, pixelWidth } : current
        )
      )
      .catch(() => {})
  }

  async function createFromPrompt() {
    const cleanBrief = promptBrief.trim()
    if (!cleanBrief) {
      dispatchFlow({
        type: "patch",
        patch: { message: t("validation.describeFirst") },
      })
      return
    }

    const request = beginRequest("prompt")
    if (!request) return
    dispatchFlow({
      type: "patch",
      patch: {
        status: "generating-proposal",
        message: t("status.runningAuthor"),
        decomposition: null,
        proposal: null,
        rendererFailure: null,
      },
    })

    try {
      const result = await createTextBlockProposal({
        brief: cleanBrief,
        suggestedName,
        verificationScenario: request.verificationScenario,
      })
      reviewProposal(request, result, { mode: "prompt" })
    } catch (error) {
      if (isCurrentRequest(request)) failProposal(error)
    }
  }

  async function createFromSnapshot() {
    if (!image) {
      dispatchFlow({
        type: "patch",
        patch: { message: t("validation.addSnapshotFirst") },
      })
      return
    }
    // Asked before any generation work so a missing answer costs nothing.
    const widthCheck = parseDesignWidth(designWidth)
    if (!widthCheck.ok) {
      dispatchFlow({
        type: "patch",
        patch: { message: feedback(`design.${widthCheck.error}`) },
      })
      return
    }

    const request = beginRequest("snapshot")
    if (!request) return
    dispatchFlow({
      type: "patch",
      patch: {
        status: "generating-proposal",
        message: t("status.preparingSnapshot"),
        decomposition: null,
        proposal: null,
        rendererFailure: null,
      },
    })

    try {
      const aiImage = await prepareSnapshotForInlineAi(image.file)
      if (!isCurrentRequest(request)) return

      dispatchFlow({
        type: "patch",
        patch: { message: t("status.runningAuthor") },
      })
      const result = await createBlockProposal({
        brief: operatorNote,
        suggestedName,
        imageDataUrl: aiImage.dataUrl,
        imageMediaType: aiImage.mediaType,
        designCssWidth: widthCheck.cssWidth,
        verificationScenario: request.verificationScenario,
      })
      const reference = {
        dataUrl: aiImage.dataUrl,
        mediaType: aiImage.mediaType,
      }
      reviewProposal(request, result, {
        mode: "snapshot",
        image: aiImage,
        reference,
        originalSnapshot: image.file,
        designCssWidth: widthCheck.cssWidth,
      })
    } catch (error) {
      if (isCurrentRequest(request)) failProposal(error)
    }
  }

  async function runConversion() {
    const epoch = ++requestEpochRef.current
    const input = [markup, suggestedName] as const
    setChecking(true)
    dispatchFlow({ type: "reset" })
    try {
      // A paste the server cannot receive gets the size message, not a request error.
      if (exceedsServerActionBody([...input, "as-pasted"])) {
        dispatchFlow({ type: "patch", patch: { message: t("code.pasteLimit") } })
        return
      }
      // From code converts HTML only: a React paste is refused here and sends nothing.
      if (isReactPaste(markup)) {
        dispatchFlow({ type: "patch", patch: { message: t(REACT_PASTE_REFUSAL.key) } })
        return
      }
      if (!preview?.creatable) {
        const result = await previewCodeAction(...input, "as-pasted")
        if ("status" in result) throw new Error(t(result.key))
        if (epoch === requestEpochRef.current) setPreview(result)
        else if (result.nonce) await clearCodePreviewAction(result.nonce)
        return
      }
      const saved = await createBlockFromCodeAction(...input)
      if (epoch !== requestEpochRef.current) return
      if ("status" in saved) {
        throw new Error(saved.reason === "name" ? saved.message
          : saved.reason === "react" ? t(saved.key) : feedback(`admission.${saved.cause}`))
      }
      finishCreatedBlock(saved, false)
    } catch (error) {
      if (epoch === requestEpochRef.current) {
        dispatchFlow({ type: "patch", patch: { message: errorText(error, t("code.failed")) } })
      }
    } finally {
      setChecking(false)
    }
  }

  async function generateProposal(mode: CreationMode) {
    if (mode === "prompt") return createFromPrompt()
    if (mode === "snapshot") return createFromSnapshot()
  }

  function originalSnapshotFormData(
    accepted: PreparedProposal
  ): FormData | undefined {
    if (!accepted.originalSnapshot || accepted.designCssWidth === undefined) {
      return undefined
    }
    const formData = new FormData()
    formData.set("snapshot", accepted.originalSnapshot)
    formData.set("cssWidth", String(accepted.designCssWidth))
    formData.set("variant", "desktop")
    return formData
  }

  async function persistAcceptedRenderer(
    request: CreationRequest,
    accepted: PreparedProposal,
    rendererBody: string | null
  ) {
    // No await between this guard and dispatch. Once dispatched, a server-side
    // write may complete even if the local attempt is subsequently retired.
    if (!isCurrentRequest(request)) return null
    const args = [
      accepted.specJson,
      originalSnapshotFormData(accepted),
      rendererBody,
    ] as const
    const result = await persistGeneratedBlock(...args)
    if ("status" in result) {
      if (result.reason === "name") throw new NameRefusalError(result.message)
      throw new AdmissionFeedbackError(result, feedback(`admission.${result.cause}`))
    }
    return result
  }

  async function writeCode(
    accepted: PreparedProposal,
    initialFailure?: RendererFailure
  ) {
    const request = beginRequest(accepted.mode, accepted)
    if (!request) return
    dispatchFlow({
      type: "patch",
      patch: {
        status: "writing",
        message: t("status.generatingRenderer"),
        rendererFailure: null,
      },
    })
    let previousAttempt = initialFailure?.previousAttempt
    let previousError = initialFailure?.repairDetail ?? initialFailure?.error
    let visibleError = initialFailure?.error

    for (let attempt = 1; attempt <= 2; attempt++) {
      if (!isCurrentRequest(request)) return
      dispatchFlow({
        type: "patch",
        patch: {
          message:
            attempt === 1
              ? t("status.generatingRenderer")
              : t("status.retryingRenderer"),
        },
      })
      try {
        const rendererResult = await createBlockRendererProposal({
          specJson: accepted.specJson,
          imageDataUrl: accepted.image?.dataUrl,
          imageMediaType: accepted.image?.mediaType,
          designCssWidth: accepted.designCssWidth,
          previousAttempt,
          previousError,
          verificationScenario: request.verificationScenario,
        })
        if (!isCurrentRequest(request)) return
        if (!rendererResult.rendererBody) {
          previousAttempt = undefined
          previousError = "Renderer proposal returned no JSX body."
          visibleError = t("errors.noLayout")
          continue
        }

        try {
          const persisted = await persistAcceptedRenderer(
            request,
            accepted,
            rendererResult.rendererBody
          )
          if (!isCurrentRequest(request) || !persisted) return
          finishCreatedBlock(persisted, false)
          return
        } catch (gateError) {
          if (!isCurrentRequest(request)) return
          if (gateError instanceof NameRefusalError) {
            visibleError = previousError = gateError.localizedMessage
            previousAttempt = rendererResult.rendererBody
            break
          }
          previousAttempt = rendererResult.rendererBody
          const diagnostic = errorText(gateError, "Renderer verification failed")
          previousError = gateError instanceof AdmissionFeedbackError
            ? `Block admission ${gateError.refusal.rule}/${gateError.refusal.cause}: ${diagnostic}`
            : diagnostic
          visibleError = gateError instanceof AdmissionFeedbackError
            ? gateError.localizedMessage
            : t("errors.rendererFailedWithoutError")
        }
      } catch (rendererError) {
        if (!isCurrentRequest(request)) return
        if (isSetupRefusal(aiScreen, rendererError)) {
          // Shown as Generate shows a failed proposal; Write code stays offered.
          const text = errorText(rendererError, t("errors.rendererFailedWithoutError"))
          dispatchFlow({ type: "patch", patch: { status: "reviewing-proposal", proposal: accepted, message: text } })
          toast.error(text)
          return
        }
        previousAttempt = undefined
        previousError = errorText(rendererError, "Renderer generation failed")
        visibleError = t("errors.rendererFailedWithoutError")
      }
    }

    if (!isCurrentRequest(request)) return
    const failure = {
      error: visibleError ?? t("errors.rendererFailedWithoutError"),
      repairDetail: previousError,
      previousAttempt,
    }
    dispatchFlow({
      type: "patch",
      patch: {
        status: "renderer-failed",
        proposal: accepted,
        message: failure.error,
        rendererFailure: failure,
      },
    })
  }

  async function createWithDefaultLayout(accepted: PreparedProposal) {
    const request = beginRequest(accepted.mode, accepted)
    if (!request) return
    dispatchFlow({
      type: "patch",
      patch: {
        status: "writing",
        message: t("status.creatingDefault"),
      },
    })
    try {
      const persisted = await persistAcceptedRenderer(request, accepted, null)
      if (!isCurrentRequest(request) || !persisted) return
      finishCreatedBlock(persisted, true)
    } catch (error) {
      if (!isCurrentRequest(request)) return
      const failure = {
        error: error instanceof AdmissionFeedbackError
          ? error.localizedMessage
          : error instanceof NameRefusalError
            ? error.localizedMessage
            : t("errors.defaultLayoutFailed"),
        repairDetail: errorText(error, t("errors.defaultLayoutFailed")),
      }
      dispatchFlow({
        type: "patch",
        patch: {
          status: "renderer-failed",
          message: failure.error,
          rendererFailure: failure,
        },
      })
      if (!(error instanceof AdmissionFeedbackError || error instanceof NameRefusalError)) {
        toast.error(failure.error)
      }
    }
  }

  function changeCode(value: string) {
    resetOutputState()
    setShortcut(false)
    setMarkup(value)
  }

  async function pasteCode() {
    const epoch = requestEpochRef.current
    try {
      const text = await navigator.clipboard.readText()
      if (epoch !== requestEpochRef.current) return
      if (text) changeCode(text)
      else setShortcut(true)
    } catch {
      if (epoch !== requestEpochRef.current) return
      setShortcut(true)
    }
    codeRef.current?.focus()
  }

  function editCode() {
    resetOutputState()
    codeRef.current?.focus()
    codeRef.current?.scrollIntoView?.({ block: "center" })
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const file = Array.from(event.clipboardData.files).find((item) =>
      item.type.startsWith("image/")
    )
    if (!file) return

    event.preventDefault()
    acceptImage(file, "paste")
  }

  const reason = preview?.reasonInfo ? t(preview.reasonInfo.key, preview.reasonInfo.values) : preview?.reason
  // The alert states the refusal; the list shows each other message once, as the site owner reads it.
  const refusal = !preview || preview.creatable ? undefined : preview.reasonInfo
    ? preview.warnings.find(warning => warning.reasonInfo) : preview.warnings.find(warning => warning.message === preview.reason)
  const warnings = [...new Set(preview?.warnings.filter(warning => warning !== refusal).map(({ message, messageKey, reasonInfo }) =>
    reasonInfo ? t("code.refused", {
      reason: reasonInfo.key === "code.diagnostic" ? reasonInfo.values.detail : t(reasonInfo.key, reasonInfo.values),
    }) : messageKey ? t(messageKey) : message))].filter(text => preview?.creatable || text !== reason)
  const codeForm = (
    <Card>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <div className="flex justify-end">
            <Button type="button" variant="outline" disabled={isBusy} onClick={pasteCode}>
              {t("code.paste")}
            </Button>
          </div>
          <Textarea
            ref={codeRef}
            id="block-markup"
            aria-label={t("code.markupLabel")}
            spellCheck={false}
            value={markup}
            disabled={isBusy}
            className="min-h-48 font-mono text-xs"
            onChange={(event) => changeCode(event.target.value)}
          />
          {shortcut && <p role="status">{t("code.shortcut")}</p>}
        </div>

        <div className="space-y-2">
          <Label htmlFor="code-block-name">{t("code.name")}</Label>
          <Input id="code-block-name" value={suggestedName} disabled={isBusy}
            onChange={(event) => {
              setSuggestedName(event.target.value)
              resetOutputState()
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={runConversion}
            disabled={!markup.trim() || isBusy || status === "done"}>
            {checking && <Loader2 className="size-4 animate-spin" />}
            {preview?.creatable ? t("code.create") : t("code.preview")}
          </Button>
          {preview && (
            <Button type="button" variant="outline" disabled={isBusy} onClick={resetOutputState}>
              {t("code.cancel")}
            </Button>
          )}
        </div>
        {message && status !== "done" && <p role="alert" className="text-sm text-destructive">{message}</p>}
      </CardContent>
    </Card>
  )

  return (
    <div className={activeMode === "code" ? "space-y-4" : "max-w-3xl space-y-4"}
      onPaste={activeMode === "code" ? undefined : handlePaste}>
      <h1 className="text-2xl font-semibold">
        {activeMode === "code" ? t("code.title") : t("page.title")}
      </h1>
      {activeMode !== "code" && (
        aiGate.state === "loading" || aiGate.state === "error" ? (
          <p role="status" className="text-sm text-muted-foreground">
            {modules(aiGate.state)}
          </p>
        ) : (
          <DevAiReadinessNotice ready={aiReady} off={aiGate.state === "off"} />
        )
      )}
      <Tabs
        value={activeMode}
        onValueChange={(value) => {
          setActiveMode(value as CreationMode)
          resetOutputState()
        }}
        className="gap-4"
      >
        <TabsList>
          <TabsTrigger value="prompt" disabled={isBusy}>
            {t("tabs.prompt")}
          </TabsTrigger>
          <TabsTrigger value="snapshot" disabled={isBusy}>
            {t("tabs.snapshot")}
          </TabsTrigger>
          <TabsTrigger value="code" disabled={isBusy}>
            {t("tabs.code")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="prompt">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{t("tabs.prompt")}</CardTitle>
                <Badge variant="outline">{t("badges.devOnly")}</Badge>
                <Badge variant="secondary">
                  {t("badges.localCodeWrite")}
                </Badge>
              </div>
              <CardDescription>{t("prompt.description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                <div className="space-y-2">
                  <Label htmlFor="prompt-block-name">
                    {t("fields.suggestedName")}
                  </Label>
                  <Input
                    id="prompt-block-name"
                    value={suggestedName}
                    disabled={isBusy}
                    placeholder={t("fields.faqNamePlaceholder")}
                    onChange={(event) => {
                      setSuggestedName(event.target.value)
                      resetOutputState()
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="prompt-brief">{t("prompt.label")}</Label>
                  <Textarea
                    id="prompt-brief"
                    value={promptBrief}
                    disabled={isBusy}
                    placeholder={t("prompt.placeholder")}
                    className="min-h-28"
                    onChange={(event) => {
                      setPromptBrief(event.target.value)
                      resetOutputState()
                    }}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={createFromPrompt}
                    disabled={!aiReady || !promptBrief.trim() || isBusy}
                  >
                    {status === "generating-proposal" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <WandSparkles className="size-4" />
                    )}
                    {t("generate")}
                  </Button>
                  {message &&
                    status !== "renderer-failed" &&
                    status !== "done" && (
                      <p
                        className="text-sm whitespace-pre-wrap text-muted-foreground"
                        role="status"
                      >
                        {message}
                      </p>
                    )}
                </div>
                <TabBoundNote />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="snapshot">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{t("tabs.snapshot")}</CardTitle>
                <Badge variant="outline">{t("badges.devOnly")}</Badge>
                <Badge variant="secondary">
                  {t("badges.localCodeWrite")}
                </Badge>
              </div>
              <CardDescription>{t("snapshot.description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <input
                ref={inputRef}
                type="file"
                disabled={isBusy}
                aria-label={t("snapshot.uploadLabel")}
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  acceptImage(event.target.files?.[0], "upload")
                  event.currentTarget.value = ""
                }}
              />

              <div className="space-y-2">
                <Label htmlFor="block-snapshot-button">
                  {t("snapshot.imageLabel")}
                </Label>
                <button
                  id="block-snapshot-button"
                  type="button"
                  disabled={isBusy}
                  className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-dashed bg-muted/30 text-left transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={() => inputRef.current?.click()}
                >
                  {previewUrl ? (
                    // Blob URLs are browser-local previews — unoptimized skips the Next.js image pipeline.
                    <Image
                      src={previewUrl}
                      alt={t("snapshot.previewAlt")}
                      fill
                      sizes="(max-width: 768px) 100vw, 640px"
                      unoptimized
                      className="object-contain"
                    />
                  ) : (
                    <span className="flex flex-col items-center gap-2 px-6 text-center text-sm text-muted-foreground">
                      <ImagePlus className="size-8" />
                      {t("snapshot.empty")}
                    </span>
                  )}
                </button>
                {image && (
                  <p className="truncate text-xs text-muted-foreground">
                    {image.file.name || t("snapshot.clipboardImage")} -{" "}
                    {image.file.type} -{" "}
                    {formatBytes(image.file.size)} - {image.source}
                  </p>
                )}
              </div>

              {image && (
                <DesignWidthField
                  id="block-design-width"
                  pixelWidth={image.pixelWidth}
                  value={designWidth}
                  disabled={isBusy}
                  onChange={(value) => {
                    setDesignWidth(value)
                    resetOutputState()
                  }}
                />
              )}

              <div className="grid gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                <div className="space-y-2">
                  <Label htmlFor="block-name">{t("fields.suggestedName")}</Label>
                  <Input
                    id="block-name"
                    value={suggestedName}
                    disabled={isBusy}
                    placeholder={t("fields.faqNamePlaceholder")}
                    onChange={(event) => {
                      setSuggestedName(event.target.value)
                      resetOutputState()
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="operator-note">
                    {t("fields.operatorNote")}
                  </Label>
                  <Textarea
                    id="operator-note"
                    value={operatorNote}
                    disabled={isBusy}
                    placeholder={t("fields.operatorNotePlaceholder")}
                    className="min-h-24"
                    onChange={(event) => {
                      setOperatorNote(event.target.value)
                      resetOutputState()
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={createFromSnapshot}
                    disabled={!aiReady || !image || isBusy}
                  >
                    {status === "generating-proposal" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <WandSparkles className="size-4" />
                    )}
                    {t("generate")}
                  </Button>
                  {aiReady && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => inputRef.current?.click()}
                      disabled={isBusy}
                    >
                      <Upload className="size-4" />
                      {t("snapshot.upload")}
                    </Button>
                  )}
                  {message &&
                    status !== "renderer-failed" &&
                    status !== "done" && (
                      <p
                        className="text-sm whitespace-pre-wrap text-muted-foreground"
                        role="status"
                      >
                        {message}
                      </p>
                    )}
                </div>
                <TabBoundNote />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="code">
          <FromCodeSplit form={codeForm} preview={
            preview && (
              <div className="space-y-4 text-sm">
                {!preview.creatable && (
                  <p role="alert" className="text-destructive">
                    {reason}
                  </p>
                )}
                {preview.summaries.length > 0 && (
                  <AmberNotice testId="from-code-summaries">
                    <span role="list" className="block space-y-1">
                      {preview.summaries.map(({ key }) => (
                        <span role="listitem" className="block" key={key}>{t(key)}</span>
                      ))}
                    </span>
                  </AmberNotice>
                )}
                {warnings.length > 0 && (
                  <AmberNotice testId="from-code-warnings">
                    <strong>{t("code.warnings")}</strong>
                    <span role="list" className="mt-2 block max-h-48 space-y-1 overflow-auto">
                      {warnings.map(text => (
                        <span role="listitem" className="block" key={text}>{text}</span>
                      ))}
                    </span>
                  </AmberNotice>
                )}
                {preview.nonce && (
                  <Card>
                    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>{t("code.preview")}</CardTitle>
                      <div className="flex gap-1">
                        {(["light", "dark"] as const).map(value => (
                          <Button key={value} type="button" size="sm" aria-pressed={theme === value}
                            variant={theme === value ? "secondary" : "ghost"} onClick={() => setTheme(value)}>
                            {t(`code.${value}`)}
                          </Button>
                        ))}
                      </div>
                    </CardHeader>
                    <CardContent>
                      <FromCodePreviewFrame nonce={preview.nonce} theme={theme} />
                    </CardContent>
                  </Card>
                )}
                <Button type="button" variant="outline" disabled={isBusy} onClick={editCode}>{t("code.edit")}</Button>
              </div>
            )
          } />
        </TabsContent>
      </Tabs>
      {proposal &&
        (status === "reviewing-proposal" || status === "writing") && (
          <BlockProposalReview
            proposal={proposal}
            writing={status === "writing"}
            message={message}
            onRevise={resetOutputState}
            onRegenerate={() => generateProposal(proposal.mode)}
            onWrite={() => writeCode(proposal)}
          />
        )}
      {proposal && status === "renderer-failed" && rendererFailure && (
        <RendererFailureNotice
          error={rendererFailure.error}
          onRevise={resetOutputState}
          onRetry={() => writeCode(proposal, rendererFailure)}
          onDefault={() => createWithDefaultLayout(proposal)}
        />
      )}
      {decomposition && (
        <div className="mt-4 rounded-md border bg-muted/40 px-4 py-4 text-sm">
          <p className="font-medium text-foreground">
            {decompositionHeading(t, decomposition.sections)}
          </p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
            {decomposition.sections.map((section) => (
              <li
                key={`${section.order}:${section.slug}`}
                className="space-y-2"
              >
                <div>
                  <span className="font-mono text-foreground">
                    {section.slug}
                  </span>
                  {" — "}
                  <span className="font-medium text-foreground">
                    {triageLabel(t, section.triage)}
                  </span>
                  {section.purpose ? ` — ${section.purpose}` : null}
                </div>
                {section.triage.decision === "reuse" && (
                  <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm">
                      <Link href={`/admin/blocks/${section.triage.type}`}>
                        {t("decomposition.open", { type: section.triage.type })}
                      </Link>
                    </Button>
                  </div>
                )}
                {section.triage.decision === "new-presentation" && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {t("decomposition.presentationReview")}
                    </p>
                    <p className="font-mono text-xs break-all">
                      {section.triage.contractSha256}
                    </p>
                  </div>
                )}
                {(section.triage.decision === "new-sibling" ||
                  section.triage.decision === "new-block") && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => startSection(section)}
                  >
                    {t("decomposition.start")}
                  </Button>
                )}
                {section.triage.decision === "app-shell" && (
                  <p className="text-muted-foreground">
                    {t("decomposition.appShellHint")}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}

function BlockProposalReview({
  proposal,
  writing,
  message,
  onRevise,
  onRegenerate,
  onWrite,
}: {
  proposal: PreparedProposal
  writing: boolean
  message: string
  onRevise: () => void
  onRegenerate: () => void
  onWrite: () => void
}) {
  const t = useTranslations("blocks.create")
  const view = proposal.view
  return (
    <section className="space-y-5 rounded-xl border bg-card p-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("review.title")}</h2>
          <p className="text-muted-foreground">{t("review.note")}</p>
        </div>
        <Badge variant="outline">{proposal.modelId}</Badge>
      </div>

      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t("review.type")}</dt>
          <dd className="font-mono text-foreground">{view.type}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("review.label")}</dt>
          <dd className="text-foreground">{view.label}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("review.group")}</dt>
          <dd className="text-foreground">{view.group}</dd>
        </div>
      </dl>

      <div>
        <p className="text-xs text-muted-foreground">{t("review.purpose")}</p>
        <p className="mt-1 text-foreground">{view.purpose}</p>
      </div>

      <ProposalFieldGroup
        title={t("review.primaryFields")}
        fields={view.primaryFields}
      />
      <ProposalFieldGroup
        title={t("review.itemShape")}
        fields={view.itemFields}
        empty={t("review.noItems")}
        detail={view.itemBounds}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onRevise}
          disabled={writing}
        >
          {t("review.revise")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onRegenerate}
          disabled={writing}
        >
          {t("review.regenerate")}
        </Button>
        <Button type="button" onClick={onWrite} disabled={writing}>
          {writing ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("review.write")}
        </Button>
        {writing && (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        )}
      </div>
    </section>
  )
}

function ProposalFieldGroup({
  title,
  fields,
  empty,
  detail,
}: {
  title: string
  fields: BlockProposalView["primaryFields"]
  empty?: string
  detail?: string | null
}) {
  const t = useTranslations("blocks.create")
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium text-foreground">{title}</h3>
        {detail ? <Badge variant="secondary">{detail}</Badge> : null}
      </div>
      {fields.length === 0 ? (
        <p className="text-muted-foreground">{empty ?? t("review.noFields")}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {fields.map((field) => (
            <li
              key={field.path}
              className="flex flex-wrap items-center gap-2 px-3 py-2"
              style={{ paddingLeft: `${0.75 + field.depth * 1.25}rem` }}
            >
              <span className="font-mono text-foreground">
                {field.path.split(".").at(-1)}
              </span>
              <Badge variant="outline">{field.kind}</Badge>
              <span className="text-xs text-muted-foreground">
                {field.optional ? t("review.optional") : t("review.required")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RendererFailureNotice({
  error,
  onRevise,
  onRetry,
  onDefault,
}: {
  error: string
  onRevise: () => void
  onRetry: () => void
  onDefault: () => void
}) {
  const t = useTranslations("blocks.create")
  return (
    <section className="space-y-4 rounded-xl border p-5 text-sm" role="alert">
      <div className="flex gap-3">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="space-y-1">
          <h2 className="font-semibold text-foreground">
            {t("rendererFailure.title")}
          </h2>
          <p className="whitespace-pre-wrap text-muted-foreground">{error}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onRevise}>
          {t("rendererFailure.revise")}
        </Button>
        <Button type="button" variant="outline" onClick={onRetry}>
          {t("rendererFailure.retry")}
        </Button>
        <Button type="button" onClick={onDefault}>
          {t("rendererFailure.useDefault")}
        </Button>
      </div>
    </section>
  )
}

type CodePreview = Exclude<Awaited<ReturnType<typeof previewCodeAction>>, ReactPasteRefusal>

function errorText(error: unknown, fallback: string): string {
  const text =
    error instanceof Error ? error.message : String(error || fallback)
  return text.trim().slice(0, 1_600) || fallback
}

function triageLabel(t: Translate, triage: SectionBrief["triage"]): string {
  if (triage.decision === "reuse") {
    return t("triage.reuse", { type: triage.type })
  }
  if (triage.decision === "new-presentation") {
    return t("triage.newPresentation", { type: triage.type })
  }
  if (triage.decision === "new-sibling") {
    return t("triage.newSibling", { family: triage.family })
  }
  if (triage.decision === "app-shell") return t("triage.appShell")
  return t("triage.newBlock")
}

function decompositionHeading(t: Translate, sections: SectionBrief[]): string {
  if (sections.length > 1) {
    return t("decomposition.page")
  }
  const triage = sections[0]?.triage
  if (triage?.decision === "reuse") {
    return t("decomposition.reuse", { type: triage.type })
  }
  if (triage?.decision === "new-presentation") {
    return t("decomposition.newPresentation", { type: triage.type })
  }
  if (triage?.decision === "app-shell") {
    return t("decomposition.appShell")
  }
  return t("decomposition.noBlock")
}

function buildSectionContinuationBrief(section: SectionBrief): string {
  const lines = [
    "Create one independently placeable block.",
    `Purpose: ${section.purpose}`,
  ]
  if (section.triage.decision === "new-sibling") {
    lines.push(
      `Family: ${section.triage.family}`,
      "Create a new Block Type identity for this structural sibling. Do not change or reuse the existing family type."
    )
  } else {
    lines.push("Create a new reusable Block Type for this section.")
  }
  return lines.join("\n")
}

/**
 * The "How wide was this design made for?" question (block-fidelity plan §5
 * B2). Shown wherever a design can be supplied, because a design saved without
 * its width has no comparable baseline.
 */
function DesignWidthField({
  id,
  pixelWidth,
  value,
  disabled,
  onChange,
}: {
  id: string
  pixelWidth: number | null
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const t = useTranslations("blocks.create")
  const design = useTranslations("blocks.design")
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{design("widthQuestion")}</Label>
      <Input
        id={id}
        inputMode="numeric"
        placeholder="1440"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-xs text-muted-foreground">
        {pixelWidth
          ? `${t("designWidth.pixelWidth", { width: String(pixelWidth) })} `
          : ""}
        {t("designWidth.hint")}
      </p>
    </div>
  )
}
