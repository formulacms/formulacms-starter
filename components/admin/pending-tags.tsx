"use client"

import { createContext, useContext, useRef, useState, type ReactNode } from "react"

/** False when the server refused what the owner typed. It never rejects. */
type PendingTag = Promise<boolean>

/** A tag field says here that the server still has to answer. */
export const PendingTags = createContext<(work: PendingTag) => void>(() => {})

/** The tags of the open page that are on their way. */
export function usePendingTags() {
  const all = useRef(new Set<PendingTag>())
  return {
    track(work: PendingTag) {
      all.current.add(work)
      void work.then(() => all.current.delete(work))
    },
    /** Undefined when none is on its way, so a Save then starts at once. */
    settled: () => all.current.size === 0 ? undefined : Promise.all(all.current).then((answers) => answers.every(Boolean)),
  }
}

/** The fields of a block: closed, they stay until the answer about a tag is in them. */
export function KeptWhileTagsPending({ open, children }: { open: boolean; children: ReactNode }) {
  const tell = useContext(PendingTags)
  const [waiting, setWaiting] = useState(0)
  function track(work: PendingTag) {
    tell(work)
    setWaiting((count) => count + 1)
    void work.then(() => setWaiting((count) => count - 1))
  }
  return (open || waiting > 0) && <PendingTags value={track}>{children}</PendingTags>
}
