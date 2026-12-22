"use client"

import { useLayoutEffect } from "react"

// Override the simulator's system preference in this iframe only.
export function PreviewTheme({ theme }: { theme: "light" | "dark" }) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const apply = () => {
      if (root.classList.contains(theme)) return
      root.classList.remove("light", "dark")
      root.classList.add(theme)
      root.style.colorScheme = theme
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(root, { attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [theme])
  return null
}
