"use client"

// Exports only a component. A server file that imports a client file with other exports makes Next.js load the
// page again when a block file changes, and an open window, such as "Deleting", is lost.
import type { ReactNode } from "react"
import { BlockStateNote, useBlockStates, useNewBlock } from "@/components/admin/blocks/block-states"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"

/** The page of one block: its sentence, or `children` ("Created") once it is ready. */
export function BlockReady({ type, initial, children }: { type: string; initial: BlockStates | null; children?: ReactNode }) {
  const { value, states } = useBlockStates(initial)
  useNewBlock(value)
  if (states[type] === "ready") return children
  if (!states[type]) return null
  return <section className="rounded-xl border p-5"><BlockStateNote types={[type]} states={states} /></section>
}
