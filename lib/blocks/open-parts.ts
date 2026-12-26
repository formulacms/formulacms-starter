import { cloneElement, isValidElement, type ComponentProps, type ReactNode } from "react"

type PartProps = Omit<ComponentProps<"details">, "ref">

/**
 * Draws the native parts that open and close (`details`) of a block with other
 * props while an editor shows it: a text that the visitor sees closed must be
 * seen to be changed. `props` gets a key that is unique beside the part.
 *
 * It changes the drawn React tree, never the page: a browser opens and closes a
 * part without React, and React sets `open` only when its own value changes
 * (react/react#15486). An editor also leaves `name` out, because a browser keeps
 * one part of a named group open. Nothing of this is saved.
 */
export function drawParts(node: ReactNode, props: (key: string) => PartProps, place = 0): ReactNode {
  if (Array.isArray(node)) return node.map((child, index) => drawParts(child, props, index))
  if (!isValidElement<{ children?: ReactNode }>(node)) return node
  const { children } = node.props
  const drawn = Array.isArray(children)
    ? children.map((child, index) => drawParts(child, props, index))
    : isValidElement(children) ? [drawParts(children, props)] : []
  if (node.type === "details") return cloneElement(node, props(node.key ?? `.${place}`), ...drawn)
  return drawn.length ? cloneElement(node, undefined, ...drawn) : node
}
