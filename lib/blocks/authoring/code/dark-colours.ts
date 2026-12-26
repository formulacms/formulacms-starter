// Which classes give a colour. Without the compiler, because the screen reads this file too.

/** What a colour class can paint: the text before the name of its colour. */
export const colourProperties =
  "text|bg|border(?:-[xytrbles])?|divide|ring(?:-offset)?|inset-ring|outline|from|via|to|fill|stroke|decoration|placeholder|shadow|inset-shadow"

export const siteNames = "background|foreground|card|popover|primary|secondary|muted|accent|destructive|border|input|ring|brand"
const darkColour = new RegExp(`\\bdark:(?:[^\\s"':]+:)*!?(?:${colourProperties})-` +
  `(?:white|black|transparent|current|[a-z]+-\\d{2,3}(?!\\d)|\\[(?:#|rgb|hsl|oklch)|(?:${siteNames})(?![a-z]))`)

/** Whether a paste has colours for dark already. Then the block takes them over as they are. */
export const hasDarkColours = (code: string) => darkColour.test(code)
