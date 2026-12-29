import "server-only"
import { cloneElement, isValidElement, type ReactNode } from "react"
import { unstable_cache } from "next/cache"
import Image from "next/image"
import Link from "next/link"
import { readBlock } from "@/convex/lib/blocks/identity"
import { drawnBy, placeParts, reportBlockFault, type BlockName, type Part } from "@/lib/blocks/block-parts"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { BlockBoundary, PartPlace } from "./block-boundary"
import { BlockFailed } from "./block-failed"

/** The page without the block is stored for ten seconds only, so a repaired block comes back soon. */
const keepShort = process.env.NODE_ENV === "development"
  ? async () => null
  : unstable_cache(async () => null, ["block-left-out"], { revalidate: 10 })

type Hold = { name: BlockName; failed: ReactNode; nextId: () => string; inClientPart?: boolean }

/**
 * Stands for ONE server part of a block. React draws it, so each part runs at its own time, with its own hooks. It only
 * looks at the result of the part and puts such a place around each part in there. So a fault is a fault of this block and
 * not of the page: Next.js cannot hold it in one place.
 */
function ServerPlace({ draw, props, hold }: { draw: NonNullable<ReturnType<typeof drawnBy>>; props: object; hold: Hold }) {
  const leaveOut = (error: unknown) => {
    reportBlockFault(hold.name, error)
    return keepShort().then(() => hold.failed)
  }
  try {
    const drawn = draw(props)
    return drawn instanceof Promise ? drawn.then((later) => holdParts(later, hold)).catch(leaveOut) : holdParts(drawn, hold)
  } catch (error) {
    return leaveOut(error)
  }
}

function holdParts(node: ReactNode, hold: Hold): ReactNode {
  return placeParts(node, (part: Part) => {
    const { type, props } = part
    const draw = drawnBy(type)
    if (draw) return <ServerPlace draw={draw} props={props} hold={hold} />
    // A client part can look at its children, so only the outer one gets a place.
    const inside = Object.fromEntries(Object.entries(props).filter(([, value]) => Array.isArray(value) || isValidElement(value))
      .map(([prop, value]) => [prop, holdParts(value as ReactNode, { ...hold, inClientPart: true })]))
    if (hold.inClientPart || type === Link || type === Image) return cloneElement(part, inside)
    return <PartPlace id={hold.nextId()} part={type} props={{ ...props, ...inside }} name={hold.name} />
  })
}

/**
 * For a page that the server draws: a block that fails is left out, the others stay, and the log names page, block and
 * error. A preview shows a sentence at the place of the fault. For a visitor a mark hides the whole block (app/globals.css).
 */
export function holdBlocks(ctx: BlockRenderContext, renderer: unknown, page: string, locale = ctx.presentationLocale ?? ctx.locale): BlockRenderContext {
  // A page renderer of the site owner can be a client component. React gives it no function.
  if (typeof renderer === "function" && "$$typeof" in renderer) return ctx
  return {
    ...ctx,
    placeBlock(block, render) {
      const { id, type } = readBlock(block)
      const failed = ctx.isPreview ? <BlockFailed type={type} locale={locale} /> : <template data-block-failed="" />
      let parts = 0
      const hold = { name: { block: type, page }, failed, nextId: () => `${id}-part-${parts++}` }
      return <BlockBoundary failed={failed}><ServerPlace draw={render} props={{}} hold={hold} /></BlockBoundary>
    },
  }
}
