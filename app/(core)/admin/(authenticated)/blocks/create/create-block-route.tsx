import type { ReactNode } from "react"

export function CreateBlockRoute({ children }: { children: ReactNode }) {
  return <div className="max-w-6xl space-y-6">{children}</div>
}
