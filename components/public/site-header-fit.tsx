"use client"

import { useLayoutEffect, useRef, type ComponentProps } from "react"

/**
 * Puts `data-menu-button` on the header when its full row is wider than its
 * room. The classes in the header then show the menu button, not the full menu.
 * Its text also runs as an inline script, so it may use nothing from outside.
 */
export function fitHeaderMenu(header: HTMLElement) {
  // No transitions while it measures. With reduced motion every element has a
  // very short one, and the row would still have its old sizes.
  header.setAttribute("data-menu-measure", "")
  // In a part of the page that is not shown yet there is nothing to measure.
  if (header.getBoundingClientRect().width) {
    header.removeAttribute("data-menu-undecided")
    // Always measure the full row: the answer never depends on the last one.
    header.removeAttribute("data-menu-button")
    const row = header.firstElementChild
    if (row?.firstElementChild && row.lastElementChild) {
      const name = row.firstElementChild.getBoundingClientRect()
      const controls = row.lastElementChild.getBoundingClientRect()
      const used =
        Math.max(name.right, controls.right) -
        Math.min(name.left, controls.left)
      const style = getComputedStyle(row)
      const room =
        row.getBoundingClientRect().width -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
      // Browsers round widths to parts of a pixel.
      header.toggleAttribute("data-menu-button", used > room + 0.1)
    }
    header.getBoundingClientRect() // The answer takes effect without transitions.
  }
  header.removeAttribute("data-menu-measure")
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
    const row = header?.firstElementChild
    if (!header || !row) return
    const fit = () => fitHeaderMenu(header)
    fit()
    header.menuSizes?.disconnect() // From here on React measures.
    const sizes = new ResizeObserver(fit)
    for (const box of [header, ...row.children]) sizes.observe(box)
    // The account name, the menu and the language can change in a hidden part:
    // a ResizeObserver does not report that.
    const content = new MutationObserver(fit)
    content.observe(row, {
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
fit(header)
header.menuSizes = new ResizeObserver(() => fit(header))
for (const box of [header, ...header.firstElementChild.children]) header.menuSizes.observe(box)
document.fonts.ready.then(() => fit(header))
})(${fitHeaderMenu}, document.currentScript.parentElement)`,
        }}
      />
    </header>
  )
}
