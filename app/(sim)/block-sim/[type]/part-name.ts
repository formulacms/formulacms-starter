import { adminBlockFieldLabel } from "@/lib/i18n/admin-metadata"
import { humanize } from "@/lib/humanize"

/** How the canvas names a part, before its translation (`nameOf` in block-target-layer.tsx). */
export type NamedPart = {
  label: string
  /** The field that gives the name; with `item`, the list whose item this is. */
  field?: string
  item?: boolean
  /** The first words in a container. */
  words?: string
}

/** One part of the block, as the canvas reports it. */
export type SimPart = {
  /** One place in the source: a repeated part has one key. */
  key: string
  path: string
  label: string
  words?: string
  depth: number
  /** In the list; the others are reached with the arrow. */
  listed: boolean
  repeated: boolean
  /** The field that this part shows. */
  content?: string
}

const FRENCH: Record<string, string> = {
  Container: "Conteneur",
  Divider: "Séparateur",
  "Icon box": "Cadre d’icône",
  Icon: "Icône",
  "Button group": "Groupe de boutons",
  Buttons: "Boutons",
  Button: "Bouton",
  Link: "Lien",
  Input: "Champ de saisie",
}

/** "Cards" gives "Card"; nothing for a name without a plain plural. */
function singular(name: string, fr: boolean) {
  if (!/[^s]s$/i.test(name)) return undefined
  if (fr) return name.slice(0, -1)
  if (/(?<!mov|cook)ies$/i.test(name)) return `${name.slice(0, -3)}y`
  return name.slice(0, /(?:ss|x|z|ch|sh)es$/i.test(name) ? -2 : -1)
}

/** The one name of a part, for its outline and for the list. */
export function partName({ label, field, item, words }: NamedPart, type: string, locale: string): { label: string; words?: string } {
  const fr = locale === "fr"
  const own = field && (adminBlockFieldLabel({ blockType: type, path: field }, locale) ??
    humanize(field.replace(/(?:\.\d+|\[\d+\])+$/, "").split(".").at(-1)!))
  const name = own && item ? singular(own, fr) : own
  return name ? { label: name } : { label: (fr && FRENCH[label]) || label, words: words || undefined }
}

const text = (value: unknown) => (typeof value === "string" && value.length <= 500 ? value : undefined)

/** The name in a message of the frame. */
export const readName = (data: Record<string, unknown>): NamedPart =>
  ({ label: text(data.label) ?? "", field: text(data.field), item: data.item === true, words: text(data.words) })

/** The list of parts comes from the frame: only whole parts pass. */
export function readParts(value: unknown, type: string, locale: string): SimPart[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((part: Record<string, unknown> | null) => {
    const [key, path, label] = [text(part?.key), text(part?.path), text(part?.label)]
    if (!part || !key || !path || label === undefined || !Number.isInteger(part.depth) || (part.depth as number) < 0) return []
    return [{
      key, path, ...partName(readName(part), type, locale), depth: part.depth as number,
      listed: part.listed === true, repeated: part.repeated === true, content: text(part.content),
    }]
  })
}
