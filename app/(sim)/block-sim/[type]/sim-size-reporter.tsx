"use client"

import { useEffect } from "react"
import { postSimMessage } from "./sim-frame-bridge"

/** What `100vh` is in this frame: the height of the desktop screen in the page editor (components/admin/live-preview-frame.tsx). */
const SCREEN_HEIGHT = 900
const fixedSheets = new WeakSet<CSSStyleSheet>()

function fixScreenUnits(rules: CSSRuleList) {
  for (const rule of rules) {
    const { style, cssRules } = rule as CSSStyleRule
    const css = style?.cssText ?? ""
    // The name of a file or a text in quotes stays.
    const fixed = css.replace(/(["']).*?\1|(?<![\w.])(\d*\.?\d+)[sld]?vh\b/g, (found, quote, size) => quote ? found : `${(Number(size) * SCREEN_HEIGHT) / 100}px`)
    if (fixed !== css) style.cssText = fixed
    if (cssRules) fixScreenUnits(cssRules)
  }
}

/** The frame is as high as the block, so a section of `100vh` would make the frame higher, and the frame the section, without end. */
function fixScreenHeight() {
  for (const sheet of document.styleSheets) {
    if (fixedSheets.has(sheet)) continue
    fixedSheets.add(sheet)
    // The browser does not show the rules of another host, such as a web font.
    try { fixScreenUnits(sheet.cssRules) } catch {}
  }
}

/**
 * Inside the `?bare=1` iframe, report the block's intrinsic height to the
 * parent simulator so the iframe shrinks to fit the block instead of forcing a
 * full-viewport `min-h-screen` page. Width stays at the breakpoint the parent
 * sets, so Tailwind's `sm:/md:/lg:` still resolves against a real viewport
 * width — only the height tracks the rendered content.
 */
export function SimSizeReporter() {
  useEffect(() => {
    function post() {
      fixScreenHeight()
      const h = Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight
      )
      postSimMessage({ type: "size", height: h, width: window.innerWidth })
    }
    post()
    const ro = new ResizeObserver(() => post())
    ro.observe(document.body)
    window.addEventListener("load", post)
    // A style file that comes later, such as the one of a saved change. The window does not hear of it.
    document.addEventListener("load", post, true)
    window.addEventListener("resize", post)
    return () => {
      ro.disconnect()
      window.removeEventListener("load", post)
      document.removeEventListener("load", post, true)
      window.removeEventListener("resize", post)
    }
  }, [])

  return null
}
