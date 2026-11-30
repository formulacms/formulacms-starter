"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"

// shadcn's Toaster wrapper: Sonner follows the app theme, so dark-mode toasts
// use Sonner's dark colours and the dark focus ring keeps its contrast.
function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={(resolvedTheme ?? "system") as ToasterProps["theme"]}
      {...props}
    />
  )
}

export { Toaster }
