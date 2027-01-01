import { strangeFields, type ReadDefinition, type StoredBlock, type StrangeField } from "../../../convex/lib/blocks/keptFields"
import { blockPlaces, kindOf, pageNames, type BlockPlace } from "./block-uses"
import type { BackupTables } from "./zip"

// Never import the block files here: site:rollback must work while a block in the folder is broken.

/** The words in a backup that the definitions have no place for, with the pages and menus that hold them. */
export function strangeWords(tables: BackupTables, read: ReadDefinition) {
  const found = new Map<string, StrangeField & { block: string; places: Map<string, BlockPlace> }>()
  for (const place of blockPlaces(tables)) {
    const block = place.block as StoredBlock | null
    const def = block && read(block.type)
    if (!def || (place.from !== "page" && place.from !== "menu")) continue
    for (const field of strangeFields(block, def)) {
      if (field.value === "") continue
      const key = `${block.type} ${field.path} ${field.fault} ${field.fault === "no choice" ? field.value : ""}`
      if (!found.has(key)) found.set(key, { ...field, block: block.type, places: new Map() })
      found.get(key)!.places.set(`${place.pageId} ${place.language}`, place)
    }
  }
  return [...found.values()]
}

/** "page", "menus" or "places". */
export const noun = (places: Map<string, BlockPlace>) => `${kindOf(places.values())}${places.size === 1 ? "" : "s"}`
export const count = (places: Map<string, BlockPlace>) => `${places.size} ${noun(places)}`
export const names = (places: Map<string, BlockPlace>) => pageNames([...places.values()])
export const pages = (places: Map<string, BlockPlace>) => `${count(places)}: ${names(places)}`
