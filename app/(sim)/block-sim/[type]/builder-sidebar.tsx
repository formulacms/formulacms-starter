"use client"

import { adminBlockFieldLabel } from "@/lib/i18n/admin-metadata"
import { humanize } from "@/lib/humanize"
import { useLocale } from "next-intl"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ComponentProps } from "react"
import type { TargetEntry } from "@/lib/blocks/flatten-content"
import { ArrowUpToLine, Repeat2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { BLOCK_HIGHLIGHT_EVENT } from "./block-preview"
import { useVisualTweak } from "./visual-tweak-store"
import { InspectorRail } from "./inspector-rail"
import { SavedAppearanceUndo } from "./visual-tweak-save-bar"
import { button, readBlockDefinition, type Primitive } from "@/convex/lib/blocks"

function isButtonList(items: Primitive | undefined) {
  if (items?.kind !== "list") return false
  const item = items.config.item as Primitive | undefined
  if (!item || item.kind !== "group") return false
  const json = (primitive: Primitive) =>
    JSON.stringify((primitive.validator as unknown as { json: unknown }).json)
  return json(item) === json(button) || json(item) === json(button.optional())
}

/** One C sidebar; section changes never remount the shared pending provider. */
export function BuilderSidebar({
  type,
  outline,
  availablePaths,
  onSelectPath,
  ...properties
}: ComponentProps<typeof InspectorRail> & {
  type: string
  outline: TargetEntry[]
  availablePaths?: string[]
  onSelectPath?: (path: string) => void
}) {
  const store = useVisualTweak()
  const locale = useLocale()
  const fr = locale === "fr"
  function partName(path: string) {
    if (path === "page.heading") return fr ? "Titre de la page" : "Page heading"
    if (path === "items") return fr ? "Boutons" : "Buttons"
    const declared = adminBlockFieldLabel({ blockType: type, path }, locale)
    const repeat = path.match(/(?:\[(\d+)\]|\.(\d+)(?=\.|$))/)
    const label = declared ?? humanize(path.split(".").at(-1) ?? path)
    return repeat ? `${label} ${Number(repeat[1] ?? repeat[2]) + 1}` : label
  }
  const listed = [...outline]
  const definition = readBlockDefinition(type)
  if (definition?.opensPage)
    listed.unshift({
      path: "page.heading",
      fieldLabel: "Page heading",
      text: "",
      kind: "richText",
    })
  if (isButtonList(definition?.items))
    listed.push({
      path: "items",
      fieldLabel: "Buttons",
      text: "",
      kind: "text",
    })
  const parts = listed
    .filter((entry) => !/(?:^|\.)id$/.test(entry.path))
    .map((entry) => ({ ...entry, fieldLabel: partName(entry.path) }))
  const targetLabel = properties.target
    ? (parts.find((entry) => entry.path === properties.target?.path)
        ?.fieldLabel ?? properties.target.label)
    : undefined
  const canonical = (path: string) => path.replace(/\[(\d+)\]/g, ".$1")
  const headingLevel = properties.target?.headingLevel
    ? `H${properties.target.headingLevel}`
    : null
  if (store.mode === "preview") return null
  return (
    <aside
      aria-label={fr ? "Panneau de l’éditeur de blocs" : "Block builder sidebar"}
      className="h-full min-w-0 overflow-y-auto border-l bg-background [@media(max-width:760px)]:border-t [@media(max-width:760px)]:border-l-0"
    >
      <div className="flex flex-col gap-2 border-b p-3">
        <SavedAppearanceUndo />
        <Select
          value={properties.target ? properties.target.path || properties.target.loc : ""}
          onValueChange={onSelectPath}
        >
          <SelectTrigger
            id="sim-part"
            className="w-full"
            aria-label={fr ? "Champ du bloc" : "Block field"}
          >
            <SelectValue
              placeholder={fr ? "Choisir un champ" : "Choose a field"}
            >
              {targetLabel}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {parts.map((entry) => {
                const shown =
                  availablePaths?.some(
                    (path) => canonical(path) === canonical(entry.path)
                  ) ?? true
                const reason = fr
                  ? "Absent de cet exemple"
                  : "Not shown in this sample"
                return (
                  <SelectItem
                    key={entry.path}
                    value={entry.path}
                    disabled={!shown}
                    textValue={entry.fieldLabel}
                  >
                    <span>
                      {entry.fieldLabel}
                      {!shown && (
                        <span className="block text-xs">{reason}</span>
                      )}
                    </span>
                  </SelectItem>
                )
              })}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-xs font-medium">
          {targetLabel ?? (fr ? "Inspecteur" : "Inspector")}
        </span>
        {headingLevel && (
          <Badge
            variant="secondary"
            aria-label={fr ? `Niveau de titre ${headingLevel}` : `Heading level ${headingLevel}`}
            className="rounded px-1 text-[10px]"
          >
            {headingLevel}
          </Badge>
        )}
        {properties.target?.templateWide && (
          <span
            role="img"
            aria-label={fr ? "Tous les éléments répétés" : "All repeated instances"}
            title={fr ? "Tous les éléments répétés" : "All repeated instances"}
          >
            <Repeat2 className="size-3.5" />
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="border-0 shadow-none"
          aria-label={fr ? "Sélectionner le parent" : "Select parent"}
          title={fr ? "Sélectionner le parent" : "Select parent"}
          disabled={!properties.target?.parentLoc}
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
                detail: { path: properties.target?.parentLoc, mode: "select" },
              })
            )
          }
        >
          <ArrowUpToLine />
        </Button>
      </div>
      <div>
        <InspectorRail
          {...properties}
          target={
            properties.target
              ? {
                  ...properties.target,
                  label: targetLabel ?? properties.target.label,
                }
              : null
          }
          showHeader={false}
          embedded
        />
      </div>
    </aside>
  )
}
