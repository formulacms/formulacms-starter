"use client"

import type { ReactNode } from "react"
import { ConvexProvider, type ConvexReactClient } from "convex/react"

const waiting = () => new Promise<never>(() => {})

/** Takes the place of the backend where a block is drawn with samples. It has no connection: nothing is read or sent. */
export const sampleClient = {
  watchQuery() {
    // On a server every live value is still loading, as on the public page.
    if (typeof window === "undefined")
      return { onUpdate: () => () => {}, localQueryResult: () => undefined, journal: () => undefined }
    throw new Error("This part reads data from your site's database. Use useLiveData from @/lib/site/live-data and give it a sample.")
  },
  mutation: waiting,
  action: waiting,
} as unknown as ConvexReactClient

/**
 * Around the Block editor: a block shows its samples there, never data of the site.
 * Not on the import list of site/: around a part on the public page it would show visitors the sample for ever.
 */
export function SampleDataProvider({ children }: { children: ReactNode }) {
  return <ConvexProvider client={sampleClient}>{children}</ConvexProvider>
}
