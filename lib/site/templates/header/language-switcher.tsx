"use client"

import Link from "next/link"
import { Suspense } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/lib/site/parts.generated"
import { Globe, Check } from "lucide-react"
import { useLanguages } from "@/components/public/behaviour/use-languages"
import { PlainLanguageLinks } from "@/components/public/behaviour/without-javascript"
import type { PublicMenuLanguage } from "@/lib/menu/public-contract"
import { getPublicMessages } from "@/lib/i18n/public-messages"

interface LocaleSwitcherProps {
  currentLocale: string
  enabledLocales: string[]
  defaultLocale: string
  languageVersion: number
  /** The published Home of each language, for visitors without JavaScript. */
  homeLinks: PublicMenuLanguage["homeLinks"]
}

function LocaleSwitcherButtonContent({ locale }: { locale: string }) {
  return (
    <>
      <Globe className="size-4" aria-hidden="true" />
      <span>{locale.toUpperCase()}</span>
    </>
  )
}

function LocaleSwitcherFallback({
  currentLocale,
  enabledLocales,
}: Pick<LocaleSwitcherProps, "currentLocale" | "enabledLocales">) {
  if (enabledLocales.length < 2) return null

  return (
    <span
      aria-hidden="true"
      className="inline-flex h-9 min-w-16 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium noscript:hidden"
    >
      <LocaleSwitcherButtonContent locale={currentLocale} />
    </span>
  )
}

/**
 * Inner component that calls useSearchParams(). Must be wrapped in <Suspense>
 * to avoid deopt-to-client-rendering for the entire page above it.
 */
function LocaleSwitcherInner({
  currentLocale,
  enabledLocales,
  defaultLocale,
  languageVersion,
}: Omit<LocaleSwitcherProps, "homeLinks">) {
  const messages = getPublicMessages(currentLocale).languageSwitcher
  const { choices, checking, onOpenChange } = useLanguages({
    locale: currentLocale,
    enabledLocales,
    defaultLocale,
    languageVersion,
  })

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-9 min-w-16 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium noscript:hidden hover:bg-accent hover:text-accent-foreground"
          aria-label={`${messages.label}, ${currentLocale.toUpperCase()}`}
        >
          <LocaleSwitcherButtonContent locale={currentLocale} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-busy={checking}>
        {checking && (
          <p
            role="status"
            className="px-2 py-1.5 text-xs text-on-surface-muted"
          >
            {messages.checking}
          </p>
        )}
        {choices.map(({ locale, current, href }) => {
          const option = (
            <>
              <Check
                className={
                  current ? "size-4 opacity-100" : "size-4 opacity-0"
                }
              />
              {locale.toUpperCase()}
            </>
          )
          return href ? (
            <DropdownMenuItem key={locale} asChild>
              <Link
                href={href}
                prefetch={false}
                hrefLang={locale}
              >
                {option}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={locale} disabled asChild>
              <span>
                {option}
                {!checking && (
                  <span className="sr-only">, {messages.unavailable}</span>
                )}
              </span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Exported wrapper — provides the required Suspense boundary so that
 * useSearchParams() inside LocaleSwitcherInner does not deopt the page above.
 */
export function LocaleSwitcher({ homeLinks, ...props }: LocaleSwitcherProps) {
  // Single-locale sites render nothing — and, importantly, never mount
  // LocaleSwitcherInner, so they never open its Convex subscriptions.
  //
  // This check MUST live here rather than inside Inner. React forbids
  // conditional hooks, so when it sat inside Inner it necessarily ran AFTER
  // the Convex query calls: a single-locale install paid for both queries on
  // every public page view and then returned null.
  if (props.enabledLocales.length < 2) return null

  return (
    <>
      <Suspense fallback={<LocaleSwitcherFallback {...props} />}>
        <LocaleSwitcherInner {...props} />
      </Suspense>
      {/* B223: useSearchParams() leaves only the fallback label in the server
          HTML, so without JavaScript these plain links switch the language. */}
      <PlainLanguageLinks
        locale={props.currentLocale}
        enabledLocales={props.enabledLocales}
        homeLinks={homeLinks}
        className="flex flex-wrap justify-end"
        linkProps={{ className: "px-2.5 py-1.5 text-sm font-medium hover:underline" }}
      />
    </>
  )
}
