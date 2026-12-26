"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"

// shadcn's Toaster wrapper: Sonner follows the app theme, so dark-mode toasts
// use Sonner's dark colours and the dark focus ring keeps its contrast.
function Toaster({ theme, toastOptions, ...props }: ToasterProps) {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={(theme ?? resolvedTheme ?? "system") as ToasterProps["theme"]}
      toastOptions={toastOptions}
      {...props}
    />
  )
}

export { Toaster }
