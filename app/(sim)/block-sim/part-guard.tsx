"use client"

import { Component, useSyncExternalStore, type ReactNode } from "react"
import { useTranslations } from "next-intl"

const never = () => () => {}

/** Around one part of the owner: when it fails, only this part gives way to a neutral place. */
export function PartGuard({ children }: { children: ReactNode }) {
  // Nothing on the server: a part that fails there would take the whole page with it.
  const inBrowser = useSyncExternalStore(never, () => true, () => false)
  return <Boundary>{inBrowser && children}</Boundary>
}

function NoSample() {
  const t = useTranslations("blocks.parts")
  return (
    <span className="inline-block rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
      {t("noSample")}
    </span>
  )
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidUpdate(before: { children: ReactNode }) {
    // The block was drawn again with other content: give the part another try.
    if (this.state.failed && before.children !== this.props.children) this.setState({ failed: false })
  }
  render() {
    return this.state.failed ? <NoSample /> : this.props.children
  }
}
