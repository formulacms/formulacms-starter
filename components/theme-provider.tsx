"use client"

import * as React from "react"
import { useServerInsertedHTML } from "next/navigation"
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes"

function ThemeProvider({
  children,
  disableHotkey = false,
  ...props
}: React.ComponentProps<typeof NextThemesProvider> & { disableHotkey?: boolean }) {
  const options = {
    attribute: "class",
    defaultTheme: "system",
    enableSystem: true,
    disableTransitionOnChange: true,
    ...props,
  } as const
  // next-themes prints its script where the provider stands, in <body>. Once
  // <body> exists the browser may paint while it waits for that script: one
  // white frame. The same script in <head> runs before anything can be painted.
  const inHead = React.useRef(false)
  useServerInsertedHTML(() => {
    if (inHead.current) return null
    inHead.current = true
    return <NextThemesProvider {...options} />
  })

  return (
    <NextThemesProvider {...options}>
      {!disableHotkey && <ThemeHotkey />}
      {children}
    </NextThemesProvider>
  )
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
}

function ThemeHotkey() {
  const { resolvedTheme, setTheme } = useTheme()

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      if (!event.key || event.key.toLowerCase() !== "d") {
        return
      }

      if (isTypingTarget(event.target)) {
        return
      }

      setTheme(resolvedTheme === "dark" ? "light" : "dark")
    }

    window.addEventListener("keydown", onKeyDown)

    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [resolvedTheme, setTheme])

  return null
}

export { ThemeProvider }
