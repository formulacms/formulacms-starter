"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { ThemeProvider } from "@/components/theme-provider"
import { fixedSiteMode } from "@/lib/site-mode"
import { currentSimBridge, simMessageMatches } from "./block-sim/[type]/sim-frame-bridge"
import { NextIntlClientProvider } from "next-intl"
import type englishMessages from "@/messages/admin/en.json"

// Layouts do not receive query parameters. Read them at the client boundary
// so next-themes can also emit the forced theme in the initial document.
export function SimThemeProvider({ children }: { children: ReactNode }) {
  const params = useSearchParams()
  const bare = params.get("bare")
  // A preview never shows a mode that the site does not have. Without `bare`
  // this is the editor around the frame, which keeps the admin's mode.
  const initial =
    (bare && fixedSiteMode()) || (bare === "1" ? params.get("theme") : null)
  if (initial !== "light" && initial !== "dark")
    return <ThemeProvider>{children}</ThemeProvider>

  return (
    <PreviewTheme key={initial} initial={initial}>
      {children}
    </PreviewTheme>
  )
}

function PreviewTheme({
  initial,
  children,
}: {
  initial: "light" | "dark"
  children: ReactNode
}) {
  const [theme, setTheme] = useState(initial)
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (!simMessageMatches(event, window.location.origin, window.parent, currentSimBridge(window)))
        return
      const { type, theme } = event.data
      if (type === "preview-theme" && (theme === "light" || theme === "dark"))
        setTheme(theme)
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [])

  // next-themes initializes its stored preference even with forcedTheme.
  return (
    <ThemeProvider
      forcedTheme={fixedSiteMode() ?? theme}
      storageKey="block-preview-theme"
      disableHotkey
    >
      {children}
    </ThemeProvider>
  )
}

export type SimMessages = Pick<
  typeof englishMessages,
  "accessibility" | "caughtErrors"
> & {
  blocks: Pick<(typeof englishMessages)["blocks"], "design" | "corners" | "colours" | "typography" | "parts">
}

export function SimIntlProvider({
  children,
  messages,
  locale = "en",
}: {
  children: ReactNode
  locale?: string
  messages: SimMessages
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {children}
    </NextIntlClientProvider>
  )
}
