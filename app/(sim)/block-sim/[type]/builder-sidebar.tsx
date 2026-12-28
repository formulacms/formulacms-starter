"use client"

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
import { partName, type SimPart } from "./part-name"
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
  parts = [],
  onSelectPath,
  ...properties
}: ComponentProps<typeof InspectorRail> & {
  type: string
  outline: TargetEntry[]
  parts?: SimPart[]
  onSelectPath?: (path: string) => void
}) {
  const store = useVisualTweak()
  const locale = useLocale()
  const fr = locale === "fr"
  const { target } = properties
  const generic = (path: string) => path.replace(/\[\d+\]|\.\d+(?=\.|$)/g, "[]")
  const rows: (Omit<SimPart, "listed"> & { absent?: true })[] = parts.filter(({ listed, key }) => listed || key === target?.key)
  // A field that this example does not show stands after the field before it.
  let after = 0
  const fields = outline.map(({ path }) => generic(path)).filter((path) => !/(?:^|\.)id$/.test(path))
  if (isButtonList(readBlockDefinition(type)?.items)) fields.push("items")
  for (const field of parts.length ? new Set(fields) : []) {
    const shown = (part: { content?: string }) => !!part.content && generic(part.content) === field
    const at = rows.findIndex(shown)
    if (at >= 0) after = at
    else if (!parts.some(shown))
      rows.splice(++after, 0, {
        key: field, path: field, ...partName({ label: "Buttons", field: field === "items" ? undefined : field }, type, locale),
        depth: rows[after - 1]?.depth || 1, repeated: field.includes("[]"), content: field, absent: true,
      })
  }
  const headingLevel = target?.headingLevel
    ? `H${target.headingLevel}`
    : null
  const repeated = (
    <span
      role="img"
      className="shrink-0"
      aria-label={fr ? "Tous les éléments répétés" : "All repeated instances"}
      title={fr ? "Tous les éléments répétés" : "All repeated instances"}
    >
      <Repeat2 className="size-3.5" />
    </span>
  )
  const name = ({ label, words }: { label: string; words?: string }) => (
    <span className="min-w-0 truncate">{label}{words && <> <span className="text-muted-foreground">{words}</span></>}</span>
  )
  if (store.mode === "preview") return null
  return (
    <aside
      aria-label={fr ? "Panneau de l’éditeur de blocs" : "Block builder sidebar"}
      className="h-full min-w-0 overflow-y-auto border-l bg-background [@media(max-width:760px)]:border-t [@media(max-width:760px)]:border-l-0"
    >
      <div className="flex flex-col gap-2 border-b p-3">
        <SavedAppearanceUndo />
        <div className="flex items-center gap-2">
        <Select
          value={target ? target.key ?? target.path : ""}
          onValueChange={(key) => onSelectPath?.(rows.find((row) => row.key === key)!.path)}
        >
          <SelectTrigger
            id="sim-part"
            className="w-0 min-w-0 flex-1"
            aria-label={fr ? "Champ du bloc" : "Block field"}
          >
            <SelectValue>{target && name(target)}</SelectValue>
          </SelectTrigger>
          <SelectContent className="w-64">
            <SelectGroup>
              {rows.map((row) => (
                <SelectItem
                  key={row.key}
                  value={row.key}
                  disabled={row.absent}
                  textValue={row.label}
                  className="[&>span:last-child]:min-w-0"
                  style={{ paddingLeft: 8 + row.depth * 14 }}
                >
                  {row.absent
                    ? <span>{row.label}<span className="block text-xs">{fr ? "Absent de cet exemple" : "Not shown in this sample"}</span></span>
                    : name(row)}
                  {row.repeated && !row.absent && <> {repeated}</>}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {headingLevel && (
          <Badge
            variant="secondary"
            aria-label={fr ? `Niveau de titre ${headingLevel}` : `Heading level ${headingLevel}`}
            className="rounded px-1 text-[10px]"
          >
            {headingLevel}
          </Badge>
        )}
        {(rows.find(({ key }) => key === target?.key)?.repeated ?? target?.templateWide) && repeated}
        <Button
          variant="ghost"
          size="icon-sm"
          className="border-0 shadow-none"
          aria-label={fr ? "Sélectionner le parent" : "Select parent"}
          title={fr ? "Sélectionner le parent" : "Select parent"}
          disabled={!target?.parentLoc}
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
                detail: { path: target?.parentLoc, mode: "select" },
              })
            )
          }
        >
          <ArrowUpToLine />
        </Button>
        </div>
      </div>
      <div>
        <InspectorRail {...properties} showHeader={false} embedded />
      </div>
    </aside>
  )
}
