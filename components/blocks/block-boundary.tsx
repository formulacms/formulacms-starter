"use client"

import { Component, createElement, useSyncExternalStore, type ComponentType, type ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"
import { drawnBy, placeParts, reportBlockFault, type BlockName } from "@/lib/blocks/block-parts"

/** Around one block: when it fails in the browser, `failed` stands in its place. Other `content` draws the block again. */
export class BlockBoundary extends Component<
  { failed?: ReactNode; content?: unknown; children: ReactNode }, { fault: boolean }
> {
  state = { fault: false }
  static getDerivedStateFromError(error: unknown) {
    unstable_rethrow(error)
    return { fault: true }
  }
  componentDidUpdate(before: { content?: unknown }) {
    if (this.state.fault && before.content !== this.props.content) this.setState({ fault: false })
  }
  render() {
    return this.state.fault ? this.props.failed : this.props.children
  }
}

type Place = { part: unknown; props: object; name: BlockName }

/** Calls the part here, where a fault can be caught, and does the same with each part that it draws. */
function PartOnServer({ part, props, name, failed = null }: Place & { failed?: ReactNode }) {
  "use no memo"
  try {
    return placeParts(drawnBy(part)!(props) as ReactNode, ({ type, props }) =>
      drawnBy(type) ? <PartOnServer part={type} props={props} name={name} /> : createElement(type, props))
  } catch (error) {
    reportBlockFault(name, error, true)
    return failed
  }
}

const never = () => () => {}

/**
 * A client part of the site owner. When it fails on the server, an empty mark stands in its place and the browser draws
 * the part. There is no `<Suspense>` here: Next.js stops a build at a fault inside one, and on a page of more than
 * 12.8 KB a visitor without JavaScript does not see what is in it (facebook/react#35460).
 */
export function PartPlace({ id, part, props, name }: Place & { id: string }) {
  const failedOnServer = useSyncExternalStore(never, () => false,
    () => typeof window !== "undefined" && document.getElementById(id) !== null)
  const mark = <template id={id} />
  if (failedOnServer) return mark
  return typeof window === "undefined" && drawnBy(part)
    ? <PartOnServer part={part} props={props} name={name} failed={mark} />
    : createElement(part as ComponentType<object>, props)
}
