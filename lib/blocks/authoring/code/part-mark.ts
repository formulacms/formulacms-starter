/**
 * The mark of a part of the site in a pasted React section: `data-site-part="ui/button#Button variant='outline'"`, on the plain tag
 * that the part draws. It names the file in the folder of the parts, the export, and the props with a plain value that the paste
 * gives. Readers, AI and checks see that plain tag. `site-parts.ts` alone writes the part itself.
 * A part with `asChild` around another one, such as a trigger around a button, stands on the one tag of both, from the outside in:
 * `data-site-part="ui/sheet#SheetTrigger asChild | ui/button#Button"`.
 */
export const partMark = "data-site-part"
/** Stands behind the import of such a part in the file of the block: the checks trust a link in these parts, and in no others. */
export const partNote = "// from the pasted section"

/** `end`: where an import in this file ends. */
export const isNoted = (source: string, end: number) => source.slice(end).trimStart().replace(/^;[^\S\n]*/, "").startsWith(partNote)

export type PartProp = { name: string; value: string | number | boolean }
// A string is written with its odd signs as %27. Braces hold the number of the first row, as in value='item-{1}', and never come from a paste.
const text = String.raw`'(?:[^'"<>{}&|\\]|\{\d+\})*'`, number = String.raw`\{(?:false|-?\d+(?:\.\d+)?)\}`
const prop = String.raw` [A-Za-z]\w*(?:=(?:${text}|${number}))?`
const form = new RegExp(String.raw`^[\w.-]+(?:/[\w.-]+)*#[A-Za-z]\w*(?:${prop})*$`)
const odd = /[%'"<>{}&|\\\s]/g, between = " | "

export const joinPartMarks = (marks: readonly string[]) => marks.join(between)
/** The mark of each part on one tag, from the outside in. */
export const partMarks = (value: string) => value.split(between)
export const isPartMark = (value: string) => partMarks(value).every(one => form.test(one))

export function partMarkOf(part: string, props: readonly PartProp[]): string {
  return [part, ...props.map(({ name, value }) => value === true ? name
    : typeof value === "string" ? `${name}='${value.replace(odd, sign => sign === " " ? sign : encodeURIComponent(sign).replace("'", "%27"))}'` : `${name}={${value}}`)].join(" ")
}

/** The file and the export that a mark names, and its props. A string that counts the rows still has its braces. */
export function readPartMark(mark: string): { part: string; props: PartProp[] } {
  const [part = ""] = mark.split(" ")
  return { part, props: [...mark.slice(part.length).matchAll(new RegExp(prop, "g"))].map(([one]) => {
    const [name = "", value] = one.trim().split(/=(.*)/s)
    return { name, value: value === undefined ? true : value.startsWith("'") ? value.slice(1, -1) : value === "{false}" ? false : Number(value.slice(1, -1)) }
  }) }
}
/** What a string of a mark says: its pieces, and between them the numbers that count on from the first row. */
export function partText(value: string): { words: string[]; counts: number[] } {
  const pieces = value.split(/\{(\d+)\}/)
  return { words: pieces.filter((_, i) => !(i % 2)).map(decodeURIComponent), counts: pieces.filter((_, i) => i % 2).map(Number) }
}
/** The mark as it is in this row: value='item-{1}' is value='item-3' in the third. */
export const partMarkInRow = (mark: string, row: number) => mark.replace(/='[^']*'/g, value => value.replace(/\{(\d+)\}/g, (_, first: string) => `${Number(first) + row}`))

/**
 * The one mark that a list writes for this part of its rows: the same in each, or with the number of the first row in braces where a
 * number in a text counts the rows. None: no list can write them. A row may lack the part. The reader and the check both ask here.
 */
export function rowsMark(marks: readonly (string | undefined)[]): string | undefined {
  // A number with a zero before it, and the code of a sign such as %27, are text.
  const cut = (mark: string) => mark.split(/('[^']*')/).flatMap((piece, i) => i % 2 ? piece.split(/((?<![\d%]|%\d|%[A-F])(?:0|[1-9]\d*)(?!\d))/) : [piece, "", ""])
  const at = marks.findIndex(mark => mark !== undefined), all = marks.map(mark => mark === undefined ? undefined : cut(mark))
  const found = all[at]?.map((piece, i) => {
    if (all.every(row => !row || row[i] === piece)) return piece
    return /^\d+$/.test(piece) && Number(piece) >= at && all.every((row, r) => !row || row[i] === String(Number(piece) - at + r)) ? `{${Number(piece) - at}}` : undefined
  })
  return all.every(row => !row || row.length === found?.length) && found?.every(piece => piece !== undefined) ? found.join("") : undefined
}

/** The props that stay attributes of the tag. Every other one belongs to the part. */
export const isTagAttribute = (name: string) => /^(?:className|id|style|role|href|target|rel|download|key|ref|children|dangerouslySetInnerHTML|hidden|inert|popover|tabIndex|dir|lang|(?:aria|data)-.*|on[A-Z].*)$/.test(name)
