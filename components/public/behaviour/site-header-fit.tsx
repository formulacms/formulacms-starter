"use client"

import { useLayoutEffect, useRef, type ComponentProps } from "react"
import type { HeaderMeasuredPlace } from "@/lib/menu/public-contract"

/**
 * Puts `data-menu-button` on the header when its full row is wider than its
 * room. The styles of the header then show the menu button, not the full menu.
 * It finds the row by `data-header-fit="row"`, and in it `"name"` and
 * `"controls"`, in any order, and gives back the parts to watch. Without these
 * three names nothing is measured, and the header has no `data-menu-button`.
 * Everything in the row counts, so put a part that only decorates outside it.
 * Its text also runs as an inline script, so it may use nothing from outside.
 */
export function fitHeaderMenu(header: HTMLElement): Element[] {
  const find = (from: Element | null, place: HeaderMeasuredPlace) =>
    from?.querySelector(`[data-header-fit="${place}"]`) ?? null
  const row = find(header, "row")
  const name = find(row, "name")
  const controls = find(row, "controls")
  if (!row || !name || !controls) {
    header.removeAttribute("data-menu-undecided")
    header.removeAttribute("data-menu-button")
    return []
  }
  const parts = [name, controls, ...row.children]
  // No transitions while it measures. With reduced motion every element has a
  // very short one, and the row would still have its old sizes.
  header.setAttribute("data-menu-measure", "")
  // In a part of the page that is not shown yet there is nothing to measure.
  if (header.getBoundingClientRect().width) {
    header.removeAttribute("data-menu-undecided")
    // Always measure the full row: the answer never depends on the last one.
    header.removeAttribute("data-menu-button")
    const style = getComputedStyle(row)
    const borderLeft = parseFloat(style.borderLeftWidth)
    const borderRight = parseFloat(style.borderRightWidth)
    const room = row.getBoundingClientRect()
    // Browsers round widths to parts of a pixel.
    const left = room.left + borderLeft + parseFloat(style.paddingLeft) - 0.1
    const right =
      room.right - borderRight - parseFloat(style.paddingRight) + 0.1
    // Against the edges of the row, so that the gap beside an empty name counts.
    // A hidden or empty part has no width, and its place says nothing.
    const isOutside = parts
      .map((part) => part.getBoundingClientRect())
      .some((box) => box.width && (box.left < left || box.right > right))
    header.toggleAttribute("data-menu-button", isOutside)
    header.getBoundingClientRect() // The answer takes effect without transitions.
  }
  header.removeAttribute("data-menu-measure")
  return parts
}

/**
 * Until React starts, the inline script watches the sizes. A new font, text size
 * or window width gives new sizes, and an observer reports them before the
 * browser paints them.
 */
type FitHeader = HTMLElement & { menuSizes?: ResizeObserver }

/**
 * B903: the site's `<header>`. From 1024 px it shows the full menu when it
 * fits, and otherwise the menu button. The server sends it with
 * `data-menu-undecided`: until the row is measured, only the logo or the site
 * name shows. To always show the full menu from 1024 px, write `<header>` in
 * place of `<SiteHeaderFit>` in site-header.tsx.
 */
export function SiteHeaderFit({
  children,
  ...props
}: ComponentProps<"header">) {
  const ref = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const header: FitHeader | null = ref.current
    if (!header) return
    const fit = () => {
      fitHeaderMenu(header)
    }
    const parts = fitHeaderMenu(header)
    if (parts.length === 0) return
    header.menuSizes?.disconnect() // From here on React measures.
    const sizes = new ResizeObserver(fit)
    for (const box of [header, ...parts]) sizes.observe(box)
    // The account name, the menu and the language can change in a hidden part:
    // a ResizeObserver does not report that.
    const content = new MutationObserver(fit)
    content.observe(header, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    // Before the observer reports, so a resize ends without its error event.
    window.addEventListener("resize", fit)
    document.fonts?.addEventListener("loadingdone", fit)
    return () => {
      sizes.disconnect()
      content.disconnect()
      window.removeEventListener("resize", fit)
      document.fonts?.removeEventListener("loadingdone", fit)
    }
  }, [])

  // The browser may paint before it reaches the script: it then paints the
  // undecided header. A copy made in the browser stays inert, and React decides:
  // https://nextjs.org/docs/app/guides/preventing-flash-before-hydration
  return (
    // The mark never changes for React, so React never puts it back.
    <header
      ref={ref}
      data-menu-undecided=""
      suppressHydrationWarning
      {...props}
    >
      {children}
      <script
        type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: `((fit, header) => {
const parts = fit(header)
if (!parts.length) return
header.menuSizes = new ResizeObserver(() => fit(header))
for (const box of [header, ...parts]) header.menuSizes.observe(box)
document.fonts.ready.then(() => fit(header))
})(${fitHeaderMenu}, document.currentScript.parentElement)`,
        }}
      />
    </header>
  )
}
