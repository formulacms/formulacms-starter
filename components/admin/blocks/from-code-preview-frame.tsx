"use client"

import { useEffect, useRef, useState } from "react"
import { Monitor, Smartphone } from "lucide-react"
import { useTranslations } from "next-intl"
import {
  BLOCK_PREVIEW_WIDTHS,
  INITIAL_BLOCK_PREVIEW_HEIGHT,
} from "@/app/(sim)/block-sim/[type]/block-preview-frame"
import { Button } from "@/components/ui/button"

// Owner decision 2026-12-16. The workbench has its own mobile width.
const PHONE_WIDTH = 375
const views = {
  desktop: { width: BLOCK_PREVIEW_WIDTHS.desktop, Icon: Monitor },
  mobile: { width: PHONE_WIDTH, Icon: Smartphone },
} as const

export function FromCodePreviewFrame({ nonce, theme, onLoad }: {
  nonce: string
  theme: "light" | "dark"
  onLoad?: () => void
}) {
  const t = useTranslations("blocks.create.codePreview")
  const [view, setView] = useState<keyof typeof views>("desktop")
  const column = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  const { width } = views[view]
  const scale = available > 0 ? Math.min(1, available / width) : 1

  useEffect(() => {
    const element = column.current
    if (!element) return
    const measure = () => setAvailable(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="space-y-3">
      <div className="flex justify-center gap-1">
        {(["desktop", "mobile"] as const).map((name) => {
          const { Icon, width } = views[name]
          const label = t("viewLabel", { view: t(name), width })
          return (
            <Button
              key={name}
              type="button"
              size="icon-sm"
              variant={view === name ? "secondary" : "ghost"}
              aria-pressed={view === name}
              aria-label={label}
              title={label}
              onClick={() => setView(name)}
            >
              <Icon aria-hidden />
            </Button>
          )
        })}
      </div>
      <div ref={column} className="overflow-hidden">
        {/* Reserve only the painted area. Tall content scrolls in the iframe. */}
        <div
          className="mx-auto overflow-hidden"
          style={{ width: width * scale, height: INITIAL_BLOCK_PREVIEW_HEIGHT * scale }}
        >
          <iframe
            // A new block gets a new iframe: a late load of the one before never counts for it.
            key={nonce}
            onLoad={onLoad}
            title={t("preview")}
            src={`/block-sim/from-code/${encodeURIComponent(nonce)}?bare=1&theme=${theme}`}
            width={width}
            height={INITIAL_BLOCK_PREVIEW_HEIGHT}
            className="block origin-top-left border-0"
            style={{ transform: `scale(${scale})` }}
          />
        </div>
      </div>
    </div>
  )
}
