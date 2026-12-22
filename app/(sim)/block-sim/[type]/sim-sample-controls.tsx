"use client"
import { useEffect } from "react"
import { useLocale } from "next-intl"
import { Eye, Pencil } from "lucide-react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useVisualTweak } from "./visual-tweak-store"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SIM_ACCENT } from "./sim-accent"

export function SimModeShortcuts() {
  const { setMode } = useVisualTweak()
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest('input,textarea,[contenteditable="true"]'))
      )
        return
      if (event.key.toLowerCase() === "i") setMode("preview")
      if (event.key.toLowerCase() === "d") setMode("edit")
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [setMode])
  return null
}

export function SimModeControl() {
  const fr = useLocale() === "fr"
  const { mode, setMode } = useVisualTweak()
  return (
    <>
    <SimModeShortcuts />
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      value={mode}
      aria-label={fr ? "Mode de l’éditeur" : "Simulator mode"}
      onValueChange={(value) => {
        if (value === "edit" || value === "preview") setMode(value)
      }}
    >
      <ToggleGroupItem
        value="preview"
        aria-label={fr ? "Aperçu" : "Preview"}
        title={fr ? "Aperçu (I)" : "Preview (I)"}
        className={`px-2.5 ${SIM_ACCENT.pressedTool}`}
      >
        <Eye />
        {fr ? "Aperçu" : "Preview"}
      </ToggleGroupItem>
      <ToggleGroupItem
        value="edit"
        aria-label={fr ? "Modifier" : "Edit"}
        title={fr ? "Modifier (D)" : "Edit (D)"}
        className={`px-2.5 ${SIM_ACCENT.pressedTool}`}
      >
        <Pencil />
        {fr ? "Modifier" : "Edit"}
      </ToggleGroupItem>
    </ToggleGroup>
    </>
  )
}
export function SimContentLanguageControl({ locale, languages, onLocaleChange }: {
  locale: string
  languages: string[]
  onLocaleChange: (locale: string) => void
}) {
  const fr = useLocale() === "fr"
  return (
    languages.length > 1 ? (
        <Select value={locale} onValueChange={onLocaleChange}>
          <SelectTrigger
            size="sm"
            className="font-medium"
            aria-label={fr ? "Langue du contenu" : "Content language"}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {languages.map((language) => (
                <SelectItem key={language} value={language}>
                  {new Intl.DisplayNames([fr ? "fr" : "en"], {
                    type: "language",
                  })
                    .of(language)
                    ?.replace(/^./, (c) => c.toUpperCase()) ?? language}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
    ) : null
  )
}
