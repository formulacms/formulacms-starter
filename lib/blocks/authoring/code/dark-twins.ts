/** The class of the site for a grey one, in light and in dark. */
export const greyTwins = new Map([
  ["bg-white", "bg-background"],
  ["text-black", "text-foreground"],
])
for (const family of ["gray", "slate", "zinc", "neutral", "stone"]) {
  for (const shade of [50, 100, 200, 300]) greyTwins.set(`bg-${family}-${shade}`, "bg-muted")
  for (const shade of [400, 500, 600]) greyTwins.set(`text-${family}-${shade}`, "text-muted-foreground")
  for (const shade of [700, 800, 900, 950]) greyTwins.set(`text-${family}-${shade}`, "text-foreground")
}

const layout = /^bg-(cover|contain|auto|center|top|bottom|left|right|left-top|left-bottom|right-top|right-bottom|no-repeat|repeat|repeat-x|repeat-y|repeat-round|repeat-space|fixed|local|scroll|clip-\w+|origin-\w+|blend-[\w-]+|none|size-.*|position-.*)$/

/** Whether a tag has a background of its own that is not one white or pale grey. */
export function isPanel(tokens: string[]) {
  const backgrounds = new Set<string>()
  for (const token of tokens) {
    const base = token.replace(/^!|!$/g, "")
    if (!base.startsWith("bg-") || layout.test(base)) continue
    const colour = base.split("/")[0]
    if (colour === "bg-transparent") continue
    // Only white and pale neutrals (including translucent ones) are safe.
    if (!greyTwins.has(colour)) return true
    backgrounds.add(base)
  }
  return backgrounds.size > 1
}
