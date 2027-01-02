"use client"

/**
 * The two small consumers of the editor-scoped tweak store (ADR-0030 +
 * 2026-07-06 perf addendum) — the only components that re-render on a nudge:
 *
 * - `BlockTweakInspector` binds the selected target to the store via
 *   `useBlockTweak` and renders the presentational box-model toolbar. A stepper
 *   fires an instant inline preview + records the edit in the batch; it never
 *   writes source.
 * - `VisualTweakSaveBar` shows Save / Discard. Save flushes
 *   the whole batch in one server write (one recompile); Discard reloads the
 *   preview to wipe the dev-only inline styles.
 *
 * Both read the store through context, so the workbench, source panes and AI
 * form (stable children of the provider) never re-render while you nudge.
 */

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { BlockTweakToolbar, BorderToolbar, CornerToolbar, TextToolbar } from "./block-tweak-toolbar"
import { ColourPanel } from "./colour-panel"
import { useBlockTweak } from "./use-block-tweak"
import { useVisualTweak } from "./visual-tweak-store"
import {
  UNLINKED,
  type LinkedTones,
  type PreviewAxis,
} from "./block-tweak-toolbar-types"
import type { TargetInfo } from "./block-preview"
import type { TweakScope } from "@/lib/blocks/visual-tweak/class-operations"
import { SimInspectorSection } from "./sim-inspector-section"
import { SimTextFormatting } from "./sim-text-formatting"
import { SimTypographyControls } from "./sim-typography-controls"

export const TYPOGRAPHY_CONTROLS_ENABLED = false

export function BlockTweakInspector({
  target,
  onPreview,
  onClose,
  compact = false,
}: {
  target: TargetInfo
  onPreview: (
    axis: PreviewAxis,
    valueRem: number,
    loc: string,
    scope: TweakScope
  ) => void
  onClose: () => void
  compact?: boolean
}) {
  // Per-tone link toggles: padding link (four padding sides move together) and
  // margin link (same for margin) are independent — the previous "one link
  // ties all 8" behaviour was rejected as absurd since padding and margin are
  // separate design decisions. Local state so switching elements doesn't lock
  // the mode across the session.
  const [linked, setLinked] = useState<LinkedTones>(UNLINKED)
  const [cornersLinked, setCornersLinked] = useState(false)
  const [bordersLinked, setBordersLinked] = useState(false)
  const corners = useTranslations("blocks.corners")
  const parts = useTranslations("blocks.parts")
  const fr = useLocale() === "fr"
  const store = useVisualTweak()
  const tweak = useBlockTweak({ target, onPreview, linked, cornersLinked, bordersLinked })
  // A link or a button keeps the size of its words on the tag of the words.
  const words = useBlockTweak({ target: { ...target, ...(target.textPart?.loc ? { component: undefined } : {}), ...target.textPart }, onPreview })
  if (!target.metrics) return null
  if (target.component === "part" && !target.editable)
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {fr ? "Cet élément utilise les styles de votre site." : "This part uses your site's styles."}
          {target.inside && (fr ? " Sélectionnez un élément à l’intérieur pour le modifier." : " Select a part inside it to edit.")}
        </p>
        {target.section && <ColourPanel />}
      </div>
    )
  return (
    <div className="flex flex-col gap-3 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
      {target.component === "part" && target.templateWide && <p className="text-xs text-muted-foreground">{parts("list", { name: fr ? target.label : target.label.toLowerCase() })}</p>}
      {!target.native && <ColourPanel target={target} width={tweak.border.shown && (
        <BorderToolbar
          key={`${target.loc}|${store.scope}`}
          values={tweak.values}
          busy={tweak.busy || !tweak.capabilities.spacing || tweak.border.locked}
          linked={bordersLinked}
          onLinkedChange={setBordersLinked}
          onSpacingStep={tweak.onSpacingStep}
          onSpacingSet={tweak.onSpacingSet}
          onTypedPending={tweak.onTypedPending}
        />
      )} />}
      {target.section && <ColourPanel />}
      {(target.ownText || store.activeText || (TYPOGRAPHY_CONTROLS_ENABLED && target.role)) && (
        <SimInspectorSection
          name="typography"
          label={fr ? "Texte" : "Text"}
          className="border-t pt-2"
        >
          <div className="flex flex-col gap-3">
            {target.ownText && words.text && (
              <TextToolbar
                key={`${target.loc}|${store.scope}`}
                text={words.text}
                busy={words.busy || !words.capabilities.spacing}
                onSpacingStep={words.onSpacingStep}
                onSpacingSet={words.onSpacingSet}
                onTypedPending={words.onTypedPending}
              />
            )}
            {TYPOGRAPHY_CONTROLS_ENABLED && (
              <SimTypographyControls
                target={target}
                busy={tweak.busy}
                onStep={tweak.onTypographyStep}
              />
            )}
            <SimTextFormatting />
          </div>
        </SimInspectorSection>
      )}
      <SimInspectorSection
        name="spacing"
        label={fr ? "Marges intérieures et extérieures" : "Padding and margin"}
        className="border-t pt-2"
      >
        <BlockTweakToolbar
          // A new element or screen size starts fresh fields, so a typed value
          // left in one cannot keep Save enabled for another target.
          key={`${target.loc}|${store.scope}`}
          label={target.label}
          metrics={target.metrics}
          capabilities={tweak.capabilities}
          busy={tweak.busy}
          values={tweak.values}
          compact={compact}
          native={target.native}
          linked={linked}
          onLinkedChange={setLinked}
          onSpacingStep={tweak.onSpacingStep}
          onSpacingSet={tweak.onSpacingSet}
          onTypedPending={tweak.onTypedPending}
          onTypographyStep={tweak.onTypographyStep}
          onClose={onClose}
        />
      </SimInspectorSection>
      {!target.native && <SimInspectorSection name="corners" label={corners("title")} className="border-t pt-2">
        <CornerToolbar
          key={`${target.loc}|${store.scope}`}
          values={tweak.values}
          busy={tweak.busy || !tweak.capabilities.spacing}
          siteCorner={tweak.siteCorner}
          onSiteCorner={tweak.onSiteCorner}
          linked={cornersLinked}
          onLinkedChange={setCornersLinked}
          onSpacingStep={tweak.onSpacingStep}
          onSpacingSet={tweak.onSpacingSet}
          onTypedPending={tweak.onTypedPending}
        />
      </SimInspectorSection>}
    </div>
  )
}

export { VisualTweakSaveBar, VisualTweakStatus } from "./visual-tweak-save-bar"
