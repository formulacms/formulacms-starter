"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"

// shadcn's Toaster wrapper: Sonner follows the app theme, so dark-mode toasts
// use Sonner's dark colours and the dark focus ring keeps its contrast.
// The plain message takes the colours and corners of the site.
const siteLook = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--radius)",
} as ToasterProps["style"]

function Toaster({ theme, toastOptions, style, ...props }: ToasterProps) {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={(theme ?? resolvedTheme ?? "system") as ToasterProps["theme"]}
      toastOptions={toastOptions}
      style={{ ...siteLook, ...style }}
      {...props}
    />
  )
}

export { Toaster }
