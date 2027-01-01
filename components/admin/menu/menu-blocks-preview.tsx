"use client"

import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"

export const MENU_BLOCKS_FRAME = "formulacms-menu-blocks"
export type MenuBlocksFrameInput = { source: typeof MENU_BLOCKS_FRAME; mode: "light" | "dark"; width: number; blocks: StoredBlock[] }

/** Typing sends the blocks when it rests, not at each letter. */
const REST_MS = 300
/** The document is as wide as the window of a visitor, so that a block takes its look for a wide window, as in the open panel. */
const WINDOW_WIDTH = 1280
/** A block that is as high as its window must not grow with the frame for ever. */
const MAX_HEIGHT = 3000

/** The blocks of a panel in the preview of the header: in a document of their own, because the admin has other styles than the site. */
export function MenuBlocksPreview({ blocks, locale, mode, columns }: {
  blocks: StoredBlock[]
  locale: string
  mode: "light" | "dark"
  columns: number
}) {
  const t = useTranslations("menus.editor")
  const frame = useRef<HTMLIFrameElement>(null)
  const box = useRef<HTMLDivElement>(null)
  // The frame loads again for another language: each new document asks for the blocks.
  const [loads, setLoads] = useState(0)
  const [height, setHeight] = useState(0)
  const [room, setRoom] = useState(0)
  // The inside of an open panel on the site: 16rem for each column, less its padding and lines.
  const width = columns * 256 - 34
  const scale = room ? Math.min(1, room / width) : 1
  const sent = JSON.stringify(blocks)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== window.location.origin || event.data?.source !== MENU_BLOCKS_FRAME) return
      if (event.data.ready) setLoads((count) => count + 1)
      if (typeof event.data.height === "number") setHeight(Math.min(event.data.height, MAX_HEIGHT))
    }
    window.addEventListener("message", onMessage)
    const sizes = new ResizeObserver(() => setRoom(box.current?.clientWidth ?? 0))
    if (box.current) sizes.observe(box.current)
    return () => {
      window.removeEventListener("message", onMessage)
      sizes.disconnect()
    }
  }, [])
  useEffect(() => {
    if (!loads) return
    const send = window.setTimeout(() => {
      const input: MenuBlocksFrameInput = { source: MENU_BLOCKS_FRAME, mode, width, blocks: JSON.parse(sent) }
      frame.current?.contentWindow?.postMessage(input, window.location.origin)
    }, REST_MS)
    return () => window.clearTimeout(send)
  }, [loads, mode, width, sent])

  return (
    <div ref={box} className="relative mt-2 w-full overflow-hidden" style={{ height: height * scale }}>
      <iframe
        ref={frame}
        title={t("preview")}
        src={`/admin/menus/live-frame/${encodeURIComponent(locale)}`}
        tabIndex={-1}
        // Out of the flow: its real width must not widen the header around it.
        className="absolute top-0 left-0 border-0"
        style={{ width: WINDOW_WIDTH, height, transform: `scale(${scale})`, transformOrigin: "top left" }}
      />
    </div>
  )
}
