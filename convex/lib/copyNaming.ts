const titleCopyWords: Readonly<Record<string, string>> = { fr: "copie" }

/** One numbering policy for a whole Page, including copies of copies. */
export function copyNameBase(value: string, kind: "title" | "address"): string {
  const base = value.trim().replace(
    kind === "address" ? /-copy-\d{2}$/ : /(?: (?:copy|copie) \d{2}|-copy-\d{2})$/,
    ""
  )
  return kind === "address"
    ? base.slice(0, 72).replace(/[\uD800-\uDBFF]$/, "").replace(/-+$/, "")
    : base
}

export function formatCopyName(
  value: string,
  number: number,
  kind: "title" | "address",
  locale?: string
): string {
  const base = copyNameBase(value, kind)
  const nn = String(number).padStart(2, "0")
  const word = titleCopyWords[locale?.split("-")[0].toLowerCase() ?? ""] ?? "copy"
  return kind === "title" ? `${base} ${word} ${nn}` : `${base}-copy-${nn}`
}
