import { readBlockDefinition } from "../../../convex/lib/blocks/index"
import type { Removal } from "../../../convex/lib/blocks/removedFields"
import { humanize } from "../../../lib/humanize"
import { fieldName, keepsType, REMOVED_FIELDS_PATH, removalOf } from "../../../lib/site/removed-fields"
import { NOT_ONLINE, printable, SiteStoppedError } from "./block-uses"
import { count, names, noun, pages, strangeWords } from "./strange-words"
import type { BackupTables } from "./zip"

/** Compares the words in a backup with the fields of today: stops when a field got another type or a choice does not have the words of a page, and gives a line for each field that is gone. */
export function checkFields(tables: BackupTables, removals: readonly Removal[]): string[] {
  const found = strangeWords(tables, readBlockDefinition)
  const changed = found.filter(({ fault }) => fault !== "gone")
  if (changed.length > 0) throw new SiteStoppedError(printable([NOT_ONLINE,
    ...changed.map(({ block, path, value, fault, places }) => fault === "other type"
      ? `${keepsType(block, path)} It has words on ${pages(places)}.`
      : `The field "${fieldName(path)}" of the block "${humanize(block)}" has no choice "${value}" now, but ${count(places)} ${places.size === 1 ? "uses" : "use"} it: ${names(places)}. Put the choice back, or pick another one on ${places.size === 1 ? "this" : "these"} ${noun(places)} first.`), "The live site was not changed."].join(" ")))
  const done = new Set([...(tables.get("cmsRemovedFields")?.values() ?? [])].filter((row) => row.done).map(({ id }) => id))
  return found.map(({ block, path, places }) => printable(
    removals.some((line) => line.block === block && !done.has(line.id) && `${path}.`.startsWith(`${line.path}.`))
      ? `The field "${fieldName(path)}" of the block "${humanize(block)}" was removed. Its words will be deleted on ${pages(places)}.`
      : `The block "${humanize(block)}" has no field "${fieldName(path)}" now, but there are words of it on ${pages(places)}. They are not deleted. To show them, put the field back. If you only wanted another name, put the field back and change its label in fieldLabels. To delete them, add this line to the list in ${REMOVED_FIELDS_PATH} (when this file does not exist, create it with the line between [ and ]): ${JSON.stringify(removalOf(block, path))}`))
}
