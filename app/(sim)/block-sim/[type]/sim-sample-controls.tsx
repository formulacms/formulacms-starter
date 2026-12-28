"use client"
import { useEffect } from "react"
import { useLocale } from "next-intl"
import { Eye, Pencil } from "lucide-react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useVisualTweak } from "./visual-tweak-store"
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
