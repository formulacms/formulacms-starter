"use client"

import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { RichTextEditor } from "../../rich-text-editor"

const titleContract = resolveFieldContract("title")

/** The stored Heading form: one heading root, as the preview and Save expect. */
export function toPageHeading(value: string): string {
  return toFieldShape(titleContract, value).value
}

/** The page uses the same title-contract editor as descriptor title fields. */
export function HeadingInput({
  id = "page-title",
  label,
  labelHidden = false,
  onChange,
  ...props
}: {
  id?: string
  value: string
  label: string
  /** The host already shows a visible label for this control. */
  labelHidden?: boolean
  locale?: string
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  onChange(value: string): void
}) {
  return (
    <div className="space-y-1">
      {!labelHidden && (
        <div className="text-xs font-medium text-muted-foreground">
          {label} <span aria-hidden>*</span>
        </div>
      )}
      <RichTextEditor
        id={id}
        {...props}
        label={label}
        profile="inline"
        contract="title"
        variant="pageHeading"
        onChange={(json) => onChange(toPageHeading(json))}
      />
    </div>
  )
}
