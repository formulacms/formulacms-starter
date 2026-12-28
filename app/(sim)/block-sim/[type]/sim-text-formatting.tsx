"use client"
import { useLocale, useTranslations } from "next-intl"
import {
  Bold,
  Strikethrough,
  Underline,
  Highlighter,
  Subscript,
  Superscript,
  Ellipsis,
  CornerDownLeft,
  Link,
  List,
  ListOrdered,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { contractSpec } from "@/convex/lib/richtext/contracts"
import type { PreviewInlineFormat } from "@/components/admin/preview-inline-editor"
import { useVisualTweak } from "./visual-tweak-store"
import { SIM_ACCENT } from "./sim-accent"
import { SimInspectorSection } from "./sim-inspector-section"

const primary = [
  { command: "italic", label: "Emphasis", icon: null },
  { command: "bold", label: "Strong", icon: Bold },
  { command: "link", label: "Link", icon: Link },
] as const
const more = [
  { command: "strike", label: "Strikethrough", icon: Strikethrough },
  { command: "underline", label: "Underline", icon: Underline },
  { command: "highlight", label: "Highlight", icon: Highlighter },
  { command: "subscript", label: "Subscript", icon: Subscript },
  { command: "superscript", label: "Superscript", icon: Superscript },
] as const
export function SimTextFormatting() {
  const fr = useLocale() === "fr"
  const t = useTranslations("accessibility")
  const { activeText, mode, formatSample } = useVisualTweak()
  if (!activeText || activeText.field.contract === "plain" || mode !== "edit")
    return null
  const { contract } = activeText.field
  const block = contract === "basic" || contract === "full" ? contract : null
  function marks(
    next: string[],
    commands: readonly { command: PreviewInlineFormat }[]
  ) {
    const changed = commands.find(
      (item) =>
        next.includes(item.command) !== activeText!.marks.includes(item.command)
    )
    if (changed) formatSample(changed.command)
  }
  const markLabels: Record<string, string> = { Emphasis: "Emphase", Strong: "Gras", Link: "Lien", Strikethrough: "Barré", Underline: "Souligné", Highlight: "Surligné", Subscript: "Indice", Superscript: "Exposant" }
  const preventFocus = (event: React.MouseEvent) => event.preventDefault()
  return (
    <div data-preview-inline-toolbar="" className="flex flex-col gap-2" onMouseDownCapture={preventFocus}>
      <SimInspectorSection name="character-style" label={fr ? "Style de caractères" : "Character style"}>
        <div className="flex flex-wrap items-center gap-1">
          <ToggleGroup
            type="multiple"
            size="sm"
            aria-label={fr ? "Style de caractères" : "Character style"}
            value={activeText.marks}
            onValueChange={(value) => marks(value, primary)}
          >
            {primary.filter(({ command }) => command !== "link" || contractSpec(contract).marks.has(command)).map(({ command, label, icon: Icon }) => (
              <ToggleGroupItem
                key={command}
                value={command}
                disabled={command === "link" && activeText.empty && !activeText.marks.includes(command)}
                aria-label={fr ? markLabels[label] : label}
                title={fr ? markLabels[label] : label}
                className={SIM_ACCENT.pressedTool}
              >
                {Icon ? <Icon /> : <em>em</em>}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={fr ? "Autres mises en forme" : "More text formatting"}
                title={fr ? "Plus" : "More"}
              >
                <Ellipsis />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              data-preview-inline-toolbar=""
              aria-label={t("textFormatting")}
              align="start"
              className="w-auto max-w-[calc(100vw-2rem)] p-2"
              onMouseDownCapture={preventFocus}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <ToggleGroup
                type="multiple"
                size="sm"
                aria-label={fr ? "Autres styles de caractères" : "More character styles"}
                value={activeText.marks}
                onValueChange={(value) => marks(value, more)}
              >
                {more.map(({ command, label, icon: Icon }) => (
                  <ToggleGroupItem
                    key={command}
                    value={command}
                    aria-label={fr ? markLabels[label] : label}
                    title={fr ? markLabels[label] : label}
                    className={SIM_ACCENT.pressedTool}
                  >
                    <Icon />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={fr ? "Saut de ligne" : "Line break"}
            title={fr ? "Saut de ligne" : "Line break"}
            onClick={() => formatSample("lineBreak")}
          >
            <CornerDownLeft />
          </Button>
        </div>
      </SimInspectorSection>
      {block && (
        <SimInspectorSection
          name="paragraph-style"
          label={fr ? "Style de paragraphe" : "Paragraph style"}
        >
          <Select
            value={
              activeText.headingLevel ? `H${activeText.headingLevel}` : "P"
            }
            onValueChange={(value) => {
              if (value === "P") formatSample("paragraph")
              else formatSample(value as PreviewInlineFormat)
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={fr ? "Style de paragraphe" : "Paragraph style"}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent data-preview-inline-toolbar="">
              <SelectGroup>
                <SelectItem value="P">
                  {fr ? "Paragraphe" : "Paragraph"}
                </SelectItem>
                {[...contractSpec(block).headingLevels].map((level) => (
                  <SelectItem key={level} value={`H${level}`}>
                    {`H${level}`}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <ToggleGroup
            type="single"
            size="sm"
            value={activeText.block}
            onValueChange={(value) => {
              if (value) formatSample(value as PreviewInlineFormat)
            }}
          >
            <ToggleGroupItem
              value="bulletList"
              aria-label={fr ? "Puces" : "Bullets"}
            >
              <List />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="orderedList"
              aria-label={fr ? "Numérotation" : "Numbering"}
            >
              <ListOrdered />
            </ToggleGroupItem>
          </ToggleGroup>
        </SimInspectorSection>
      )}
    </div>
  )
}
