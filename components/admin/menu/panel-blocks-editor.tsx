"use client"

import { useState, type DragEvent } from "react"
import type { Block } from "@/convex/lib/blocks"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { BlockBuilder } from "@/components/admin/block-builder"
import { useMenuValidation } from "./menu-validation"

/** An item of the menu and its sections can be dragged too: a block that moves stays in its own list. */
const keepHere = (event: DragEvent) => event.stopPropagation()

const NO_BLOCKS: StoredBlock[] = []

/** The blocks of a panel, with the picker and the form of the page editor. */
export function PanelBlocksEditor({ blocks = NO_BLOCKS, locale, defaultLocale, onChange }: {
  blocks?: StoredBlock[]
  locale: string
  /** The language of the site whose menu has the structure. In another one, a new block starts without the sentence of its consent. */
  defaultLocale: string
  onChange: (blocks: StoredBlock[] | undefined) => void
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  // A Save found this field empty: its block opens, and the field gets the focus.
  const { emptyField } = useMenuValidation()
  const empty = emptyField && blocks.some(({ id }) => id === emptyField.blockId) ? emptyField : null
  const [seen, setSeen] = useState<typeof empty>(null)
  if (empty !== seen) {
    setSeen(empty)
    if (empty) setSelected(empty.blockId)
  }
  return (
    <div onDragStart={keepHere} onDragEnter={keepHere} onDrop={keepHere} onDragEnd={keepHere}>
      <BlockBuilder
        inMenu
        // `getCanonical` gives the blocks as the definitions of today read them.
        blocks={blocks as Block[]}
        onChange={(next) => onChange(next.length ? (next as StoredBlock[]) : undefined)}
        currentLocale={locale}
        defaultLocale={defaultLocale}
        focusedFieldTarget={empty}
        pickerOpen={pickerOpen}
        onPickerOpenChange={setPickerOpen}
        selectedBlockId={selected}
        onSelectedBlockIdChange={setSelected}
      />
    </div>
  )
}
