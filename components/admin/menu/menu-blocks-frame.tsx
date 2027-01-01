"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"
import { ThemeProvider } from "@/components/theme-provider"
import { MENU_BLOCKS_FRAME, type MenuBlocksFrameInput } from "./menu-blocks-preview"

/** The document inside the menu preview: it draws the blocks that the editor sends and tells it their height. */
export function MenuBlocksFrame({ locale, defaultLocale, draw }: {
  locale: string
  defaultLocale: string
  draw: (locale: string, blocks: StoredBlock[]) => Promise<ReactNode>
}) {
  const [mode, setMode] = useState<"light" | "dark">()
  const [width, setWidth] = useState<number>()
  const [drawn, setDrawn] = useState<ReactNode>(null)
  const place = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let last = 0
    const tell = (data: object) => window.parent.postMessage({ source: MENU_BLOCKS_FRAME, ...data }, window.location.origin)
    const onMessage = (event: MessageEvent<MenuBlocksFrameInput>) => {
      if (event.source !== window.parent || event.origin !== window.location.origin || event.data?.source !== MENU_BLOCKS_FRAME) return
      const turn = ++last
      setMode(event.data.mode)
      setWidth(event.data.width)
      // An older answer never replaces a newer one. A failed one keeps what stands there.
      draw(locale, event.data.blocks).then((node) => { if (turn === last) setDrawn(node) }, (error: unknown) => console.error(error))
    }
    window.addEventListener("message", onMessage)
    const sizes = new ResizeObserver(() => tell({ height: place.current?.offsetHeight ?? 0 }))
    if (place.current) sizes.observe(place.current)
    tell({ ready: true })
    return () => {
      last = -1
      window.removeEventListener("message", onMessage)
      sizes.disconnect()
    }
  }, [draw, locale])

  return (
    <PresentationLocaleProvider value={{ locale, defaultLocale, publicPath: null }}>
      {/* A preview is only for looking: `inert` takes its links and buttons away from mouse and keyboard. */}
      <div ref={place} inert className="flow-root" style={{ width }}>
        {/* Only the browser knows the colours that the editor asks for, so nothing of them comes from the server. */}
        {mode && <ThemeProvider forcedTheme={mode} storageKey="page-preview-theme" disableHotkey>{drawn}</ThemeProvider>}
      </div>
    </PresentationLocaleProvider>
  )
}
