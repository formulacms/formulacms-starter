"use client"

import { useState, type ComponentProps } from "react"
import { PublicPortalContainer } from "@/lib/site/public-portal"

/** A public region owns both its tokens and the DOM destination of its portals.
 * Keep the existing host's geometry/classes; do not introduce a portal layer
 * with transforms, containment, or a stacking context. Server children remain
 * server-rendered across this small client boundary. */
export function PublicSurface({
  children,
  ...props
}: Omit<ComponentProps<"div">, "ref">) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <PublicPortalContainer.Provider value={container}>
      <div {...props} data-public-ui="" ref={setContainer}>
        {children}
      </div>
    </PublicPortalContainer.Provider>
  )
}

export { usePublicPortalContainer } from "@/lib/site/public-portal"
