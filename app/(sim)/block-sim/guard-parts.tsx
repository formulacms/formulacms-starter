import { cloneElement, isValidElement, type ReactNode } from "react"
import Link from "next/link"
import * as kit from "@/components/block-kit"
import { ContactFormClient } from "@/components/blocks/contact-form-client"
import { PartGuard } from "./part-guard"

const OWN = new Set<unknown>([Link, ContactFormClient, ...Object.values(kit)])

/** Gives every part of the owner in a drawn block a guard of its own, also a part inside another part. */
export function guardParts(node: ReactNode, place = 0): ReactNode {
  if (Array.isArray(node)) return node.map((child, index) => guardParts(child, index))
  if (!isValidElement<{ children?: ReactNode; asChild?: boolean }>(node)) return node
  const { children, asChild } = node.props
  // `asChild`: the part gives its own props to its child, so nothing may stand between the two.
  const inner = asChild ? []
    : Array.isArray(children) ? children.map((child, index) => guardParts(child, index))
    : isValidElement(children) ? [guardParts(children)] : []
  const drawn = inner.length ? cloneElement(node, undefined, ...inner) : node
  const isPart = typeof node.type === "function" || typeof node.type === "object"
  return isPart && !OWN.has(node.type) ? <PartGuard key={node.key ?? `.${place}`}>{drawn}</PartGuard> : drawn
}
