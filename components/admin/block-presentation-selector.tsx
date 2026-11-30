"use client"

import { readBlock } from "@/convex/lib/blocks/identity"
import { useId } from "react"
import { useTranslations } from "next-intl"
import type { Block } from "@/convex/lib/blocks"
import {
  resolveBlockPresentation,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentationResolution"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export type BlockPresentationContext = {
  pageId?: string
  contentEpoch?: number
  pageTitle?: string
  occurrenceLabel?: string
  locale: string
  otherLocales?: readonly string[]
}

type Props = {
  block: Block
  catalog?: BlockPresentationCatalog
  context?: BlockPresentationContext
  onChange(block: Block): void
}

/** Choices are useful only when this Type offers more than Default. */
export function BlockPresentationSelector({ block, catalog, onChange }: Props) {
  const t = useTranslations("editor.blockEditor.presentation")
  const id = useId()
  const requested = readBlock(block).presentationIdV1 ?? "default"
  const entries =
    catalog?.entries.filter((entry) => entry.type === readBlock(block).type) ??
    []
  if (entries.length <= 1) return null
  const existing = catalog
    ? resolveBlockPresentation(catalog, {
        type: readBlock(block).type,
        presentationId: readBlock(block).presentationIdV1,
        intent: "existing",
      })
    : null
  const current = entries.find((entry) => entry.id === requested)
  const warning = !catalog
    ? "unavailable"
    : existing?.status === "fallback"
      ? "fallback"
      : existing?.status === "refused"
        ? "unavailable"
        : current?.state === "archived"
          ? "archived"
          : null
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        {t("label")}
      </label>
      <Select
        value={requested}
        disabled={!catalog}
        onValueChange={(presentationIdV1) => {
          if (!catalog || presentationIdV1 === requested) return
          const decision = resolveBlockPresentation(catalog, {
            type: readBlock(block).type,
            presentationId: presentationIdV1,
            intent: "new-assignment",
            expectedCatalogRevision: catalog.revision,
          })
          if (decision.status !== "resolved" || !decision.newAssignable) return
          onChange(Object.assign({}, block, { presentationIdV1 }))
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {!current && (
            <SelectItem value={requested} disabled>
              {t("retained", { id: requested })}
            </SelectItem>
          )}
          {entries.map((entry) => {
            const { label } = entry
            const decision = resolveBlockPresentation(catalog!, {
              type: readBlock(block).type,
              presentationId: entry.id,
              intent: "new-assignment",
              expectedCatalogRevision: catalog!.revision,
            })
            return (
              <SelectItem
                key={entry.id}
                value={entry.id}
                disabled={
                  decision.status !== "resolved" || !decision.newAssignable
                }
              >
                {entry.id === "default" ? t(entry.id) : label}
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{t("scope")}</p>
      {warning && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(warning)}
        </p>
      )}
    </div>
  )
}
