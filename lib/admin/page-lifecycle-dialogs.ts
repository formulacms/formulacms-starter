"use client"

import { useConvex } from "convex/react"
import { useLocale, useTranslations } from "next-intl"
import type { Id } from "@/convex/_generated/dataModel"
import { pageLiveMenus, pagePublishedDescendants, pagePublishedReferrers } from "./menu-membership"
import { frenchLanguageAdjectives } from "./page-address-messages"

/** What the shared confirm dialog shows (components/providers/confirm-provider). */
export type LifecycleConfirm = {
  title: string
  description?: string
  confirmText: string
  destructive?: boolean
  returnFocusTo?: HTMLElement
}

export type UnpublishRequest = {
  title: string
  /** Absent when the page has no public address to name. */
  body?: string
  warning: boolean
  confirm: string
  cancel: string
  /** Focus goes back here after Cancel or Escape. */
  returnFocusTo?: HTMLElement
}

type ListTranslator = ReturnType<typeof useTranslations<"pages.list">>

/** The one-language question (today's wording, kept as is). */
export function unpublishRequest(
  t: ListTranslator,
  {
    path,
  }: {
    /** This language's address before its language prefix; null when none. */
    path: string | null | undefined
  }
): UnpublishRequest {
  return {
    confirm: t("unpublish.confirm"),
    cancel: t("unpublish.cancel"),
    title: t("unpublish.title"),
    warning: false,
    ...(path == null
      ? {}
      : {
          body: t("unpublish.notFound"),
        }),
  }
}

/**
 * Where focus returns after a cancelled question: the menu button that
 * opened the action (its menu has closed by the time the question opens, so
 * Radix would otherwise drop focus on the page), else the focused control.
 * Read it when the action is chosen, before any await.
 */
function returnFocusTarget(): HTMLElement | undefined {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body)
    return undefined
  const trigger = active.closest('[role="menu"]')?.getAttribute("aria-labelledby")
  const button = trigger ? document.getElementById(trigger) : null
  return button ?? active
}

/**
 * A language as the dialogs name it: `version` fits "the French version" /
 * "la version française" (French takes the feminine adjective), `menu` fits
 * "the French menu" / "du menu français" (the masculine language name).
 */
function languageWords(admin: string, locale: string) {
  const name =
    new Intl.DisplayNames([admin], { type: "language" }).of(locale) ?? locale
  if (admin === "fr")
    return { version: frenchLanguageAdjectives[locale] ?? name, menu: name }
  const capital = name.charAt(0).toUpperCase() + name.slice(1)
  return { version: capital, menu: capital }
}

/**
 * The Trash, Archive and Unpublish questions for one page. The Pages list,
 * the Archive list and the page editor all ask them, so their wording and
 * the reads behind it have this one owner. Each method reads what it needs
 * when the owner presses the action; a failed read rejects.
 */
export function usePageLifecycleDialogs() {
  const convex = useConvex()
  const admin = useLocale()
  const t = useTranslations("pages.list")
  const tMenus = useTranslations("menus.list")

  function pageNames(result: { pages: { title: string }[]; more: number }) {
    return {
      pages: result.pages.map((page) => page.title || t("untitled")).join(", "),
      more: result.more,
    }
  }

  function pagesUnderIt(result: { pages: { title: string }[]; more: number; truncated?: boolean }) {
    const names = pageNames(result)
    return result.truncated
      ? t("pagesUnderItTruncated", { pages: names.pages })
      : t("pagesUnderIt", names)
  }

  /**
   * The page's live menus, named and ordered as the Menus screen shows them
   * (Main, Footer, then any other by slug). The approved copy lists them
   * after a colon with commas, so no "and" list format.
   */
  async function menuNames(pageId: Id<"pages">): Promise<string> {
    const { slugs } = await convex.query(pageLiveMenus, { pageId })
    const known = ["primary", "footer"] as const
    const rank = (slug: string) => {
      const index = known.indexOf(slug as (typeof known)[number])
      return index === -1 ? known.length : index
    }
    return [...slugs]
      .sort((a, b) => rank(a) - rank(b))
      .map((slug) =>
        slug === "primary" || slug === "footer"
          ? tMenus(`defaults.${slug}.name`)
          : slug
      )
      .join(", ")
  }

  return {
    /**
     * Before one language of a page is unpublished. A one-language site keeps
     * today's question without a read; otherwise the title names the
     * language, the body says which versions stay published (or that the
     * page goes offline) and, when the page is in a live menu, that its link
     * leaves this language's menu (menus are shared across languages).
     */
    async unpublish({
      pageId,
      locale,
      path,
      languages,
      locales,
    }: {
      pageId: Id<"pages">
      locale: string
      path: string | null | undefined
      /** The site's languages, in list order. */
      languages: readonly string[]
      locales: readonly { locale: string; state?: string }[]
    }): Promise<UnpublishRequest> {
      const returnFocusTo = returnFocusTarget()
      if (languages.length < 2)
        return { ...unpublishRequest(t, { path }), returnFocusTo }
      const { slugs } = await convex.query(pageLiveMenus, { pageId, locale })
      const others = languages.filter(
        (other) =>
          other !== locale &&
          locales.some(
            (entry) => entry.locale === other && entry.state === "published"
          )
      )
      const body = [
        others.length > 0
          ? t("unpublish.othersPublished", {
              count: others.length,
              languages: new Intl.ListFormat(admin, {
                type: "conjunction",
              }).format(others.map((other) => languageWords(admin, other).version)),
            })
          : t("unpublish.noOtherPublished"),
        slugs.length > 0
          ? t("unpublish.menuHidden", {
              language: languageWords(admin, locale).menu,
            })
          : "",
      ]
      return {
        confirm: t("unpublish.confirm"),
        cancel: t("unpublish.cancel"),
        title: t("unpublish.titleLanguage", {
          language: languageWords(admin, locale).version,
        }),
        warning: false,
        body: body.filter(Boolean).join(" "),
        returnFocusTo,
      }
    },
    /**
     * Archive hides the page in every language; its menu links stay stored
     * and stop showing (Trash, by contrast, removes them). When published
     * pages still use it through a relation or are under it, the question
     * names them and the button reads "Archive anyway": a warning, never a refusal (owner,
     * 2026-11-21; chosen as the only Archive question 2026-12-02).
     */
    async archive(pageId: Id<"pages">, title: string): Promise<LifecycleConfirm> {
      const returnFocusTo = returnFocusTarget()
      const [menus, referrers, descendants] = await Promise.all([
        menuNames(pageId),
        convex.query(pagePublishedReferrers, { pageId, locale: admin }),
        convex.query(pagePublishedDescendants, { pageId, locale: admin }),
      ])
      const usedBy = referrers.pages.length > 0
      const hasDescendants = descendants.pages.length > 0
      return {
        title: t("archiveDialog.title", { title }),
        description: [
          t("archiveDialog.description"),
          menus ? t("archiveDialog.menus", { menus }) : "",
          hasDescendants ? pagesUnderIt(descendants) : "",
          usedBy
            ? t("archiveDialog.usedBy", pageNames(referrers))
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        confirmText: usedBy || hasDescendants
          ? t("archiveDialog.confirmAnyway")
          : t("actions.archive"),
        returnFocusTo,
      }
    },
    /** Trash names live menus and published pages under this page. */
    async trash(pageId: Id<"pages">, title: string): Promise<LifecycleConfirm> {
      const returnFocusTo = returnFocusTarget()
      const [menus, descendants] = await Promise.all([
        menuNames(pageId),
        convex.query(pagePublishedDescendants, { pageId, locale: admin }),
      ])
      const description = [
        menus ? t("trashDialog.menus", { menus }) : "",
        descendants.pages.length ? pagesUnderIt(descendants) : "",
      ].filter(Boolean).join("\n")
      return {
        title: t("trashDialog.title", { title }),
        ...(description ? { description } : {}),
        confirmText: t("trashDialog.confirm"),
        destructive: true,
        returnFocusTo,
      }
    },
  }
}
