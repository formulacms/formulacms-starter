import { group, text } from "@/convex/lib/blocks/primitives"

/** The module id that the definition of a form block names in `requiresModule`. */
export const FORM_MODULE = "form"

/** The two texts of a form block that the Forms module prints for it. */
export const CONTACT_TEXTS = group({
  submitLabel: text().optional(),
  thankYouMessage: text().optional(),
})
/** Printed only after a message is sent. */
export const CONTACT_AFTER_SEND = "primary.thankYouMessage"
export const CONTACT_TEXT_PATHS = ["primary.submitLabel", CONTACT_AFTER_SEND] as const

/** All that the Forms module reads of the block that shows its form. */
export type ContactBlock = {
  id: string
  type: string
  primary: { heading?: string; submitLabel?: string; thankYouMessage?: string }
}

export function needsForms(definition: { requiresModule?: string } | undefined): boolean {
  return definition?.requiresModule === FORM_MODULE
}

/** A form with the fixed inputs of the Contact Form. A block that names its own `inputs` is none. */
export const isContactBlock = (definition: { requiresModule?: string; inputs?: unknown } | undefined) =>
  needsForms(definition) && !definition?.inputs
