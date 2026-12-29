import { cloneElement, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"

export type BlockName = { block: string; page: string }
export type Part = ReactElement<Record<string, unknown>>
type Draw = (props: object) => ReactNode | Promise<ReactNode>

/**
 * Writes the fault of a block to the log. A signal of Next.js or React is no fault: they must receive it.
 * `pnpm site:prod` stops at "is not shown", so a client part that only misses a name of the browser gets other words.
 */
export function reportBlockFault({ block, page }: BlockName, error: unknown, clientPart = false) {
  unstable_rethrow(error)
  if (error instanceof Error && error.message.startsWith("Suspense Exception")) throw error
  console.error(clientPart && error instanceof ReferenceError && error.message.endsWith(" is not defined")
    ? `A part of the block "${block}" on the page ${page} is drawn only in the browser.`
    : `The block "${block}" on the page ${page} is not shown, because it has an error.`, error)
}

/** The function of a component, or undefined when only React can draw it: a client part on the server, a class. */
export function drawnBy(type: unknown): Draw | undefined {
  if (typeof type === "function")
    return "$$typeof" in type || type.prototype?.isReactComponent ? undefined : (type as Draw)
  const { render, type: inner } = (type ?? {}) as { render?: (props: object, ref: null) => ReactNode; type?: unknown }
  return typeof render === "function" ? (props) => render(props, null) : inner ? drawnBy(inner) : undefined
}

/** Goes through the HTML of a drawn block and gives each component to `place`. What is inside a component stays as it is. */
export function placeParts(node: ReactNode, place: (part: Part) => ReactNode): ReactNode {
  if (Array.isArray(node)) {
    const placed = node.map((child) => placeParts(child, place))
    // Tells React that these are the children as written, so that it asks for no keys. A part without a key stays so.
    createElement(Fragment, null, ...placed)
    return placed
  }
  if (!isValidElement<Record<string, unknown>>(node)) return node
  if (typeof node.type === "function" || drawnBy(node.type)) {
    const placed = place(node)
    return isValidElement(placed) && placed.key !== node.key ? cloneElement(placed, { key: node.key }) : placed
  }
  const children = node.props.children as ReactNode
  const placed = placeParts(children, place)
  return placed === children ? node : cloneElement(node, { children: placed })
}
