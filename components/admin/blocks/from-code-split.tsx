import type { ReactNode } from "react"

export function FromCodeSplit({ form, preview }: { form: ReactNode; preview: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
      <div className="min-w-0 lg:col-span-1">{form}</div>
      <div className="min-w-0 lg:col-span-2">{preview}</div>
    </div>
  )
}
