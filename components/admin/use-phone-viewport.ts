"use client"

import { useSyncExternalStore } from "react"

// Shared by editor layout and preview defaults; pane size only controls Fit.
const MOBILE_VIEWPORT_QUERY = "(max-width: 767px)"
function mobileViewportSnapshot() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
  )
}
function subscribeMobileViewport(onChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return () => {}
  const query = window.matchMedia(MOBILE_VIEWPORT_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
function serverMobileViewportSnapshot() {
  return false
}

export function usePhoneViewport() {
  return useSyncExternalStore(
    subscribeMobileViewport,
    mobileViewportSnapshot,
    serverMobileViewportSnapshot
  )
}
