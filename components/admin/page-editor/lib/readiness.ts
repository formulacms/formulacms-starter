import { isEntryFieldItem, isMissingPageName } from "./checklist"
import { isWarningGap } from "@/convex/lib/blocks/requiredFields"
import type { PrePublishChecklist } from "./types"
import en from "@/messages/admin/en.json"
import type { ChecklistTarget } from "./checklist-target"
import type { PrePublishChecklistItem } from "./types"
type SuggestionKey = keyof typeof en.editor.readiness.suggestions
type SuggestionTranslator = (key: SuggestionKey, values?: Record<string, string>) => string
const defaultCopy: SuggestionTranslator = (key, values) =>
  Object.entries(values ?? {}).reduce((text, [key, value]) => text.replace(`{${key}}`, value), en.editor.readiness.suggestions[key] as string)

export type PageReadinessSuggestion =
  | { id: "focus-field"; label: string; item: PrePublishChecklistItem; target: ChecklistTarget; locale: string }
  | { id: "focus-title"; label: string; item: PrePublishChecklistItem; locale?: string }
  /** The empty page address: Settings › URL identifier. */
  | { id: "focus-address"; label: string; item: PrePublishChecklistItem; locale?: string }
  | { id: "add-content"; label: string; locale?: string }
  | { id: "open-content"; label: string; locale?: string }
  | { id: "open-seo"; label: string; locale?: string }
  | { id: "generate-meta"; label: string; locale?: string }
  | { id: "review-locale"; label: string; locale: string }
  /** A link to another language's tab (`href` also opens it in a new tab). */
  | { id: "open-locale"; label: string; locale: string; href: string }

/** A language name inside a sentence of the admin language ("French", "français"). */
export function languageNameInSentence(code: string, interfaceLocale: string): string {
  try {
    return new Intl.DisplayNames([interfaceLocale], { type: "language" }).of(code) ?? code
  } catch {
    return code
  }
}

const CONTENT_ISSUE_CODES = new Set([
  "h1_missing",
  "h1_multiple",
  "missing_required_block_field",
  "missing_required_field",
  "missing_image_alt_text",
  "broken_internal_link",
  "archived_relation_target",
  "sample_link",
  "missing_link_address",
  "placeholder_image",
  "placeholder_icon",
  "optional_empty",
  "list_without_posts",
  "list_not_fillable",
  "list_without_title",
  "list_place_empty",
])

export function isChecklistHeading(item: PrePublishChecklistItem) {
  return item.code === "missing_heading" || item.code === "missing_default_locale_title"
}

/** The link warnings: "Edit text" leads to their field. */
export function isLinkWarning(item: PrePublishChecklistItem) {
  return item.code === "sample_link" || item.code === "missing_link_address"
}

export function hasChecklistBlockField(item: PrePublishChecklistItem) {
  return item.code === "missing_required_block_field" ||
    item.code === "broken_internal_link" ||
    item.code === "archived_relation_target" ||
    isLinkWarning(item) ||
    item.code === "list_without_posts" ||
    isWarningGap(item.code)
}

export function buildPageReadinessSuggestions(
  checklist: PrePublishChecklist,
  { canGenerateMeta, t = defaultCopy, resolveTarget }: {
    canGenerateMeta: boolean
    t?: SuggestionTranslator
    resolveTarget?: (item: PrePublishChecklistItem) => ChecklistTarget
  }
): PageReadinessSuggestion[] {
  const items = [...checklist.blockers, ...checklist.warnings]
  const codes = new Set(items.map((item) => item.code))
  const suggestions: PageReadinessSuggestion[] = []
  const firstLocaleFor = (matchingCodes: ReadonlySet<string>) =>
    items.find((item) => matchingCodes.has(item.code))?.locales?.[0]

  const heading = items.find((item) => isChecklistHeading(item))
  if (heading) {
    suggestions.push({
      id: "focus-title",
      label: heading.code === "missing_heading"
        ? t("addHeading")
        : t(isMissingPageName(heading) ? "addName" : "addTitle"),
      item: heading,
      locale: heading.locales?.[0],
    })
  }

  const address = checklist.blockers.find((item) => item.code === "missing_address")
  if (address) {
    suggestions.push({
      id: "focus-address",
      label: t("addAddress"),
      item: address,
      locale: address.locales?.[0],
    })
  }

  if (codes.has("missing_default_locale_content")) {
    suggestions.push({
      id: "add-content",
      label: t("addContent"),
      locale: firstLocaleFor(new Set(["missing_default_locale_content"])),
    })
  }

  const fieldBlocker = checklist.blockers.find((item) =>
    item.code !== "h1_missing" && item.code !== "h1_multiple" && CONTENT_ISSUE_CODES.has(item.code)
  )
  // One focus action: a blocker first, else the field of the first link,
  // placeholder or empty field warning.
  const fieldWarning = checklist.warnings.find((item) =>
    isLinkWarning(item) || isWarningGap(item.code))
  if (!fieldBlocker && fieldWarning && resolveTarget) {
    const target = resolveTarget(fieldWarning)
    suggestions.push({
      id: "focus-field",
      label: isLinkWarning(fieldWarning)
        ? t("editText")
        : target.fieldPath
          ? t("goToField", { label: target.label })
          : t("reviewContent"),
      item: fieldWarning,
      target,
      locale: target.locale,
    })
  } else if (fieldBlocker && resolveTarget) {
    const target = resolveTarget(fieldBlocker)
    suggestions.push({
      id: "focus-field",
      label: target.fieldPath && (isEntryFieldItem(fieldBlocker) || hasChecklistBlockField(fieldBlocker))
        ? t("goToField", { label: target.label })
        : t("reviewContent"),
      item: fieldBlocker,
      target,
      locale: target.locale,
    })
  } else if (items.some((item) => CONTENT_ISSUE_CODES.has(item.code))) {
    suggestions.push({
      id: "open-content",
      label: t("reviewContent"),
      locale: firstLocaleFor(CONTENT_ISSUE_CODES),
    })
  }

  if (codes.has("missing_seo_description")) {
    const locale = firstLocaleFor(new Set(["missing_seo_description"]))
    suggestions.push(
      canGenerateMeta
        ? { id: "generate-meta", label: t("generateSeo"), locale }
        : { id: "open-seo", label: t("reviewSeo"), locale }
    )
  }

  // The open tab's own missing version: open a language that has content.
  // Its "Review … content" would only reopen this tab.
  const absentSource = items.find((item) => item.absentLanguage?.source)?.absentLanguage?.source
  if (absentSource) {
    suggestions.push({
      id: "open-locale",
      label: t("openLocale", { locale: absentSource.name }),
      locale: absentSource.locale,
      href: absentSource.href,
    })
  }

  const missingLocales = new Set<string>()
  for (const item of items) {
    if (item.code !== "missing_enabled_locale_translation" || item.absentLanguage) continue
    for (const locale of item.locales ?? []) missingLocales.add(locale)
  }
  for (const locale of [...missingLocales].sort()) {
    suggestions.push({
      id: "review-locale",
      label: t("reviewLocale", { locale: locale.toUpperCase() }),
      locale,
    })
  }

  return suggestions
}

/**
 * The admin accent ring (the Publish green) a "Go to field" target wears while
 * it keeps focus (owner, 2026-11-29). The admin rule wins over the
 * element's own neutral focus-visible ring when a keyboard started the jump.
 */
export const GO_TO_FIELD_RING = ["ring-3", "go-to-field-ring"] as const

/**
 * Rings the next element that takes focus and matches `isTarget`, until it
 * loses focus. Focus may land a few frames later (a lazily loaded editor), so
 * this waits up to `waitMs`, and stops early when the user points elsewhere.
 * A non-matching focus (a closing popover returning focus to its trigger) is
 * skipped. The returned function cancels the wait and removes any ring.
 */
export function ringNextFocusedTarget(
  isTarget: (element: HTMLElement) => boolean,
  { root = document, waitMs = 5_000 }: { root?: Document; waitMs?: number } = {}
): () => void {
  let ringed: HTMLElement | null = null
  const unring = () => {
    ringed?.classList.remove(...GO_TO_FIELD_RING)
    ringed?.removeEventListener("focusout", unring)
    ringed = null
  }
  const stopWaiting = () => {
    root.removeEventListener("focusin", onFocusIn, true)
    root.removeEventListener("pointerdown", stopWaiting, true)
    root.defaultView?.clearTimeout(timer)
  }
  function onFocusIn(event: FocusEvent) {
    const element = event.target
    if (!(element instanceof HTMLElement) || !isTarget(element)) return
    stopWaiting()
    ringed = element
    element.classList.add(...GO_TO_FIELD_RING)
    element.addEventListener("focusout", unring)
  }
  root.addEventListener("focusin", onFocusIn, true)
  root.addEventListener("pointerdown", stopWaiting, true)
  const timer = root.defaultView?.setTimeout(stopWaiting, waitMs)
  return () => {
    stopWaiting()
    unring()
  }
}
