import { readBlockDefinition } from "../../../convex/lib/blocks/index"
import { strangeFields, type StoredBlock, type StrangeField } from "../../../convex/lib/blocks/keptFields"
import type { Removal } from "../../../convex/lib/blocks/removedFields"
import { humanize } from "../../../lib/humanize"
import { fieldName, keepsType, REMOVED_FIELDS_PATH, removalOf } from "../../../lib/site/removed-fields"
import { blockPlaces, NOT_ONLINE, pageNames, printable, SiteStoppedError, type BlockPlace } from "./block-uses"
import type { BackupTables } from "./zip"

/** Compares the words in a backup with the fields of today: stops when a field got another type or a choice does not have the words of a page, and gives a line for each field that is gone. */
export function checkFields(tables: BackupTables, removals: readonly Removal[]): string[] {
  const found = new Map<string, StrangeField & { block: string; places: Map<string, BlockPlace> }>()
  for (const place of blockPlaces(tables)) {
    const block = place.block as StoredBlock | null
    const def = block && readBlockDefinition(block.type)
    if (!def || place.from !== "page") continue
    for (const field of strangeFields(block, def)) {
      if (field.value === "") continue
      const key = `${block.type} ${field.path} ${field.fault} ${field.fault === "no choice" ? field.value : ""}`
      if (!found.has(key)) found.set(key, { ...field, block: block.type, places: new Map() })
      found.get(key)!.places.set(`${place.pageId} ${place.language}`, place)
    }
  }
  const count = (places: Map<string, BlockPlace>) => places.size === 1 ? "1 page" : `${places.size} pages`
  const names = (places: Map<string, BlockPlace>) => pageNames([...places.values()])
  const pages = (places: Map<string, BlockPlace>) => `${count(places)}: ${names(places)}`
  const changed = [...found.values()].filter(({ fault }) => fault !== "gone")
  if (changed.length > 0) throw new SiteStoppedError(printable([NOT_ONLINE,
    ...changed.map(({ block, path, value, fault, places }) => fault === "other type"
      ? `${keepsType(block, path)} It has words on ${pages(places)}.`
      : `The field "${fieldName(path)}" of the block "${humanize(block)}" has no choice "${value}" now, but ${count(places)} ${places.size === 1 ? "uses" : "use"} it: ${names(places)}. Put the choice back, or pick another one on ${places.size === 1 ? "this page" : "these pages"} first.`), "The live site was not changed."].join(" ")))
  const done = new Set([...(tables.get("cmsRemovedFields")?.values() ?? [])].filter((row) => row.done).map(({ id }) => id))
  return [...found.values()].map(({ block, path, places }) => printable(
    removals.some((line) => line.block === block && !done.has(line.id) && `${path}.`.startsWith(`${line.path}.`))
      ? `The field "${fieldName(path)}" of the block "${humanize(block)}" was removed. Its words will be deleted on ${pages(places)}.`
      : `The block "${humanize(block)}" has no field "${fieldName(path)}" now, but there are words of it on ${pages(places)}. They are not deleted. To show them, put the field back. To delete them, add this line to the list in ${REMOVED_FIELDS_PATH} (when this file does not exist, create it with the line between [ and ]): ${JSON.stringify(removalOf(block, path))}`))
}
