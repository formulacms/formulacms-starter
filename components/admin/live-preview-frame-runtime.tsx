"use client"

import {
  Component,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  useConvexAuth,
  useQueries,
  useQuery,
  type RequestForQueries,
} from "convex/react"
import { api } from "@/convex/_generated/api"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { PREVIEW_BUILD_ID } from "@/lib/preview-build-id"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { BlockPresentationCatalog } from "@/convex/lib/blocks/presentationResolution"
import { collectRelationIds } from "@/convex/lib/blocks/resolve"
import {
  getContentTypeRenderer,
  type BlockBodyRendererProps,
  type PureFormRendererProps,
} from "@/components/content-types"
import {
  PublicSiteShell,
  type PublicSiteShellProps,
} from "@/components/public/public-site-shell"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"
import { ThemeProvider } from "@/components/theme-provider"
import { collectPageIds, type BlockRenderContext } from "@/lib/blocks/links"
import {
  applyFreshImageUrls,
  collectImageStorageIds,
} from "@/lib/blocks/media-urls"
import { chunkIds, mergeGroupAnswers } from "@/lib/cms/batched-read"
import { collectTagIds } from "@/lib/content-types/tag-ids"
import { fillLists, listReads } from "@/lib/blocks/fill-lists"
import type { ListPostsPage } from "@/convex/lib/blocks/listSettings"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { useTranslations } from "next-intl"
import { PageLivePreviewCanvas } from "./page-live-preview-canvas"
import {
  LIVE_FRAME_SOURCE,
  liveFrameFieldValues,
  sameLiveFrameIdentity,
  validLiveFrameInput,
  type LiveFrameBridge,
  type LiveFrameCallbacks,
  type LiveFrameIdentity,
  type LiveFrameInput,
  type LiveFrameWindow,
} from "./live-preview-frame-bridge"
import { supportsLivePreviewFrame } from "./live-preview-page-type"
import type { PreviewActiveEditHandle } from "./visual-editing-types"
import { RichTextHistoryGuard } from "./rich-text-editor"

type FrameProps = {
  identity: LiveFrameIdentity
  page: Doc<"pages">
  config: {
    defaultLocale: string
    enabledLocales: string[]
    languageVersion: number
  }
  shell: Omit<PublicSiteShellProps, "children">
  presentationCatalog?: BlockPresentationCatalog
  /** Anonymous, version-pinned bootstrap path; never an authenticated draft path. */
  publicPath?: string | null
}

/** The private frame has its own root document; its layout provides the
 * authenticated Convex client. */
export function LivePreviewFrameRuntime(props: FrameProps) {
  return <ConnectedLivePreviewFrame {...props} />
}

/** Executes in the child document: its editor, events and selection share a realm. */
function ConnectedLivePreviewFrame({
  identity,
  page,
  config,
  shell,
  presentationCatalog,
  publicPath,
}: FrameProps) {
  const t = useTranslations("editor.livePreview")
  const { sessionId, pageId, locale } = identity
  // One registry owns the renderer per content type; the frame never picks one.
  const renderer = getContentTypeRenderer(page.pageType)
  const [input, setInput] = useState<LiveFrameInput | null>(null)
  const inputRef = useRef<LiveFrameInput | null>(null)
  const callbacks = useRef<LiveFrameCallbacks | null>(null)
  const activeHandle = useRef<PreviewActiveEditHandle | null>(null)
  // The editor's draft revision after the last letter it accepted from here.
  const acceptedDraft = useRef(-1)
  function captureHandle(handle: PreviewActiveEditHandle | null) {
    activeHandle.current = handle
  }
  const enabledLocalesKey = JSON.stringify(config.enabledLocales)

  useEffect(() => {
    const enabledLocales: string[] = JSON.parse(enabledLocalesKey)
    const frameIdentity = { sessionId, pageId, locale }
    const frameWindow = window as LiveFrameWindow
    const generation = crypto.randomUUID()
    let live = true
    let ordered = false
    let draftRevision = -1
    let inputRevision = -1
    acceptedDraft.current = -1
    const accepts = (next: LiveFrameInput) =>
      live &&
      validLiveFrameInput(next) &&
      next.buildId === PREVIEW_BUILD_ID &&
      sameLiveFrameIdentity(frameIdentity, next) &&
      next.defaultLocale === config.defaultLocale &&
      next.languageVersion === config.languageVersion &&
      enabledLocales.includes(next.locale)
    const acceptsOrdering = (next: LiveFrameInput) =>
      next.ordering
        ? next.ordering.generation === generation &&
          next.ordering.draftRevision >= draftRevision &&
          next.ordering.inputRevision > inputRevision
        : !ordered
    const replaceInput = (next: LiveFrameInput) => {
      if (!accepts(next) || !acceptsOrdering(next)) return false
      if (next.ordering) {
        ordered = true
        draftRevision = next.ordering.draftRevision
        inputRevision = next.ordering.inputRevision
      }
      inputRef.current = next
      setInput(next)
      return true
    }
    const bridge: LiveFrameBridge = {
      ...frameIdentity,
      generation,
      buildId: PREVIEW_BUILD_ID,
      connect(next, nextCallbacks) {
        if (!accepts(next) || !acceptsOrdering(next)) return false
        callbacks.current = nextCallbacks
        nextCallbacks.context(false)
        return replaceInput(next)
      },
      replaceInput,
      acknowledgeDraftRevision(revision) {
        if (
          live &&
          ordered &&
          Number.isSafeInteger(revision) &&
          revision > draftRevision
        )
          acceptedDraft.current = draftRevision = revision
      },
      disconnect() {
        callbacks.current?.activeEditor?.(null, { contract: "inline" })
        if (!live) return
        callbacks.current = null
        inputRef.current = null
        setInput(null)
      },
      flush: () => activeHandle.current?.flush?.(),
      discardActiveEdit: () => {
        if (live) activeHandle.current?.discardActiveEdit?.()
      },
      capture: () => null,
      acceptCapture() {},
      isComposing: () => live && (activeHandle.current?.isComposing() ?? false),
      hasActiveSession: () =>
        live && (activeHandle.current?.hasActiveSession() ?? false),
    }
    frameWindow.__formulacmsLiveFrame = bridge
    const announce = (type: "ready" | "retired" | "unloading") =>
      window.parent.postMessage(
        {
          source: LIVE_FRAME_SOURCE,
          type,
          ...frameIdentity,
          generation,
          buildId: PREVIEW_BUILD_ID,
        },
        window.location.origin
      )
    const hello = (event: MessageEvent) => {
      if (
        event.source === window.parent &&
        event.origin === window.location.origin &&
        event.data?.source === LIVE_FRAME_SOURCE &&
        event.data?.type === "hello" &&
        sameLiveFrameIdentity(event.data, frameIdentity)
      )
        announce("ready")
    }
    const save = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault()
        if (!event.repeat) callbacks.current?.save()
      }
    }
    const pagehide = (event: PageTransitionEvent) => {
      // A BFCache-retained realm resumes with this same bridge and needs no reconnect.
      if (event.persisted) return
      announce("unloading")
      live = false
      callbacks.current = null
      inputRef.current = null
      activeHandle.current = null
    }
    window.addEventListener("message", hello)
    window.addEventListener("keydown", save)
    window.addEventListener("pagehide", pagehide)
    announce("ready")
    return () => {
      announce("retired")
      live = false
      callbacks.current = null
      if (frameWindow.__formulacmsLiveFrame === bridge)
        delete frameWindow.__formulacmsLiveFrame
      window.removeEventListener("message", hello)
      window.removeEventListener("keydown", save)
      window.removeEventListener("pagehide", pagehide)
    }
  }, [
    sessionId,
    pageId,
    locale,
    config.defaultLocale,
    config.languageVersion,
    enabledLocalesKey,
  ])

  if (!input) return <p role="status">{t("frameLoading")}</p>
  return (
    <RichTextHistoryGuard
      disabled={!!input.historyActionsPending}
      isPending={() => !!inputRef.current?.historyActionsPending}
    >
    <LiveFrameRenderBoundary
      onError={() => {
        callbacks.current?.context(false)
        callbacks.current?.unavailable()
      }}
      message={t("frameUnavailable")}
    >
      <LiveFrameContext
        input={input}
        presentationCatalog={presentationCatalog}
        onContext={(ready) => callbacks.current?.context(ready)}
        onUnavailable={() => callbacks.current?.unavailable()}
      >
        {(ctx, mediaUrls, ready, publishedAt, fill) => (
          <PresentationLocaleProvider
            value={{
              locale: input.locale,
              defaultLocale: input.defaultLocale,
              publicPath: ready ? (publicPath ?? null) : null,
            }}
          >
            <ThemeProvider
              forcedTheme={input.mode}
              storageKey="page-preview-theme"
              disableHotkey
            >
              <div
                onClickCapture={(event) => {
                  // Preview chrome is view-only; block interactions are intercepted below.
                  if (
                    event.target instanceof Element &&
                    !event.target.closest(
                      "[data-preview-block-occurrence], [data-preview-field='page.heading']"
                    )
                  ) {
                    event.preventDefault()
                    event.stopPropagation()
                  }
                }}
                onSubmitCapture={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                }}
              >
                <PublicSiteShell {...shell}>
                  <PageLivePreviewCanvas
                    pageType={page.pageType}
                    title={input.title}
                    heading={input.heading}
                    blocks={input.blocks}
                    contentEpoch={input.contentEpoch}
                    draftRevision={input.ordering?.draftRevision}
                    getAcceptedDraftRevision={() => acceptedDraft.current}
                    inlineEditEcho={input.inlineEditEcho}
                    locale={input.locale}
                    defaultLocale={input.defaultLocale}
                    selectedBlockId={input.selectedBlockId}
                    controlledInlineEnabled={input.inlineEditingEnabled}
                    renderContext={ctx}
                    onSelectBlock={(id) => callbacks.current?.selectBlock(id)}
                    onSelectBlockFallback={(id) =>
                      callbacks.current?.selectBlockFallback?.(id)
                    }
                    onSelectField={(target, result) =>
                      callbacks.current?.selectField(target, result)
                    }
                    onInlineEditCommit={(commit) =>
                      callbacks.current?.commit({
                        ...commit,
                        frameBinding: {
                          sessionId,
                          pageId,
                          generation:
                            (window as LiveFrameWindow).__formulacmsLiveFrame
                              ?.generation ?? "",
                          buildId: PREVIEW_BUILD_ID,
                          languageVersion: input.languageVersion,
                        },
                      })
                    }
                    onActiveEditChange={(commit) => {
                      callbacks.current?.change(
                        commit
                          ? {
                              ...commit,
                              frameBinding: {
                                sessionId,
                                pageId,
                                generation:
                                  (window as LiveFrameWindow)
                                    .__formulacmsLiveFrame?.generation ?? "",
                                buildId: PREVIEW_BUILD_ID,
                                languageVersion: input.languageVersion,
                              },
                            }
                          : null
                      )
                    }}
                    onActiveEditConflict={() => callbacks.current?.conflict()}
                    onActiveEditHandleChange={captureHandle}
                    onActiveEditorChange={(editor, info) => callbacks.current?.activeEditor?.(editor, info)}
                    onFocusToolbar={() => callbacks.current?.focusToolbar?.()}
                    renderBlocksTransform={(blocks) =>
                      applyFreshImageUrls(fill(blocks), mediaUrls) as Block[]
                    }
                    renderPage={(blocks, context) => {
                      // Unsaved field values replace the stored ones, so
                      // e.g. an author's name and role update live.
                      const livePage = {
                        ...page,
                        publishedAt,
                        ...liveFrameFieldValues(
                          page.pageType,
                          "sharedFields",
                          input.sharedFields
                        ),
                      }
                      const liveContent = {
                        ...liveFrameFieldValues(
                          page.pageType,
                          "localizedFields",
                          input.localizedFields
                        ),
                        title: input.title,
                        // Only a type with a Heading declares this field.
                        ...(input.heading === undefined
                          ? {}
                          : { heading: input.heading }),
                      }
                      const locales = {
                        locale: input.locale,
                        renderLocale: input.locale,
                        defaultLocale: input.defaultLocale,
                      }
                      return renderer.kind === "pureForm" ? (
                        <renderer.Component
                          page={
                            applyFreshImageUrls(
                              {
                                ...livePage,
                                content: { [input.locale]: liveContent },
                              },
                              mediaUrls
                            ) as PureFormRendererProps["page"]
                          }
                          ctx={ctx}
                          {...locales}
                        />
                      ) : (
                        <renderer.Component
                          page={livePage as BlockBodyRendererProps["page"]}
                          content={{ ...liveContent, blocks }}
                          blocks={blocks}
                          ctx={context}
                          {...locales}
                        />
                      )
                    }}
                  />
                </PublicSiteShell>
              </div>
            </ThemeProvider>
          </PresentationLocaleProvider>
        )}
      </LiveFrameContext>
    </LiveFrameRenderBoundary>
    </RichTextHistoryGuard>
  )
}

/** No subscriptions: used while a changed id set waits for its new request. */
const NO_QUERIES: RequestForQueries = {}

/**
 * The display-context reads (image URLs, link paths, relation cards), each kind
 * split into groups of at most `ID_BATCH_MAX` sorted ids, the most one batch
 * read accepts. Keys are `<kind>:<group index>`.
 */
function dependencyQueries(
  storageIds: Id<"_storage">[],
  pageIds: Id<"pages">[],
  relationIds: Id<"pages">[],
  tagIds: Id<"cmsTags">[],
  locale: string,
  languageVersion: number
): RequestForQueries {
  const queries: RequestForQueries = {}
  chunkIds(storageIds).forEach((group, index) => {
    queries[`media:${index}`] = {
      query: api.cms.media.getStorageUrls,
      args: { storageIds: group },
    }
  })
  chunkIds(pageIds).forEach((group, index) => {
    queries[`paths:${index}`] = {
      query: api.cms.pages.getLocalizedPathsByIds,
      args: { ids: group, locale, languageVersion },
    }
  })
  chunkIds(relationIds).forEach((group, index) => {
    queries[`cards:${index}`] = {
      query: api.cms.pages.getRelationCardsByIds,
      args: { ids: group, locale, includeDrafts: true },
    }
  })
  chunkIds(tagIds).forEach((group, index) => {
    queries[`tags:${index}`] = {
      query: api.cms.entryTags.publicNames,
      args: { tagIds: group, locale },
    }
  })
  return queries
}

/**
 * useQueries resubscribes whenever its argument object changes, so the request
 * is made again only when its key changes. Nothing is subscribed without
 * access, or while a new request waits to be stored; every answer then counts
 * as loading.
 */
function useKeyedQueries(
  authorized: boolean,
  key: string,
  make: () => RequestForQueries
): (name: string) => unknown {
  const [request, setRequest] = useState(() => ({ key, queries: make() }))
  if (request.key !== key) setRequest({ key, queries: make() })
  const current = authorized && request.key === key
  const results = useQueries(current ? request.queries : NO_QUERIES)
  return (name) => (current ? results[name] : undefined)
}

/** Independent reads form display context, never Save or field-write authority. */
function LiveFrameContext({
  input,
  presentationCatalog,
  onContext,
  onUnavailable,
  children,
}: {
  input: LiveFrameInput
  presentationCatalog?: BlockPresentationCatalog
  onContext(ready: boolean): void
  onUnavailable(): void
  children(
    ctx: BlockRenderContext,
    mediaUrls: Record<string, string | null>,
    ready: boolean,
    /** The date that visitors see in this language: its first publication. */
    publishedAt: number | undefined,
    /** Posts as rows, for the drawing only; the draft keeps the rows by hand. */
    fill: (blocks: Block[]) => Block[]
  ): ReactNode
}) {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const authenticated = !isLoading && isAuthenticated
  const view = useQuery(
    api.cms.pages.getForEdit,
    authenticated ? { id: input.pageId as Id<"pages"> } : "skip"
  )
  const config = useQuery(
    api.cms.settings.getSiteConfig,
    authenticated ? {} : "skip"
  )
  const authorized =
    authenticated &&
    supportsLivePreviewFrame(view?.page.pageType) &&
    config?.enabledLocales.includes(input.locale) === true &&
    config.languageVersion === input.languageVersion &&
    config.defaultLocale === input.defaultLocale
  const publishedAt = useQuery(
    api.cms.pages.getFirstPublishedAt,
    authorized
      ? { id: input.pageId as Id<"pages">, locale: input.locale }
      : "skip"
  )
  const needsModuleAvailability = input.blocks.some(
    (block) => readBlockDefinition(block.type)?.requiresModule
  )
  const moduleAvailability = useQuery(
    api.cms.modules.publicBlockAvailability,
    authorized && needsModuleAvailability ? {} : "skip"
  )
  // The posts of each list come first: their pictures and addresses are
  // among the ids below. The setting is the one on screen, saved or not.
  const lists = listReads(input.blocks)
  const listAnswer = useKeyedQueries(
    authorized,
    JSON.stringify([lists, input.locale, input.languageVersion]),
    () =>
      Object.fromEntries(
        lists.map(({ key, setting }) => [
          key,
          {
            query: api.cms.listRows.postsForList,
            args: { setting, locale: input.locale, languageVersion: input.languageVersion },
          },
        ])
      )
  )
  const listPages: Record<string, ListPostsPage | undefined> = Object.fromEntries(
    lists.map(({ key }) => [key, listAnswer(key) as ListPostsPage | undefined])
  )
  const fill = (blocks: Block[]) =>
    fillLists(blocks, listPages, {
      noContent: getPublicMessages(input.locale).chrome.noContent,
      locale: input.locale,
      timeZone: config?.timezone,
    })
  const shownBlocks = fill(input.blocks)
  // The fields of the entry count too: a type can have fields only.
  const values = [shownBlocks, input.sharedFields, input.localizedFields]
  const storage = new Set<Id<"_storage">>()
  collectImageStorageIds(values, storage)
  const storageIds = [...storage].toSorted()
  const pageIds = collectPageIds(values).toSorted()
  const relationIds = collectRelationIds(shownBlocks).toSorted()
  const tagIds = collectTagIds(input.pageType, [input.sharedFields, input.localizedFields])
  // Each kind reads in groups the batch reads accept, so every image, link
  // and relation resolves.
  const dependencyKey = JSON.stringify([
    storageIds,
    pageIds,
    relationIds,
    tagIds,
    input.locale,
    input.languageVersion,
  ])
  const dependencyAnswer = useKeyedQueries(authorized, dependencyKey, () =>
    dependencyQueries(
      storageIds,
      pageIds,
      relationIds,
      tagIds,
      input.locale,
      input.languageVersion
    )
  )
  const groupAnswers = (kind: string, ids: readonly string[]) =>
    chunkIds(ids).map((_, index) => dependencyAnswer(`${kind}:${index}`))
  const mediaAnswers = groupAnswers("media", storageIds)
  const pathAnswers = groupAnswers("paths", pageIds)
  const cardAnswers = groupAnswers("cards", relationIds)
  const tagAnswers = groupAnswers("tags", tagIds)
  // A failed group fails the frame as a failed useQuery does: the render
  // boundary catches it and the parent offers Retry.
  const failure = [...Object.values(listPages), ...mediaAnswers, ...pathAnswers, ...cardAnswers, ...tagAnswers].find(
    (value) => value instanceof Error
  )
  if (failure) throw failure
  const loaded = (answers: unknown[]) =>
    answers.every((value) => value !== undefined)
  // `undefined` is a date without an answer yet; `null` is an entry that was
  // never published. A failed read throws and the parent offers Retry.
  const ready =
    authorized &&
    publishedAt !== undefined &&
    (!needsModuleAvailability || moduleAvailability !== undefined) &&
    loaded(Object.values(listPages)) &&
    loaded(mediaAnswers) &&
    loaded(pathAnswers) &&
    loaded(cardAnswers) &&
    loaded(tagAnswers)
  const unavailable =
    (!isLoading && !isAuthenticated) ||
    (authenticated &&
      view !== undefined &&
      config !== undefined &&
      !authorized)
  useLayoutEffect(() => {
    onContext(ready)
    if (unavailable) onUnavailable()
  }, [ready, unavailable, onContext, onUnavailable])
  const ctx: BlockRenderContext = {
    locale: input.locale,
    presentationLocale: input.locale,
    defaultLocale: input.defaultLocale,
    timeZone: config?.timezone,
    languageVersion: input.languageVersion,
    pagePaths: ready
      ? mergeGroupAnswers(pathAnswers as BlockRenderContext["pagePaths"][])
      : {},
    relationCards: ready
      ? mergeGroupAnswers(
          cardAnswers as NonNullable<BlockRenderContext["relationCards"]>[]
        )
      : {},
    tagNames: ready ? mergeGroupAnswers(tagAnswers as Record<string, string>[]) : {},
    presentationCatalog,
    moduleAvailability: authorized ? (moduleAvailability ?? {}) : {},
  }
  const mediaUrls = ready
    ? mergeGroupAnswers(mediaAnswers as Record<string, string | null>[])
    : {}
  return children(ctx, mediaUrls, ready, publishedAt ?? undefined, fill)
}

/** Rendering failures cannot destroy the parent draft or escape the frame. */
class LiveFrameRenderBoundary extends Component<
  { children: ReactNode; onError(): void; message: string },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError()
  }
  render() {
    return this.state.failed ? (
      <p role="status">{this.props.message}</p>
    ) : (
      this.props.children
    )
  }
}
