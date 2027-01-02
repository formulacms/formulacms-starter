"use client"

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
  type RefObject,
} from "react"
import { flushSync } from "react-dom"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { assistantProviderName, type AssistantProvider, type AssistantRecovery } from "@/lib/assistant-readiness"
import { FromCodePreviewFrame } from "./from-code-preview-frame"
import { FromCodeSplit } from "./from-code-split"
import { clearCodePreviewAction, previewAnswerAction } from "@/app/(sim)/block-sim/from-code/actions"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
import { fixedSiteMode } from "@/lib/site-mode"
import { bringsDark } from "@/lib/blocks/authoring/code/take-out"
import type { NotCopied } from "@/lib/blocks/authoring/code/not-copied"
import type { PlaceName, PlaceNames } from "@/lib/blocks/authoring/code/place-names"
import { BLOCK_NAME_LIMIT, type AdmissionRefusal } from "@/lib/blocks/authoring/admission-feedback"
import {
  CircleAlert,
  ImagePlus,
  Info,
  Loader2,
  Upload,
  WandSparkles,
} from "lucide-react"
import { AmberNotice } from "@/components/admin/amber-notice"
import { toast } from "@/lib/toast"
import {
  createBlockProposalDev,
  createBlockRendererProposalDev,
} from "@/app/(core)/admin/(authenticated)/blocks/ai-actions"
import type { DarkRoundInput } from "@/app/(core)/admin/(authenticated)/blocks/ai-dark-round"
import type { PasteRound, PasteRoundInput } from "@/app/(core)/admin/(authenticated)/blocks/ai-paste-round"
import type { PromptRoundInput } from "@/app/(core)/admin/(authenticated)/blocks/ai-prompt-round"
import type { SiteRound, SiteRoundInput } from "@/app/(core)/admin/(authenticated)/blocks/ai-site-round"
import { createHeldBlockAction, persistGeneratedBlock } from "@/app/(core)/admin/(authenticated)/blocks/create/actions"
import { cn } from "@/lib/utils"
import { useModuleGate } from "@/components/admin/admin-module-state-provider"
import { useResilientQuery } from "@/components/admin/use-resilient-query"
import { api } from "@/convex/_generated/api"
import { BlockPackagesNote, BlockStateNote, noteNewBlock, tellBlockStates, useBlockStates, useNewBlock } from "@/components/admin/blocks/block-states"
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
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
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

/** What stands in the fields of one tab: the description, the note or the code, and the name of the block. */
type TabInput = { text: string; name: string }
const NO_INPUT: TabInput = { text: "", name: "" }

/** The paid answers of one tab. In From code the exact copy of the paste, its dark version and its version with the styles of the
 * site: each stays while another is shown. Only another text, another name and a save delete them; everything else puts them away. */
const kinds = ["exact", "darkVersion", "siteVersion"] as const
type TabAnswers = Record<(typeof kinds)[number], CodePreview | null> & { putAway: boolean }
const NO_ANSWERS: TabAnswers = { exact: null, darkVersion: null, siteVersion: null, putAway: false }
/** The same answers without those that `goes` names. */
const without = (answers: TabAnswers, goes: (answer: CodePreview) => boolean) =>
  Object.fromEntries(kinds.map((kind) => [kind, answers[kind] && !goes(answers[kind]) ? answers[kind] : null]))
const tooOld = (answer: CodePreview | null) => !!answer?.creatable && Date.now() > answer.until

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

// The server's setup refusal (ai-creator-run.ts setupRefusal) crosses the Server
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

type CreationFlow = {
  status: CreationStatus
  message: string
  /** No fault: what happened to the image when a section was started from it. */
  notice: string
  decomposition: SectionBrief[] | null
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
  notice: "",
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

/** Says that AI knows the site, or where the owner can tell it. The field is hidden while AI is off. */
function AboutSiteLine() {
  const t = useTranslations("blocks.create.prompt")
  const { state } = useModuleGate("ai")
  const { data } = useResilientQuery(api.cms.settings.getSettings, {})
  // No settings yet (null) is an empty field.
  if (data === undefined || (state !== "on" && state !== "needs_setup")) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t.rich(data?.aboutSite?.trim() ? "aboutFilled" : "aboutEmpty", {
        // A new tab: here the description and a paid preview would be lost.
        link: (chunks) => <Link href="/admin/settings#aboutSite" target="_blank" className="text-foreground underline underline-offset-4">{chunks}</Link>,
      })}
    </p>
  )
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
  const { value: known, states } = useBlockStates()
  useNewBlock(known)
  const createBlockProposal = createBlockProposalDev
  const createBlockRendererProposal = createBlockRendererProposalDev
  const inputRef = useRef<HTMLInputElement>(null)
  const previewUrlRef = useRef<string | null>(null)
  const [image, setImage] = useState<SnapshotImage | null>(null)
  const [designWidth, setDesignWidth] = useState("")
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const aiGate = useModuleGate("ai")
  // The AI module's readiness counts Page creator, Writing, Translation and
  // Help, never the Block creator, so "needs setup" still allows a Block
  // creator that is ready on its own (devAiReady), as the server action does.
  // Off, loading and error still block.
  const aiReady =
    devAiReady && (aiGate.state === "on" || aiGate.state === "needs_setup")
  // Preserve the server's initial tab while the live gate loads. Generation still waits for the gate.
  const [activeMode, setActiveMode] = useState<CreationMode>(
    aiReady || (aiGate.state === "loading" && devAiReady) ? "prompt" : "code"
  )
  const [inputs, setInputs] = useState<Record<CreationMode, TabInput>>({ prompt: NO_INPUT, snapshot: NO_INPUT, code: NO_INPUT })
  const { text, name } = inputs[activeMode]
  // Snapshot holds no answer yet: its part stays empty.
  const [answers, setAnswers] = useState<Record<CreationMode, TabAnswers>>({ prompt: NO_ANSWERS, snapshot: NO_ANSWERS, code: NO_ANSWERS })
  const { exact, putAway } = answers[activeMode]
  const keepAnswers = (mode: CreationMode, change: Partial<TabAnswers>) =>
    setAnswers((all) => ({ ...all, [mode]: { ...all[mode], ...change } }))
  /** From the latest answers: one that was paid since the press stays. */
  const dropAnswers = (mode: CreationMode, goes: (answer: CodePreview) => boolean) =>
    setAnswers((all) => ({ ...all, [mode]: { ...all[mode], ...without(all[mode], goes) } }))
  /** The look of the pasted code, or that of the site. */
  const [styles, setStyles] = useState<"import" | "site">("site")
  const [dark, setDark] = useState(false)
  const darkOffered = activeMode === "code" && styles === "import" && fixedSiteMode() !== "light" && !bringsDark(text)
  const wanted = activeMode === "code" && styles === "site" ? "siteVersion" : darkOffered && dark ? "darkVersion" : "exact"
  // A copy that was refused has no version: its reason is shown for each choice.
  const made = answers[activeMode][wanted] ?? (exact?.creatable === false ? exact : null)
  const preview = putAway ? null : made
  /** The section of a React paste that the message on the screen asks values for. */
  const askedSection = preview?.reasonInfo?.key === "code.valuesElsewhere" ? String(preview.reasonInfo.values?.section) : null
  /** What Paste made of the text: the first text word for word, and all of it with the added lines below. */
  const addedRef = useRef({ first: "", all: "" })
  // The held blocks whose preview has loaded: Create waits for the first load, and stays ready after it.
  const [loaded, setLoaded] = useState<readonly string[]>([])
  const [theme, setTheme] = useState<"light" | "dark">(fixedSiteMode() ?? "light")
  // The running request of the tabs Prompt and From code: its end counts only while it is not cancelled. The ref holds it from the
  // click on, so that a second click sends nothing; the state draws it.
  const requestRef = useRef<AbortController | null>(null)
  const [checking, setChecking] = useState<{ saving: boolean } | null>(null)
  const [shortcut, setShortcut] = useState(false)
  const codeRef = useRef<HTMLTextAreaElement>(null)
  const previewButtonRef = useRef<HTMLButtonElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const nameBoxRef = useRef<HTMLDivElement>(null)
  const messageRef = useRef<HTMLParagraphElement>(null)
  const modules = useTranslations("settings.modules")
  const [flow, dispatchFlow] = useReducer(
    reduceCreationFlow,
    INITIAL_CREATION_FLOW
  )
  const feedback = useTranslations("blocks")
  const aiScreen = useTranslations("settings.aiScreen")
  const actionFailed = useTranslations("pages.aiWrite.job")
  const signInEnded = useTranslations("inventory.contentTypes.lifecycle")
  const { status, message, notice, decomposition, proposal, rendererFailure } = flow
  const isBusy = checking !== null || status === "generating-proposal" || status === "writing"

  const requestEpochRef = useRef(0)
  const acceptedProposalRef = useRef<PreparedProposal | null>(null)
  // A catalog refresh during Create must not retire a held block. Only the
  // proposals of Snapshot depend on the catalog, readiness and verification scenario.
  const configurationKey = JSON.stringify({
    catalog,
    aiReady,
    verificationScenario,
  })
  const contextKey = JSON.stringify({
    configurationKey: activeMode === "snapshot" ? configurationKey : "",
    activeMode,
    input: inputs[activeMode],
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
      if (activeMode === "snapshot" && previous.configurationKey !== configurationKey) {
        dispatchFlow({ type: "retire-configuration" })
      }
    }
    inputContextRef.current = { contextKey, configurationKey, imageFile }
  }, [contextKey, configurationKey, imageFile, activeMode])

  useLayoutEffect(
    () => () => {
      requestEpochRef.current++
      acceptedProposalRef.current = null
      requestRef.current?.abort()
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

  function deleteAnswers(mode: CreationMode) {
    for (const kind of kinds) {
      const nonce = answers[mode][kind]?.nonce
      if (nonce) void clearCodePreviewAction(nonce).catch(() => {})
    }
    keepAnswers(mode, NO_ANSWERS)
  }

  /** The paid answers of a tab belong to its text and its name: only another one deletes them. */
  function changeInput(change: Partial<TabInput>, mode = activeMode) {
    const next = { ...inputs[mode], ...change }
    if (mode === activeMode && next.text === text && next.name === name) return leavePreview()
    deleteAnswers(mode)
    // The site owner changes the section or the name while the message asks for its values: it stays, so that Paste adds below and
    // does not replace what was written.
    if (askedSection && next.text.includes(askedSection)) keepAnswers(mode, { exact: preview })
    setInputs((all) => ({ ...all, [mode]: next }))
    stopWork()
  }

  /** Cancel, and every change that is not one of the text or the name: the next Preview shows the paid answers again. */
  function leavePreview() {
    if (status === "done") deleteAnswers(activeMode)
    // A refusal is not kept: the next Preview asks AI again.
    else keepAnswers(activeMode, { putAway: true, ...without(answers[activeMode], ({ creatable }) => !creatable) })
    stopWork()
  }

  function stopWork() {
    // The server stops AI, and no other round starts.
    requestRef.current?.abort()
    requestRef.current = null
    setChecking(null)
    requestEpochRef.current++
    acceptedProposalRef.current = null
    dispatchFlow({ type: "reset" })
  }

  // The server keeps a held answer for one hour. Then the text and the button Preview are back.
  // While Create works, and after a finished one, its result stays on the screen. So does the message of a failed one.
  function dropTooOld() {
    for (const mode of ["prompt", "code"] as const) dropAnswers(mode, tooOld)
  }
  /** Another look of the same paste: its version is back at once, when it is made and its hour has not ended. */
  function changeLook(change: () => void) {
    change()
    dropTooOld()
    keepAnswers("code", { putAway: false })
    dispatchFlow({ type: "reset" })
  }
  const dropWhenTooOld = useEffectEvent(() => {
    if (checking || status === "done") return
    const focused = document.activeElement
    flushSync(() => {
      dropTooOld()
      // Only the end of the answer on the screen is said. The message of a failed Create stays.
      if (tooOld(preview) && !message) dispatchFlow({ type: "patch", patch: { message: t("code.expired") } })
    })
    // What had the focus went away with the preview.
    if (!focused?.isConnected) moveTo(messageRef, () => {})
  })
  const holding = Object.values(answers).some((tab) => kinds.some((kind) => tab[kind]?.creatable))
  useEffect(() => {
    if (!holding) return
    const timer = setInterval(() => dropWhenTooOld(), 30_000)
    return () => clearInterval(timer)
  }, [holding])

  // The owner may connect AI in another window: the server says it when this one gets the focus.
  // What stands in the fields and the tab stay.
  useEffect(() => {
    if (aiReady) return
    const ask = () => router.refresh()
    window.addEventListener("focus", ask)
    return () => window.removeEventListener("focus", ask)
  }, [aiReady, router])

  // AI goes off while it works: the same as Cancel. Create needs no AI.
  const aiGone = aiGate.state === "off"
  const cancelWithoutAi = useEffectEvent(() => {
    if (checking && !checking.saving) leavePreview()
  })
  useEffect(() => {
    if (aiGone) cancelWithoutAi()
  }, [aiGone])

  function startSection(section: SectionBrief) {
    if (
      section.triage.decision !== "new-sibling" &&
      section.triage.decision !== "new-block"
    ) {
      return
    }

    changeInput({ text: buildSectionContinuationBrief(section), name: section.slug }, "prompt")
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    setPreviewUrl(null)
    setImage(null)
    setActiveMode("prompt")
    dispatchFlow({ type: "patch", patch: { notice: t("continuation.pageImage") } })
  }

  function showDecomposition(sections: SectionBrief[]) {
    dispatchFlow({
      type: "patch",
      patch: {
        status: "idle",
        message: "",
        decomposition: sections,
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
    },
    usedDefaultLayout: boolean
  ) {
    const unrenderedFields = persisted.unrenderedFields ?? []
    // The page of the block says when it is ready.
    tellBlockStates()
    router.refresh()
    dispatchFlow({
      type: "patch",
      patch: {
        status: "done",
        message: "",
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
      showDecomposition(result.decomposition)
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
    leavePreview()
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

  async function createFromSnapshot() {
    if (!image) {
      dispatchFlow({
        type: "patch",
        patch: { message: t("validation.addSnapshotFirst") },
      })
      return
    }
    // The sentence of the other tabs. The server checks the name again.
    if (name.trim().length > BLOCK_NAME_LIMIT) {
      dispatchFlow({ type: "patch", patch: { message: t("code.labelLimit", { limit: BLOCK_NAME_LIMIT }) } })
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
        brief: text,
        suggestedName: name,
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

  /** One request for each round of AI: the login lives shorter than two rounds.
   * Throws the message when the server gave no round: then AI is not the cause. */
  async function previewWithAi(input: PasteRoundInput | PromptRoundInput | DarkRoundInput | SiteRoundInput, signal: AbortSignal): Promise<CodePreview> {
    for (;;) {
      let response: Response | undefined
      let round: PasteRound | SiteRound | undefined
      try {
        response = await fetch("/admin/blocks/create/ai-paste", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
        })
        if (response.ok) round = await response.json()
      } catch {
        // No connection, an answer that is not JSON, or Cancel, which shows nothing.
      }
      if (!round) throw new Error(response?.status === 401 ? signInEnded("permissionTitle") : actionFailed("actionFailed"))
      if (round.status === "held") return { ...round, creatable: true }
      if (round.status === "refused") return { ...round, creatable: false, nonce: null }
      input = "dark" in input || "site" in input ? { ...input, again: true } : { id: round.id }
    }
  }

  /** The one button of the tabs Prompt and From code. */
  async function previewOrCreate() {
    if (requestRef.current) return
    const request = new AbortController()
    requestRef.current = request
    const { signal } = request
    requestEpochRef.current++
    const mode = activeMode
    setChecking({ saving: preview?.creatable === true })
    dispatchFlow({ type: "reset" })
    try {
      // The hour can have ended since the screen last looked.
      if (tooOld(preview)) throw new Error(t("code.expired"))
      // A text the server cannot receive gets its message, not a request error.
      if (exceedsServerActionBody([text, name, "as-pasted"])) throw new Error(t(mode === "code" ? "code.pasteLimit" : "prompt.refused.notCreated"))
      if (!preview?.creatable) {
        keepAnswers(mode, { putAway: false })
        // Only what is missing is made. A finished one that was put away is back at once, when its hour has not ended.
        let result: CodePreview | null = [made, exact].find((answer) => answer?.creatable && !tooOld(answer)) ?? null
        let show = result && result !== exact ? wanted : "exact"
        if (!result) {
          // A new copy: the refusals go too, or an old one would hide what is said of this copy.
          dropAnswers(mode, (answer) => !answer.creatable || tooOld(answer))
          const press = crypto.randomUUID()
          result = mode === "prompt" ? await previewWithAi({ press, described: text, name }, signal)
            : (verificationScenario === "frozen-answer" && await previewAnswerAction(verificationScenario, text, name, "as-pasted"))
              || await previewWithAi({ press, pasted: [text, name, "as-pasted"] }, signal)
          if (signal.aborted) {
            if (result.nonce) await clearCodePreviewAction(result.nonce)
            return
          }
        }
        if (show !== wanted && result.creatable) {
          keepAnswers(mode, { exact: result, [wanted]: null })
          show = wanted
          result = await previewWithAi(wanted === "siteVersion" ? { site: result.nonce, again: false } : { dark: result.nonce, again: false }, signal)
          // The server keeps a finished version for the next press.
          if (signal.aborted) return
        }
        moveTo(resultRef, () => {
          setChecking(null)
          keepAnswers(mode, { [show]: result })
          // In two columns (lg of FromCodeSplit) the preview starts just below the box: the name and Create stay whole in the window.
        }, window.matchMedia?.("(min-width: 64rem)").matches ? nameBoxRef : resultRef)
        // AI may have lost its connection: the server says it again, for the notice above.
        if (result.reasonInfo?.key === "code.noAnswer" || result.reasonInfo?.key === "code.diagnostic") router.refresh()
        return
      }
      noteNewBlock(preview.type)
      const saved = await createHeldBlockAction(preview.nonce)
        .catch(() => ({ status: "refused", reason: "failed" } as const))
      if (signal.aborted) return
      if ("status" in saved) {
        if (saved.reason !== "failed") noteNewBlock(null)
        // Nothing is held any more: back to Preview.
        if (saved.reason === "held") keepAnswers(mode, { [wanted]: null })
        throw new Error("message" in saved ? saved.message
          : saved.reason === "admission" ? feedback(`admission.${saved.cause}`) : actionFailed("actionFailed"))
      }
      finishCreatedBlock(saved, false)
    } catch (error) {
      if (!signal.aborted) moveTo(messageRef, () => {
        setChecking(null)
        // The hour ended while Create worked: back to Preview, with the message of this Create.
        dropTooOld()
        dispatchFlow({ type: "patch", patch: { message: errorText(error, t("code.failed")) } })
      })
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null
        setChecking(null)
      }
    }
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
    noteNewBlock(JSON.parse(accepted.specJson).type)
    const result = await persistGeneratedBlock(...args)
    if ("status" in result) {
      noteNewBlock(null)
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
    changeInput({ text: value })
    setShortcut(false)
  }

  /** The lines that give a section its values, one empty line below it. Wrong ones of the Paste before go, but nothing that was written by hand. */
  function addBelow(pasted: string) {
    const first = addedRef.current.all === text ? addedRef.current.first : text
    const breaks = /\s*$/.exec(first)![0].split("\n").length - 1
    const all = first + "\n".repeat(Math.max(0, 2 - breaks)) + pasted.replace(/^(?:[^\S\n]*\n)+/, "")
    addedRef.current = { first, all }
    changeCode(all)
    // The message has its answer. The next Preview says if it was the right one.
    keepAnswers("code", NO_ANSWERS)
  }

  async function pasteCode() {
    const epoch = requestEpochRef.current
    try {
      const pasted = await navigator.clipboard.readText()
      if (epoch !== requestEpochRef.current) return
      if (!pasted) setShortcut(true)
      else if (askedSection) addBelow(pasted)
      else changeCode(pasted)
    } catch {
      if (epoch !== requestEpochRef.current) return
      setShortcut(true)
    }
    codeRef.current?.focus()
  }

  function editCode() {
    leavePreview()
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

  // The tabs Prompt and From code make, show and create a block in the same way.
  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button ref={previewButtonRef} type="button"
        // One button for Preview and Create: the rest of a double click on Preview must not create.
        onClick={(event) => { if (event.detail < 2) void previewOrCreate() }}
        disabled={!name.trim() || !text.trim() || isBusy || status === "done"
          || (preview?.creatable && !loaded.includes(preview.nonce))
          // A held block and the recorded answers of a walk need no AI.
          || !(aiReady || made?.creatable || (activeMode === "code" && verificationScenario === "frozen-answer"))}>
        {checking && <Loader2 className="size-4 animate-spin" />}
        {preview?.creatable ? t("code.create") : t("code.preview")}
      </Button>
      {(checking ? !checking.saving : preview) && (
        <Button type="button" variant="outline"
          // Cancel can come where Preview stood: the rest of a double click on Preview must not cancel.
          onClick={(event) => { if (event.detail < 2) moveTo(previewButtonRef, leavePreview) }}>
          {t("code.cancel")}
        </Button>
      )}
    </div>
  )

  // Why "Generate proposal" is off. Without AI, the notice above the tabs says it.
  const missing = activeMode !== "snapshot" || !aiReady || isBusy ? null
    : !name.trim() ? feedback("catalog.duplicate.empty")
      : !image ? t("validation.addSnapshotFirst") : null

  // One name, one main button and one message for the three tabs. Each tab keeps its own name.
  const nameBox = (
    <Card ref={nameBoxRef} className="max-w-3xl">
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1 space-y-2">
            <Label htmlFor="block-name">{t("code.name")}</Label>
            <Input id="block-name" value={name} disabled={isBusy}
              placeholder={activeMode === "code" ? undefined : t("fields.faqNamePlaceholder")}
              onChange={(event) => changeInput({ name: event.target.value })}
            />
          </div>
          {activeMode === "snapshot" ? (
            <Button
              type="button"
              onClick={createFromSnapshot}
              disabled={!name.trim() || !aiReady || !image || isBusy}
            >
              {status === "generating-proposal" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <WandSparkles className="size-4" />
              )}
              {t("generate")}
            </Button>
          ) : buttons}
        </div>
        {preview && !preview.creatable && (
          <div ref={resultRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
            {preview.nameInfo ? feedback(preview.nameInfo.key, { name: preview.nameInfo.name })
              : preview.reasonInfo.key === "write.pending" ? feedback("write.pending", preview.reasonInfo.values)
                : t(preview.reasonInfo.key, preview.reasonInfo.values)}
          </div>
        )}
        {/* While the code is written, the status stands beside the button Write code. */}
        {status === "done" && <BlockStateNote types={Object.keys(states)} states={states} />}
        {message && status !== "writing" && status !== "renderer-failed" && status !== "done" && (activeMode === "snapshot"
          ? <p role="status" className="text-sm whitespace-pre-wrap text-muted-foreground">{message}</p>
          : <p ref={messageRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{message}</p>)}
        {missing && (!message || status === "done") && <p role="status" className="text-sm text-muted-foreground">{missing}</p>}
      </CardContent>
    </Card>
  )

  // A package is not lost: the site owner adds it, before or after Create.
  const notCopied = (preview?.creatable && preview.notCopied || []).filter((part): part is LostPart => part.key !== "script-package")
  const neededPackages = preview?.creatable ? preview.notCopied?.flatMap(({ key, value }) => key === "script-package" && value ? [value] : []) : []
  const result = preview && (
    <div className="space-y-4 text-sm">
      {preview.creatable && (
        <div ref={resultRef} tabIndex={-1} role="region" aria-label={t("code.preview")} className="space-y-4">
          {!!preview.check?.length && (
            <AmberNotice testId="check-text">
              {placeWords(preview.check, t).map((text) => <p key={text} className="wrap-anywhere">{t("code.checkText", { text })}</p>)}
            </AmberNotice>
          )}
          {!!notCopied.length && <NamesNotice testId="not-copied" title={t("code.notCopied.title")} names={notCopied.map((part) => partWord(part, t))} />}
          {!!neededPackages?.length && <BlockPackagesNote names={neededPackages} />}
          {!!preview.kept?.length && <NamesNotice testId="kept" title={t("code.kept")} names={placeWords(preview.kept, t)} />}
          {preview.hasScript && <AmberNotice testId="script-starts">{t("code.scriptStarts")}</AmberNotice>}
          {preview.designOnly && <AmberNotice testId="design-only">{t("prompt.designOnly")}</AmberNotice>}
          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{t("code.preview")}</CardTitle>
              {!fixedSiteMode() && (
                <div className="flex gap-1">
                  {(["light", "dark"] as const).map(value => (
                    <Button key={value} type="button" size="sm" aria-pressed={theme === value}
                      variant={theme === value ? "secondary" : "ghost"} onClick={() => setTheme(value)}>
                      {t(`code.${value}`)}
                    </Button>
                  ))}
                </div>
              )}
            </CardHeader>
            <CardContent>
              <FromCodePreviewFrame nonce={preview.nonce} theme={theme} onLoad={() => setLoaded((all) => [...all, preview.nonce])} />
            </CardContent>
          </Card>
        </div>
      )}
      {activeMode === "code" && <Button type="button" variant="outline" disabled={isBusy} onClick={editCode}>{t("code.edit")}</Button>}
    </div>
  )

  const codeForm = (
    <Card>
      <CardContent className="space-y-5">
        {/* The box follows the group for the keyboard, and stands under "Import block styles" on the screen. */}
        <div className="grid gap-2.5">
          <RadioGroup aria-label={t("code.notCopied.style")} value={styles} disabled={isBusy || status === "done"}
            className={cn("col-start-1 row-start-1 gap-2.5", darkOffered && "row-span-3 grid-rows-subgrid *:last:row-start-3")}
            onValueChange={(value) => changeLook(() => setStyles(value === "site" ? "site" : "import"))}>
            {(["import", "site"] as const).map((value) => (
              <div key={value} className="flex items-center gap-2">
                <RadioGroupItem id={`code-styles-${value}`} value={value} />
                <Label htmlFor={`code-styles-${value}`}>{t(`code.styles.${value}`)}</Label>
              </div>
            ))}
          </RadioGroup>
          {darkOffered && (
            <div className="col-start-1 row-start-2 ml-6 flex items-center gap-2">
              <Checkbox id="code-dark-version" checked={dark} disabled={isBusy || status === "done"}
                onCheckedChange={(value) => changeLook(() => setDark(value === true))}
              />
              <Label htmlFor="code-dark-version">{t("code.darkVersion")}</Label>
            </div>
          )}
        </div>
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
            value={text}
            disabled={isBusy}
            className="max-h-[60dvh] min-h-48 font-mono text-xs"
            onChange={(event) => changeCode(event.target.value)}
          />
          {shortcut && <p role="status">{t("code.shortcut")}</p>}
        </div>
      </CardContent>
    </Card>
  )

  const promptForm = (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{t("tabs.prompt")}</CardTitle>
          <Badge variant="outline">{t("badges.devOnly")}</Badge>
          <Badge variant="secondary">
            {t("badges.localCodeWrite")}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="prompt-brief">{t("prompt.label")}</Label>
          <Textarea
            id="prompt-brief"
            value={text}
            disabled={isBusy}
            placeholder={t("prompt.placeholder")}
            className="max-h-[60dvh] min-h-28"
            onChange={(event) => changeInput({ text: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">{t("prompt.similar")}</p>
          <AboutSiteLine />
        </div>
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      </CardContent>
    </Card>
  )

  return (
    <div className={activeMode === "snapshot" ? "max-w-3xl space-y-4" : "space-y-4"}
      onPaste={activeMode === "snapshot" ? handlePaste : undefined}>
      <h1 className="text-2xl font-semibold">
        {activeMode === "code" ? t("code.title") : t("page.title")}
      </h1>
      {aiGate.state === "loading" || aiGate.state === "error" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {modules(aiGate.state)}
        </p>
      ) : (
        <DevAiReadinessNotice ready={aiReady} off={aiGate.state === "off"} />
      )}
      {nameBox}
      <Tabs
        value={activeMode}
        onValueChange={(value) => {
          setActiveMode(value as CreationMode)
          leavePreview()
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
          <FromCodeSplit form={promptForm} preview={result} />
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
                    leavePreview()
                  }}
                />
              )}

              <div className="space-y-2">
                <Label htmlFor="operator-note">
                  {t("fields.operatorNote")}
                </Label>
                <Textarea
                  id="operator-note"
                  value={text}
                  disabled={isBusy}
                  placeholder={t("fields.operatorNotePlaceholder")}
                  className="min-h-24"
                  onChange={(event) => changeInput({ text: event.target.value })}
                />
              </div>

              <div className="space-y-2">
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
                <TabBoundNote />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="code">
          <FromCodeSplit form={codeForm} preview={result} />
        </TabsContent>
      </Tabs>
      {proposal &&
        (status === "reviewing-proposal" || status === "writing") && (
          <BlockProposalReview
            proposal={proposal}
            writing={status === "writing"}
            message={message}
            onRevise={leavePreview}
            onRegenerate={createFromSnapshot}
            onWrite={() => writeCode(proposal)}
          />
        )}
      {proposal && status === "renderer-failed" && rendererFailure && (
        <RendererFailureNotice
          error={rendererFailure.error}
          onRevise={leavePreview}
          onRetry={() => writeCode(proposal, rendererFailure)}
          onDefault={() => createWithDefaultLayout(proposal)}
        />
      )}
      {decomposition && (
        <div className="mt-4 rounded-md border bg-muted/40 px-4 py-4 text-sm">
          <p className="font-medium text-foreground">
            {decompositionHeading(t, decomposition)}
          </p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
            {decomposition.map((section) => (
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

/** The word for a part of the paste that the block does not have. The types ask for one for each key. */
type LostPart = { key: Exclude<NotCopied[number]["key"], "script-package">; value?: string }
const partWord = ({ key, value }: LostPart, t: Translate) =>
  key === "picture-part" || key === "picture-file" || key === "font-file" || key === "style-file" ? t(`code.notCopied.named.${key}`, { value: value ?? "" })
  : value && (key === "input" || key === "input-rule" || key === "input-required" || key === "input-emails" || key === "input-unreachable" || key === "input-apart" || key === "input-consent" || key === "input-link" || key === "input-tick" || key === "colour" || key === "font" || key === "style" || key === "script-button" || key === "script-file" || key === "script-error" || key === "script-part") ? t(`code.notCopied.named.${key}`, { value }) : t(`code.notCopied.${key}`)
const placeWords = (places: PlaceName[], t: Translate) =>
  places.map((place) => "text" in place ? place.text : partWord({ key: "colour", value: place.colour }, t))

function NamesNotice({ testId, title, names }: { testId: string; title: string; names: string[] }) {
  return (
    <AmberNotice testId={testId}>
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 space-y-0.5 wrap-anywhere">
        {[...new Set(names)].map(name => <li key={name}>{name}</li>)}
      </ul>
    </AmberNotice>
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

type Held = Extract<PasteRound, { status: "held" }>
type Refused = Extract<PasteRound, { status: "refused" }>
/** `notCopied`: what the block could not take over. `designOnly`: a part of it needs a script. `hasScript`: the paste brought its script. The names of places: of the version for the site. */
type CodePreview =
  | { creatable: true; reasonInfo?: undefined } & Pick<Held, "nonce" | "until" | "type"> & Partial<Pick<Held, "notCopied" | "designOnly" | "hasScript"> & PlaceNames>
  | { creatable: false; nonce: null } & Pick<Refused, "reasonInfo" | "nameInfo">

/** Shows a change at once and takes the keyboard to it, so that a screen reader says it. The page scrolls to `view`. */
function moveTo(target: RefObject<HTMLElement | null>, change: () => void, view = target) {
  flushSync(change)
  target.current?.focus({ preventScroll: true })
  view.current?.scrollIntoView?.({ block: "nearest" })
}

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
 * The "How wide was this design made for?" question. Shown wherever a design can be supplied, because a design saved without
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
