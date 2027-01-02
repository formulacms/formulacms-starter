"use client"

// Exports only a component. A server file that imports a client file with other exports makes Next.js load the
// page again when a block file changes, and an open window, such as "Deleting", is lost.
import type { ReactNode } from "react"
import { BlockPackagesNote, BlockStateNote, useBlockStates, useNewBlock } from "@/components/admin/blocks/block-states"
import type { BlockStates } from "@/lib/blocks/authoring/readiness"

/** The page of one block: its sentence, or `children` ("Created") once it is ready. And what its script still needs. */
export function BlockReady({ type, initial, children }: { type: string; initial: BlockStates | null; children?: ReactNode }) {
  const { value, states, packages } = useBlockStates(initial)
  useNewBlock(value)
  return (
    <>
      {packages[type] && <BlockPackagesNote names={packages[type]} />}
      {states[type] === "ready" ? children
        : states[type] && <section className="rounded-xl border p-5"><BlockStateNote types={[type]} states={states} /></section>}
    </>
  )
}
