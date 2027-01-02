"use client"

import {
  collectDynamicListSources,
  dynamicListSourceKey,
  isColumnPanel,
  panelBlocks,
  panelSections,
  type DynamicListSource,
  type LocalePanelSection,
  type NavItem,
  type Target,
} from "@/convex/lib/menu"

import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import { getContentDefault } from "@/lib/i18n/content-defaults"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useConfirm } from "@/components/providers/confirm-provider"
import {
  hasMenuText,
  menuDraftEqual,
  menuErrors,
  menuTextValid,
  trimMenuTargetUrls,
  type TargetIntent,
} from "@/lib/admin/menu/validation"
import {
  EmptyLocaleIcon,
  MenuValidationContext,
  useErrorExpansion,
  useMenuReorder,
  useMenuValidation,
} from "./menu-validation"
import { menuAfterSave } from "@/lib/admin/menu/menu-after-save"
import { decideMenu } from "@/lib/admin/menu/public-visibility"
import { useMutation, useQueries, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import {
  ArrowLeft,
  CircleAlert,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Plus,
  Save,
} from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "@/lib/toast"
import { fixedSiteMode } from "@/lib/site-mode"
import { api } from "@/convex/_generated/api"
import { MenuLabel } from "@/components/menu-icons"
import { useMenuIcon } from "./icon-picker"
import { generateMenuId, type LocaleNavItem } from "@/convex/lib/menu"
import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { assertRequiredBlockContent } from "@/convex/lib/blocks/requiredContent"
import type { Locale } from "@/lib/i18n/config"
import {
  localesWithMenuText,
  mergeLocale,
  panelBlockLocales,
  projectLocale,
  replaceDefaultLocale,
  retainAuthoredAlt,
  withAuthoredAlt,
} from "@/lib/admin/menu/locale-projection"
import { moveItem } from "@/lib/use-drag-reorder"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useRegisterLeaveGuard } from "@/components/admin/leave-guard"
import { LocaleTabs } from "@/components/admin/locale-tabs"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { CanonicalNavItemEditor } from "./canonical-nav-item-editor"
import { MenuBlocksPreview } from "./menu-blocks-preview"
import { PanelBlocksEditor } from "./panel-blocks-editor"
import { blockGapPath, blockWarningItems, checklistItemsKey, publishBlockerMessage } from "@/components/admin/page-editor/lib/checklist"
import { useChecklistTarget } from "@/components/admin/page-editor/lib/checklist-target"
import { usePrePublishReadinessCopy } from "@/components/admin/page-editor/lib/pre-publish-readiness"
import { languageNameInSentence, ringNextFocusedTarget } from "@/components/admin/page-editor/lib/readiness"
import type { PrePublishChecklistItem } from "@/components/admin/page-editor/lib/types"
import { MenuAddressField, MenuTargetField } from "./menu-target-field"

interface MenuEditorProps {
  slug: string
}

interface MenuEditorDraft {
  locale: Locale
  expectedUpdatedAt: number | null
  values: LocaleNavItem[]
  placeholders: LocaleNavItem[] | null
}

function newNavItem(locale: string): LocaleNavItem {
  return { id: generateMenuId(), label: getContentDefault(locale, "menuItem") }
}

/** The item and the block that the server refuses for a page or a picture that is gone. */
function refusedBlock(error: unknown): { itemId: string; blockType: string } | undefined {
  const data = error instanceof ConvexError ? (error.data as { itemId?: unknown; blockType?: unknown } | null) : null
  return typeof data?.itemId === "string" && typeof data.blockType === "string"
    ? { itemId: data.itemId, blockType: data.blockType }
    : undefined
}

export function MenuEditor({ slug }: MenuEditorProps) {
  const t = useTranslations("menus.editor")
  const adminLocale = useLocale()
  const caughtError = useCaughtError()
  const checklistTarget = useChecklistTarget()
  const { itemMessage, copy: readinessCopy } = usePrePublishReadinessCopy()
  const acknowledgedWarnings = useRef("")
  const tList = useTranslations("menus.list")
  const confirm = useConfirm()
  const router = useRouter()
  const editorRef = useRef<HTMLDivElement>(null)
  const saveReasonId = useId()
  const [intents, setIntents] = useState<Record<string, TargetIntent>>({})
  const [attempt, setAttempt] = useState(0)
  const [emptyField, setEmptyField] = useState<ReturnType<typeof useMenuValidation>["emptyField"]>(null)
  const stopRing = useRef<(() => void) | null>(null)
  useEffect(() => () => stopRing.current?.(), [])
  const [focusRequest, setFocusRequest] = useState<{ key: string } | null>(null)
  const siteConfig = useQuery(api.cms.settings.getSiteConfig)
  const owner = useQuery(api.cms.owner.getOwnerSession)
  const ownerResolved = owner !== undefined && owner !== null
  const canList = ownerResolved
  const canUpdate = ownerResolved
  const enabledLocales = (siteConfig?.enabledLocales ?? []) as Locale[]
  const defaultLocale = siteConfig?.defaultLocale as Locale | undefined
  const [locale, setLocale] = useState<Locale | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [draft, setDraft] = useState<MenuEditorDraft | null>(null)
  const activeLocale = draft?.locale ?? locale ?? defaultLocale
  const menu = useQuery(api.cms.menus.getCanonical, canList ? { slug } : "skip")
  const configuredSiteUrl = useQuery(
    api.cms.menus.getConfiguredSiteUrl,
    canList ? {} : "skip"
  )
  const saveMenu = useMutation(api.cms.menus.saveCanonical)
  const canonicalNav = menu?.nav ?? []
  const savedNav =
    activeLocale && defaultLocale
      ? projectLocale(canonicalNav, activeLocale, defaultLocale)
      : []
  const defaultNav = defaultLocale
    ? projectLocale(canonicalNav, defaultLocale, defaultLocale)
    : []
  const savedDraft: MenuEditorDraft | null =
    activeLocale && defaultLocale && menu !== undefined
      ? {
          locale: activeLocale,
          expectedUpdatedAt: menu?.updatedAt ?? null,
          values: savedNav,
          placeholders: activeLocale === defaultLocale ? null : defaultNav,
        }
      : null
  const activeDraft = draft ?? savedDraft
  const nav = activeDraft?.values ?? []
  const errors = menuErrors(nav, intents, configuredSiteUrl)
  const hasInvalidAddress = errors.some((error) => error.code === "url")
  const hasChanges =
    !menuDraftEqual(nav, savedNav) ||
    errors.some((error) => error.code === "page")
  // A Save that is off because nothing changed needs no reason (owner, 2026-11-25).
  const saveDisabledReason = hasInvalidAddress ? t("invalidAddress") : null
  const menuName =
    slug === "primary" || slug === "footer"
      ? tList(`defaults.${slug}.name`)
      : slug
  const menuDescription =
    slug === "primary" || slug === "footer"
      ? tList(`defaults.${slug}.description`)
      : t("description", { slug })
  useEffect(() => {
    document.title = menuName
  }, [menuName])
  useEffect(() => {
    if (!focusRequest) return
    const field = Array.from(
      editorRef.current?.querySelectorAll<HTMLElement>("[data-menu-field]") ??
        []
    ).find(
      (element) =>
        element.dataset.menuField === focusRequest.key &&
        Boolean(element.querySelector("input,button"))
    )
    const control = field?.matches("input,button")
      ? field
      : field?.querySelector<HTMLElement>("input,button")
    control?.focus()
  }, [focusRequest])
  useEffect(() => {
    if (!hasChanges) return
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", beforeUnload)
    return () => window.removeEventListener("beforeunload", beforeUnload)
  }, [hasChanges])
  const confirmLeave = (returnFocusTo?: HTMLElement) =>
    confirm({ title: t("leaveConfirm"), returnFocusTo })
  useRegisterLeaveGuard(hasChanges, confirmLeave)
  const canEditStructure = activeLocale === defaultLocale
  // The header is the menu with panels that open.
  const withBlocks = slug === "primary"
  const availableText = localesWithMenuText(canonicalNav)
  const availableLocales = enabledLocales.filter((candidate) =>
    availableText.has(candidate)
  )
  const sourceLocales = availableLocales.filter(
    (candidate) => candidate !== activeLocale
  )
  const { dragHandlers, handle, feedback } = useMenuReorder(
    (from, to) => {
      if (canEditStructure) setNav(moveItem(nav, from, to))
    },
    nav.map((item) => item.label)
  )

  function setNav(next: LocaleNavItem[]) {
    if (!canUpdate || !savedDraft) return
    setEmptyField(null)
    setDraft((current) => {
      const previous = current ?? savedDraft
      return {
        ...previous,
        values: retainAuthoredAlt(previous.values, next),
      }
    })
  }

  /** What a question adds when the panel of this item goes with its blocks. Only a site with one language has no language to name. */
  function lostBlocks(item: LocaleNavItem): string | undefined {
    if (!activeLocale) return
    const languages = panelBlockLocales(canonicalNav.find(({ id }) => id === item.id), item, activeLocale)
    if (!languages.length) return
    if (new Set<string>([...enabledLocales, ...languages]).size === 1) return t("blocksDeleted")
    return t("blocksDeletedIn", {
      languages: new Intl.ListFormat(adminLocale).format(languages.map((code) => languageNameInSentence(code, adminLocale))),
    })
  }

  async function handleLocaleChange(next: Locale) {
    if (next === activeLocale) return
    if (hasChanges && !(await confirm({ title: t("discardConfirm") }))) return
    setDraft(null)
    setIntents({})
    setAttempt(0)
    setLocale(next)
  }

  async function handleCopyFromLocale(source: Locale) {
    if (!activeLocale || !defaultLocale) return
    const currentCanonical = activeLocale === defaultLocale
      ? replaceDefaultLocale(canonicalNav, defaultLocale, nav)
      : mergeLocale(canonicalNav, activeLocale, nav)
    const sourceProjection = projectLocale(currentCanonical, activeLocale, defaultLocale, source)
    const losesBlocks = nav.some((item, index) => {
      const own = panelBlocks(item.panel)
      return own?.length && JSON.stringify(own) !== JSON.stringify(panelBlocks(sourceProjection[index]?.panel))
    })
    if (
      (losesBlocks || (activeLocale !== defaultLocale && hasMenuText(nav))) &&
      !(await confirm({
        title: t(losesBlocks ? "copyOverwriteBlocks" : "copyOverwrite", {
          locale: activeLocale.toUpperCase(),
          source: source.toUpperCase(),
        }),
      }))
    )
      return
    setIntents({})
    setAttempt(0)
    const copiedCanonical = mergeLocale(
      currentCanonical,
      activeLocale,
      sourceProjection
    )
    setNav(projectLocale(copiedCanonical, activeLocale, defaultLocale))
    toast.success(t("copied", { locale: source.toUpperCase() }))
  }

  /** Opens the block with the empty field and goes to the field, as Go to field of a page. */
  function showEmptyField(item: PrePublishChecklistItem, { locale: shown, values }: MenuEditorDraft) {
    const blockId = item.params?.blockId
    if (!blockId) return
    for (const { id, panel } of values) {
      const fieldPath = blockGapPath(item, (panelBlocks(panel) ?? []) as Block[], shown)
      if (!fieldPath) continue
      stopRing.current?.()
      stopRing.current = ringNextFocusedTarget((element) =>
        element.closest<HTMLElement>("[data-block-field-path]")?.dataset.blockFieldPath === fieldPath)
      setEmptyField({ itemId: id, blockId, fieldPath, nonce: attempt })
      setAttempt((current) => current + 1)
      return
    }
  }

  async function handleSave() {
    if (!canUpdate || !draft || !hasChanges || !activeLocale || !defaultLocale)
      return
    if ((canEditStructure && errors.length) || hasInvalidAddress) {
      setAttempt((current) => current + 1)
      setFocusRequest({ key: errors[0]!.key })
      toast.error(t("invalidFields"), {
        icon: <CircleAlert className="size-4 text-destructive" />,
      })
      return
    }
    const submittedDraft = draft
    setIsSaving(true)
    try {
      const nextCanonical =
        activeLocale === defaultLocale
          ? replaceDefaultLocale(
              canonicalNav,
              defaultLocale,
              submittedDraft.values
            )
          : mergeLocale(canonicalNav, activeLocale, submittedDraft.values)
      if (!menuTextValid(nextCanonical)) {
        toast.error(t("invalidFields"), {
          icon: <CircleAlert className="size-4 text-destructive" />,
        })
        return
      }
      // The server asks the same. A block that this version does not know stays as it is.
      assertRequiredBlockContent(submittedDraft.locale, {
        blocks: submittedDraft.values.flatMap(({ panel }) => panelBlocks(panel) ?? []).filter(({ type }) => readBlockDefinition(type)),
      }, "MENU_BLOCK_INCOMPLETE")
      // Save shows the menu to visitors at once, so it asks what Publish of a page asks, once for the same list.
      const warnings = submittedDraft.values
        .flatMap(({ isDisabled, panel }) => (isDisabled ? [] : (panelBlocks(panel) ?? [])))
        .filter(({ enabled }) => enabled !== false)
        .flatMap((block) => blockWarningItems(block, submittedDraft.locale))
      const warningsKey = checklistItemsKey(warnings)
      if (warnings.length && warningsKey !== acknowledgedWarnings.current) {
        if (!(await confirm({
          title: t("warningsTitle"),
          description: warnings.map(itemMessage).join("\n"),
          confirmText: t("saveAnyway"),
          cancelText: readinessCopy.reviewFirst,
        }))) return
        acknowledgedWarnings.current = warningsKey
      }
      const saved = await saveMenu({
        slug,
        locale: submittedDraft.locale,
        nav: trimMenuTargetUrls(nextCanonical),
        expectedUpdatedAt: submittedDraft.expectedUpdatedAt,
      })
      if (!warnings.length) acknowledgedWarnings.current = ""
      setDraft((current) =>
        current === submittedDraft || current === null
          ? null
          : { ...current, expectedUpdatedAt: saved.updatedAt }
      )
      toast.success(t("saved"))
    } catch (error) {
      // A block with an empty required field: the sentence of Publish for a page.
      const emptyReason = publishBlockerMessage(error, (item) => {
        showEmptyField(item, submittedDraft)
        return checklistTarget(item, submittedDraft.locale).reason
      })
      const reason = emptyReason ?? caughtError(error, t("saveFailed"))
      const block = refusedBlock(error)
      if (!block) {
        toast.error(reason)
        return
      }
      const label = (items: LocaleNavItem[] | null) => items?.find((item) => item.id === block.itemId)?.label
      const place = [
        label(submittedDraft.values) || label(submittedDraft.placeholders) || t("untitledItem"),
        adminBlockMetadata(block.blockType, adminLocale)?.label ?? block.blockType,
      ].join(" › ")
      toast.error(t("refusedBlock", { place, reason }))
    } finally {
      setIsSaving(false)
    }
  }

  const heading = (
    <div className="space-y-1">
      <Link
        href="/admin/menus"
        onClick={async (event) => {
          if (
            !hasChanges ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return
          event.preventDefault()
          if (await confirmLeave()) router.push("/admin/menus")
        }}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3" />
        {t("back")}
      </Link>
      <h1 className="text-2xl font-semibold">{menuName}</h1>
      <p className="text-sm text-muted-foreground">{menuDescription}</p>
    </div>
  )

  if (owner === undefined) {
    return <StateMessage heading={heading} message={t("loadingAccess")} />
  }
  if (!canList) {
    return <StateMessage heading={heading} message={t("noAccess")} />
  }
  if (!siteConfig || menu === undefined || !savedDraft || !activeLocale || !defaultLocale) {
    return <StateMessage heading={heading} message={t("loading")} />
  }

  if (!canUpdate) {
    return (
      <div className="max-w-3xl space-y-6">
        {heading}
        <div className="rounded-lg border bg-muted/30 p-4">
          <p className="font-medium">{t("viewOnly")}</p>
          <p className="text-sm text-muted-foreground">
            {t("viewOnlyDescription")}
          </p>
        </div>
        <LocaleTabs
          currentLocale={activeLocale}
          enabledLocales={enabledLocales}
          availableLocales={availableLocales}
          onLocaleChange={handleLocaleChange}
        />
        <ReadOnlyMenuTree nav={nav} />
      </div>
    )
  }

  return (
    <div ref={editorRef} className="max-w-3xl space-y-6">
      {/* The actions move under the title when the row is too narrow (tablet with sidebar). */}
      <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
        {heading}
        <div className="flex flex-col gap-1 sm:items-end">
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {hasChanges && (
              <span className="text-xs text-warning">
                {t("unsavedChanges")}
              </span>
            )}
            {/* From tablet width Copy and Save stay together; only the unsaved note wraps on its own. */}
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            {sourceLocales.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isSaving}
                  >
                    <Copy className="size-4" />
                    {t("copyFrom")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {sourceLocales.map((source) => (
                    <DropdownMenuItem
                      key={source}
                      onClick={() => handleCopyFromLocale(source)}
                    >
                      <Copy className="size-4" />
                      {t("copyFromLocale", { locale: source.toUpperCase() })}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              onClick={handleSave}
              disabled={!hasChanges || isSaving || hasInvalidAddress}
              aria-describedby={saveDisabledReason ? saveReasonId : undefined}
            >
              {isSaving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              {t("save")}
            </Button>
            </div>
          </div>
          {saveDisabledReason && (
            <p id={saveReasonId} className="text-xs text-muted-foreground">
              {saveDisabledReason}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <LocaleTabs
          currentLocale={activeLocale}
          enabledLocales={enabledLocales}
          availableLocales={availableLocales}
          onLocaleChange={handleLocaleChange}
          disabled={isSaving}
        />
      </div>

      <MenuValidationContext.Provider
        value={{
          attempt,
          errors,
          intents,
          siteUrl: configuredSiteUrl,
          emptyField,
          setIntent: (key, intent) => {
            setIntents((current) => ({ ...current, [key]: intent }))
            setDraft((current) => current ?? savedDraft)
          },
        }}
      >
        {canEditStructure && feedback}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-4">
          {nav.map((item, index) => (
            <div
              key={item.id}
              {...(canEditStructure ? dragHandlers(index) : {})}
            >
              {canEditStructure ? (
                <CanonicalNavItemEditor
                  item={item}
                  withBlocks={withBlocks}
                  lostBlocks={lostBlocks(item)}
                  dragHandle={handle(index)}
                  locale={activeLocale}
                  onChange={(updated) =>
                    setNav(
                      nav.map((current) =>
                        current.id === item.id ? updated : current
                      )
                    )
                  }
                  onDelete={async () => {
                    if (
                      await confirm({
                        title: t("deleteItemConfirm"),
                        description: lostBlocks(item),
                        destructive: true,
                      })
                    )
                      setNav(nav.filter((current) => current.id !== item.id))
                  }}
                  onMoveUp={() => setNav(moveItem(nav, index, index - 1))}
                  onMoveDown={() => setNav(moveItem(nav, index, index + 1))}
                  isFirst={index === 0}
                  isLast={index === nav.length - 1}
                />
              ) : (
                <LocalizedNavItemEditor
                  item={item}
                  withBlocks={withBlocks}
                  locale={activeLocale}
                  defaultLocale={defaultLocale}
                  authoredAltIds={panelSections(canonicalNav[index]?.panel)
                    .map((entry) => entry.section)
                    .filter(
                      (section) =>
                        section.kind === "featured" &&
                        Boolean(
                          section.image &&
                          Object.hasOwn(section.image.alt, activeLocale)
                        )
                    )
                    .map((section) => section.id)}
                  placeholder={activeDraft?.placeholders?.[index]}
                  onChange={(updated) =>
                    setNav(
                      nav.map((current) =>
                        current.id === item.id ? updated : current
                      )
                    )
                  }
                />
              )}
            </div>
          ))}

          {canEditStructure && (
            <Button
              variant="outline"
              onClick={() => setNav([...nav, newNavItem(activeLocale)])}
              className="w-full"
            >
              <Plus className="size-4" />
              {t("addItem")}
            </Button>
          )}

          {nav.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("empty")}
            </p>
          )}
        </div>
        <HeaderPreview nav={nav} saved={canonicalNav} slug={slug} locale={activeLocale} defaultLocale={defaultLocale} languageVersion={siteConfig.languageVersion} />
        </div>
      </MenuValidationContext.Provider>
    </div>
  )
}

function PreviewLabel({ item, dark, populated }: { item: LocaleNavItem; dark: boolean; populated: boolean }) {
  const icon = useMenuIcon(item.icon) ?? undefined
  const label = <MenuLabel item={{ ...item, icon }} dark={dark} />
  if (!populated || !icon) return label
  return <><span>{item.label}</span><span className="block rounded border p-2">{label}</span></>
}

/** The published cards of the lists in a menu. `sources` is a text: typing a label must not start the queries again. */
function useListCards(sources: string, locale: string, languageVersion: number) {
  const requests = useMemo(() => Object.fromEntries(
    (JSON.parse(sources) as DynamicListSource[]).map(source => [
      dynamicListSourceKey(source),
      { query: api.cms.pages.listRecentPublicRelationCards, args: { ...source, locale, languageVersion } },
    ])
  ), [sources, locale, languageVersion])
  return useQueries(requests)
}

function HeaderPreview({ nav, saved, slug, locale, defaultLocale, languageVersion }: {
  saved: NavItem[]
  nav: LocaleNavItem[]; slug: string; locale: string; defaultLocale: string; languageVersion: number
}) {
  // The draft as visitors get it after Save, with the rule of the public menu.
  const resolved = useQuery(api.cms.menus.getResolvedForEditor,
    saved.length ? { slug, locale, languageVersion } : "skip")
  const modules = useQuery(api.cms.modules.publicBlockAvailability, {})
  const next = saved.length && !resolved ? [] : menuAfterSave({ draft: nav, saved, shown: resolved?.nav ?? [], modules, locale, defaultLocale })
  const cards = useListCards(JSON.stringify(collectDynamicListSources(next)), locale, languageVersion)
  const { items } = decideMenu(next, cards)
  const shown = new Map(items.map(item => [item.id, item]))
  const savedIds = new Set(saved.map(item => item.id))
  const blocksAfterSave = new Map(next.map(item => [item.id, panelBlocks(item.panel)]))
  const t = useTranslations("menus.editor")
  const brand = useQuery(api.cms.settings.getPublicChrome, {})
  const siteMode = fixedSiteMode()
  const modes = siteMode ? [siteMode] : (["light", "dark"] as const)
  return (
    <aside className="min-w-0 space-y-4">
      <h2 className="font-medium">{t("preview")}</h2>
      {modes.map((mode) => (
        <div key={mode} className="space-y-1.5">
          <div className="text-xs text-muted-foreground">{t(mode)}</div>
          <header data-public-ui className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm [overflow-wrap:anywhere] ${mode === "dark" ? "dark bg-neutral-950 text-white" : "bg-white text-neutral-950"}`}>
            <strong>{brand?.siteName}</strong>
            <div className="flex flex-wrap gap-3">
              {nav.map(item => {
                const published = shown.get(item.id)
                const blocks = blocksAfterSave.get(item.id)
                // A new row without blocks shows while the owner fills it in.
                if (item.isDisabled || (!published && (savedIds.has(item.id) || panelBlocks(item.panel)?.length))) return null
                const target = published ? published.target : item.target
                return (
                  <span key={item.id} className={blocks?.length ? "w-full" : undefined}>
                    {target ? <PreviewLabel item={item} populated={!!published?.panel} dark={mode === "dark"} /> : item.label}
                    {panelSections(published?.panel).map(({ section }) =>
                      section.kind === "linkGroup" && section.links.map(link => (
                        <span className="block" key={link.id}>
                          <MenuLabel item={link} dark={mode === "dark"} />
                        </span>
                      ))
                    )}
                    {item.panel && !isColumnPanel(item.panel) && !!blocks?.length && (
                      <MenuBlocksPreview blocks={blocks} locale={locale} mode={mode} columns={item.panel.columns} />
                    )}
                  </span>
                )
              })}
            </div>
          </header>
        </div>
      ))}
    </aside>
  )
}

function LocalizedNavItemEditor({
  item,
  withBlocks,
  locale,
  defaultLocale,
  authoredAltIds,
  placeholder,
  onChange,
}: {
  item: LocaleNavItem
  withBlocks: boolean
  locale: string
  defaultLocale: string
  authoredAltIds: string[]
  placeholder: LocaleNavItem | undefined
  onChange: (item: LocaleNavItem) => void
}) {
  const t = useTranslations("menus.navigationItem")
  const tEmpty = useTranslations("menus.emptyText")
  const tPanel = useTranslations("menus.panel")
  const [expanded, setExpanded] = useErrorExpansion((error) => error.itemId === item.id)
  const labelId = useId()

  return (
    <div
      className={`overflow-hidden rounded-lg border bg-card ${item.isDisabled ? "opacity-50" : ""}`}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <div className="relative flex-1">
          <label htmlFor={labelId} className="text-sm font-medium">{t("labelPlaceholder")}</label>
          <Input
            id={labelId}
            value={item.label}
            onChange={(event) =>
              onChange({ ...item, label: event.target.value })
            }
            placeholder={placeholder?.label || t("labelPlaceholder")}
            className="h-8 pr-8 font-medium"
            aria-label={t("labelPlaceholder")}
          />
          {!item.label.trim() && (
            <EmptyLocaleIcon
              message={tEmpty("item", { locale: locale.toUpperCase() })}
            />
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => setExpanded((current) => !current)}
          aria-label={expanded ? t("collapse") : t("expand")}
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronUp className="size-4" />
          ) : (
            <ChevronDown className="size-4" />
          )}
        </Button>
      </div>

      {expanded && item.target && (
        <div className="border-t p-3" data-menu-field={item.id}>
          <LocalizedAddressField
            target={item.target}
            locale={locale}
            validationKey={item.id}
            onChange={(target) => onChange({ ...item, target })}
          />
        </div>
      )}

      {expanded && item.panel && !isColumnPanel(item.panel) && (
        <div className="space-y-3 border-t p-3">
          <section className="space-y-3 rounded-md border p-3">
            <h4 className="text-sm font-medium">{tPanel("panelSections")}</h4>
            {item.panel.sections.map((section, index) => (
              <LocalizedSectionEditor
                key={section.id}
                section={section}
                locale={locale}
                savedAltAuthored={authoredAltIds.includes(section.id)}
                placeholder={
                  placeholder?.panel && !isColumnPanel(placeholder.panel)
                    ? placeholder.panel.sections[index]
                    : undefined
                }
                onChange={(updated) =>
                  onChange({
                    ...item,
                    panel: {
                      ...(item.panel! as Extract<
                        NonNullable<LocaleNavItem["panel"]>,
                        { columns: number }
                      >),
                      sections: (isColumnPanel(item.panel!)
                        ? []
                        : item.panel!.sections
                      ).map((current) =>
                        current.id === section.id ? updated : current
                      ),
                    },
                  })
                }
              />
            ))}
          </section>
          <section className="space-y-3 rounded-md border p-3">
            <h4 className="text-sm font-medium">{tPanel("footerSections")}</h4>
            {item.panel.footer?.sections.map((section, index) => (
              <LocalizedSectionEditor
                key={section.id}
                section={section}
                locale={locale}
                savedAltAuthored={authoredAltIds.includes(section.id)}
                placeholder={placeholder?.panel?.footer?.sections[index]}
                onChange={(updated) =>
                  onChange({
                    ...item,
                    panel: {
                      ...item.panel!,
                      footer: {
                        sections: item.panel!.footer!.sections.map((current) =>
                          current.id === section.id ? updated : current
                        ),
                      },
                    },
                  })
                }
              />
            ))}
          </section>
          {withBlocks && (
            <PanelBlocksEditor
              blocks={item.panel.blocks}
              locale={locale}
              defaultLocale={defaultLocale}
              onChange={(blocks) => {
                if (item.panel && !isColumnPanel(item.panel)) onChange({ ...item, panel: { ...item.panel, blocks } })
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}

function LocalizedSectionEditor({
  section,
  locale,
  savedAltAuthored,
  placeholder,
  onChange,
}: {
  section: LocalePanelSection
  locale: string
  savedAltAuthored: boolean
  placeholder: LocalePanelSection | undefined
  onChange: (section: LocalePanelSection) => void
}) {
  const t = useTranslations("menus.items")
  const [altAuthored, setAltAuthored] = useState(false)
  const fieldId = useId()

  if (section.kind === "linkGroup") {
    const placeholderGroup =
      placeholder?.kind === "linkGroup" ? placeholder : undefined
    return (
      <div className="space-y-3 rounded-md border bg-background p-3">
        <LocalizedInput
          locale={locale}
          id={`${fieldId}-heading`}
          label={t("heading")}
          value={section.heading ?? ""}
          placeholder={placeholderGroup?.heading}
          onChange={(heading) =>
            onChange({ ...section, heading: heading || undefined })
          }
        />
        {section.links.map((link, index) => {
          const placeholderLink = placeholderGroup?.links[index]
          return (
            <div key={link.id} className="space-y-3 rounded-md border p-3">
              <LocalizedInput
                locale={locale}
                id={`${fieldId}-link-${link.id}-label`}
                label={t("buttonLabel")}
                emptyKind="link"
                value={link.label}
                placeholder={placeholderLink?.label}
                onChange={(label) =>
                  onChange({
                    ...section,
                    links: section.links.map((current) =>
                      current.id === link.id ? { ...current, label } : current
                    ),
                  })
                }
              />
              <LocalizedAddressField
                target={link.target}
                locale={locale}
                validationKey={link.id}
                onChange={(target) => onChange({
                  ...section,
                  links: section.links.map((current) =>
                    current.id === link.id ? { ...current, target } : current),
                })}
              />
              <LocalizedTextarea
                id={`${fieldId}-link-${link.id}-description`}
                label={t("description")}
                value={link.description ?? ""}
                placeholder={t("descriptionPlaceholder")}
                onChange={(description) =>
                  onChange({
                    ...section,
                    links: section.links.map((current) =>
                      current.id === link.id
                        ? { ...current, description: description || undefined }
                        : current
                    ),
                  })
                }
              />
            </div>
          )
        })}
      </div>
    )
  }

  if (section.kind === "dynamicList") {
    const placeholderList =
      placeholder?.kind === "dynamicList" ? placeholder : undefined
    return (
      <div className="space-y-3 rounded-md border bg-background p-3">
        <LocalizedInput
          locale={locale}
          id={`${fieldId}-heading`}
          label={t("heading")}
          value={section.heading ?? ""}
          placeholder={placeholderList?.heading}
          onChange={(heading) =>
            onChange({ ...section, heading: heading || undefined })
          }
        />
        {section.seeAll && (
          <LocalizedInput
            locale={locale}
            id={`${fieldId}-see-all`}
            label={t("seeAllLabel")}
            emptyKind="seeAll"
            value={section.seeAll.label}
            placeholder={placeholderList?.seeAll?.label}
            onChange={(label) =>
              onChange({
                ...section,
                seeAll: { ...section.seeAll!, label },
              })
            }
          />
        )}
        {section.seeAll && (
          <LocalizedAddressField
            target={section.seeAll.target}
            locale={locale}
            validationKey={`${section.id}-seeAll`}
            onChange={(target) => onChange({
              ...section, seeAll: { ...section.seeAll!, target },
            })}
          />
        )}
      </div>
    )
  }

  const placeholderFeatured =
    placeholder?.kind === "featured" ? placeholder : undefined
  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <LocalizedAddressField
        target={section.target}
        locale={locale}
        validationKey={section.id}
        onChange={(target) => onChange({ ...section, target })}
      />
      {section.link && (
        <LocalizedAddressField
          target={section.link.target}
          locale={locale}
          validationKey={`${section.id}-link`}
          onChange={(target) => onChange({
            ...section, link: { ...section.link!, target },
          })}
        />
      )}
      <LocalizedInput
        locale={locale}
        id={`${fieldId}-heading`}
        label={t("heading")}
        value={section.heading}
        emptyKind="section"
        placeholder={placeholderFeatured?.heading}
        onChange={(heading) => onChange({ ...section, heading })}
      />
      <LocalizedTextarea
        id={`${fieldId}-description`}
        label={t("description")}
        value={section.description ?? ""}
        placeholder={t("descriptionPlaceholder")}
        onChange={(description) =>
          onChange({ ...section, description: description || undefined })
        }
      />
      <LocalizedInput
        locale={locale}
        id={`${fieldId}-alt`}
        label={t("imageAlt")}
        value={section.image?.alt ?? ""}
        emptyKind={savedAltAuthored || altAuthored ? null : "section"}
        placeholder={placeholderFeatured?.image?.alt}
        onChange={(alt) => {
          setAltAuthored(true)
          onChange(withAuthoredAlt(section, alt))
        }}
      />
    </div>
  )
}

function LocalizedAddressField({
  target,
  locale,
  validationKey,
  onChange,
}: {
  target: Target | undefined
  locale: string
  validationKey: string
  onChange: (target: Extract<Target, { type: "external" }>) => void
}) {
  return target?.type === "external" ? (
    <div data-menu-field={validationKey}>
      <MenuAddressField value={target} locale={locale} onChange={onChange} />
    </div>
  ) : target?.type === "internal" ? (
    <MenuTargetField value={target} locale={locale} canEditTarget={false} onChange={() => {}} />
  ) : null
}

function LocalizedInput({
  id,
  locale,
  emptyKind = "heading",
  label,
  value,
  placeholder,
  onChange,
}: {
  id: string
  locale: string
  emptyKind?: "heading" | "item" | "link" | "section" | "seeAll" | null
  label: string
  value: string
  placeholder?: string
  onChange: (value: string) => void
}) {
  const tEmpty = useTranslations("menus.emptyText")
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <Input
          className="pr-8"
          id={id}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
        {emptyKind && !value.trim() && (
          <EmptyLocaleIcon
            message={tEmpty(emptyKind, { locale: locale.toUpperCase() })}
          />
        )}
      </div>
    </div>
  )
}

function LocalizedTextarea({
  id,
  label,
  value,
  placeholder,
  onChange,
}: {
  id: string
  label: string
  value: string
  placeholder?: string
  onChange: (value: string) => void
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Textarea
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
      />
    </div>
  )
}

function StateMessage({
  heading,
  message,
}: {
  heading: React.ReactNode
  message: string
}) {
  return (
    <div className="max-w-3xl space-y-6">
      {heading}
      <p className="text-sm text-muted-foreground">{message}</p>
    </div>
  )
}

function ReadOnlyMenuTree({ nav }: { nav: LocaleNavItem[] }) {
  const t = useTranslations("menus.editor")
  if (nav.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        {t("emptyReadOnly")}
      </p>
    )
  }
  return (
    <ul className="space-y-4">
      {nav.map((item) => (
        <li key={item.id} className="rounded-lg border p-4">
          <p className="font-medium">{item.label}</p>
          {item.panel && (
            <ul className="mt-3 space-y-3 border-l pl-4">
              {panelSections(item.panel)
                .map((entry) => entry.section)
                .map((section) => (
                  <li key={section.id}>
                    <p className="text-sm font-medium">
                      {section.kind === "featured"
                        ? section.heading
                        : (section.heading ?? t("untitledItem"))}
                    </p>
                    {section.kind === "linkGroup" && (
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        {section.links.map((link) => (
                          <li key={link.id}>{link.label}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  )
}
