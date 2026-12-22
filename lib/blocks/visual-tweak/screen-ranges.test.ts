import { expect, test } from "vitest"
import { spacingPreviewWidths, spacingScopeAtWidth, spacingScreenSizes } from "./responsive-spacing"

const defaults = "@theme { --breakpoint-sm: 40rem; --breakpoint-md: 48rem; --breakpoint-lg: 64rem; }"

test("preview widths and edit ranges share the site's md and lg boundaries", () => {
  const standard = spacingScreenSizes(defaults)
  expect(spacingPreviewWidths(standard)).toEqual({ mobile: 390, tablet: 768, desktop: 1280 })

  const custom = spacingScreenSizes(defaults, "@theme { --breakpoint-md: 800px; --breakpoint-lg: 1100px; }")
  const widths = spacingPreviewWidths(custom)
  expect(widths).toEqual({ mobile: 406, tablet: 800, desktop: 1375 })
  for (const view of ["mobile", "tablet", "desktop"] as const) {
    expect(spacingScopeAtWidth(widths[view], custom)).toBe(view)
  }
  expect([799, 800, 801, 1099, 1100, 1101].map(width => spacingScopeAtWidth(width, custom))).toEqual([
    "mobile", "tablet", "tablet", "tablet", "desktop", "desktop",
  ])
})
