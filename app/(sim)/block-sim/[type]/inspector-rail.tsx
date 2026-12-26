"use client"

import { useLocale } from "next-intl"
import { ArrowUpToLine, MousePointer2, Repeat2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { CanvasScale } from "./canvas-scale"
import { BLOCK_HIGHLIGHT_EVENT, type TargetInfo } from "./block-preview"
import { BlockTweakInspector } from "./block-tweak-inspector"
import { ColourPanel } from "./colour-panel"
import type { PreviewAxis } from "./block-tweak-toolbar-types"
import type { TweakScope } from "@/lib/blocks/visual-tweak/class-operations"

export function InspectorRail({
  target,
  onPreview,
  onClose,
  embedded = false,
  showHeader = true,
}: {
  target: TargetInfo | null
  sourceUrl: string | null
  onPreview: (
    axis: PreviewAxis,
    valueRem: number,
    loc: string,
    scope: TweakScope
  ) => void
  onClose: () => void
  canvasScale: CanvasScale
  showSource: boolean
  referenceAvailable?: boolean
  onShowSourceChange: (show: boolean) => void
  embedded?: boolean
  showHeader?: boolean
}) {
  const fr = useLocale() === "fr"
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 bg-background p-3 [@media(max-width:760px)]:px-3 [@media(max-width:760px)]:py-2.5",
        !embedded && "rounded-lg border"
      )}
    >
      {target ? (
        <>
          {showHeader && (
            <header className="flex items-center gap-2 border-b pb-3">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {target.label}
              </span>
              {target.templateWide && (
                <span
                  role="img"
                  aria-label={fr ? "Tous les éléments répétés" : "All repeated instances"}
                  title={fr ? "Tous les éléments répétés" : "All repeated instances"}
                >
                  <Repeat2 className="size-4" />
                </span>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={fr ? "Sélectionner le parent" : "Select parent"}
                title={fr ? "Sélectionner le parent" : "Select parent"}
                disabled={!target.parentLoc}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
                      detail: { path: target.parentLoc, mode: "select" },
                    })
                  )
                }
              >
                <ArrowUpToLine />
              </Button>
            </header>
          )}
          <BlockTweakInspector
            compact
            target={target}
            onPreview={onPreview}
            onClose={onClose}
          />
        </>
      ) : (
        <ColourPanel empty={
          <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <MousePointer2 className="size-5" />
            <span>{fr ? "Aucune sélection" : "Nothing selected"}</span>
          </div>
        } />
      )}
    </div>
  )
}
