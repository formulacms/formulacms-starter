import type { ComponentProps } from "react"
import { isTick, TICKED, type FormQuestion } from "@/convex/lib/blocks/formInputs"

const TYPES = { text: "text", email: "email", phone: "tel", number: "number", date: "date" } as const

export type DrawnInput = {
  /** A multiple choice is no input: each of its boxes is one. */
  kind: Exclude<FormQuestion["kind"], "multipleChoice">
  /** The height of a long text, in lines. */
  rows?: number
  /** The lines of a list. `empty`: it starts with a line that is no answer, and the placeholder is its words. */
  choices?: FormQuestion["choices"]
  empty?: boolean
  id: string
  name: string
} & Pick<ComponentProps<"input">, "className" | "required" | "minLength" | "maxLength" | "min" | "max" | "step" | "autoComplete" | "placeholder" | "defaultValue" | "defaultChecked" | "onClick" | "aria-describedby" | "aria-invalid" | "readOnly"> & Pick<ComponentProps<"select">, "ref" | "onChange" | "aria-disabled">

/** One input as the browser draws it. A preview and the page of a visitor draw the same. */
export function drawInput({ kind, rows, choices, empty, ref, onChange, "aria-disabled": off, ...own }: DrawnInput) {
  if (kind === "longText") return <textarea {...(own as ComponentProps<"textarea">)} rows={rows} />
  if (isTick(kind)) return <input {...own} type="checkbox" value={TICKED} aria-disabled={off} />
  if (kind !== "choice") return <input {...own} type={TYPES[kind]} />
  // The rest goes along, also the marks of the Block editor. The rules of typed answers never come with a choice.
  const { placeholder, ...list } = own
  return <select {...(list as ComponentProps<"select">)} ref={ref} onChange={onChange} aria-disabled={off}>
    {empty && <option value="">{placeholder}</option>}
    {choices?.map(({ value, text }) => <option key={value} value={value}>{text}</option>)}
  </select>
}
