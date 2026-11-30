"use client"

import { useActionState, useEffect, useId, useRef, useState, type ReactNode, type FormEvent } from "react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { HeadingSlot } from "@/components/block-kit/heading-slot"
import { submitContactAction, type ContactFormState } from "@/app/(public)/[locale]/_actions/contact"
import { CONTACT_FIELDS, CONTACT_LIMITS, CONTACT_REQUIREMENTS, contactRefusalText, contactFieldErrorText, contactErrorCountText,
  type ContactFieldKey, type ContactFormCopy } from "./contact"

const INITIAL_STATE: ContactFormState = { status: "idle" }
export type { ContactFormCopy } from "./contact"

// The server's refused fields (no-JavaScript POST, or input the browser
// accepts but Zod refuses); shown only when the client found none.
function serverInvalidFields(state: ContactFormState): ContactFieldKey[] {
  return state.status === "error" && state.kind === "validation" ? state.fields ?? [] : []
}

/** Engine-owned behavior: block copies keep the same validation and submit path. */
export function ContactFormClient({ locale, copy, slots, privacyNote, preview = false, headingLevel = 3, labelledBy, publicPath, blockKey, statusOnly = false }: {
  locale?: string
  copy: ContactFormCopy
  /**
   * The visitor-facing address of this page, computed on the server from the
   * route ("/contact", "/fr/contact"). Never usePathname(): a build-time
   * prerender has the internal /en/contact route (vercel/next.js#52700).
   */
  publicPath: string
  /** Persisted block occurrence ID, independent of locale defaults and render order. */
  blockKey: string
  slots?: Partial<Record<keyof ContactFormCopy, ReactNode>>
  privacyNote?: ReactNode
  preview?: boolean
  /** Keep receiving old public postbacks after Form is turned off. */
  statusOnly?: boolean
  headingLevel?: number
  labelledBy?: string
}) {
  const id = useId()
  const statusRef = useRef<HTMLDivElement>(null)
  // The permalink is React's documented no-JavaScript target: the server
  // renders action="<this page>" instead of an empty, invalid action="", and
  // keys the returned state "p" + permalink. The page that answers the POST
  // must ask for the same key, so the served copy and every later render use
  // this one server-computed address (react/react#27372).
  const [state, formAction, pending] = useActionState(submitContactAction, INITIAL_STATE, `${publicPath}#${blockKey}`)
  const [invalidFields, setInvalidFields] = useState<ContactFieldKey[]>([])
  const requirements = locale?.startsWith("fr") ? CONTACT_REQUIREMENTS.fr : CONTACT_REQUIREMENTS.en
  const refusal = invalidFields.length === 0 && state.status === "error" ? state : null
  const markedFields = invalidFields.length > 0 ? invalidFields : serverInvalidFields(state)
  const show = (key: keyof ContactFormCopy) => slots?.[key] ?? copy[key]
  useEffect(() => {
    if (pending) return
    const firstInvalid = statusOnly ? undefined : invalidFields[0] ?? serverInvalidFields(state)[0]
    if (firstInvalid) {
      document.getElementById(`${id}-${firstInvalid}`)?.focus()
      return
    }
    if (state.status === "error") statusRef.current?.focus()
    if (state.status === "success") statusRef.current?.querySelector<HTMLElement>("[data-contact-success]")?.focus()
  }, [state, invalidFields, pending, id, statusOnly])

  const status = <div ref={statusRef} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true"
      className={(statusOnly ? state.status === "error" : refusal || invalidFields.length > 0) ? "mx-gutter mt-stack text-body text-destructive" : undefined}>
      {!pending && (statusOnly ? state.status === "error" && show("unavailableError") : invalidFields.length > 0 ? contactErrorCountText(invalidFields.length, locale) : refusal && contactRefusalText(refusal, copy))}
      {!statusOnly && state.status === "success" && <CardHeader>
        <HeadingSlot level={headingLevel} tabIndex={-1} data-contact-success className="text-heading font-medium text-on-surface">{show("successTitle")}</HeadingSlot>
        <p className="text-body text-on-surface-muted">{show("successDescription")}</p>
      </CardHeader>}
    </div>

  // No card, controls or layout box: an idle receiver has zero visible height.
  if (statusOnly) return status

  return <Card>
    {status}
    {state.status !== "success" && <>
      <CardHeader>
        <HeadingSlot level={headingLevel} id={`${id}-title`} className="text-heading font-medium text-on-surface">{show("formTitle")}</HeadingSlot>
        <p id={`${id}-description`} className="text-body text-on-surface-muted">{show("formDescription")}</p>
      </CardHeader>
      <CardContent>
        <form action={formAction} noValidate aria-labelledby={copy.formTitle.trim() || !labelledBy ? `${id}-title` : labelledBy} aria-describedby={`${id}-description`}
          onSubmit={(event) => {
            if (preview || pending) { event.preventDefault(); return }
            const invalid: ContactFieldKey[] = []
            for (const field of CONTACT_FIELDS) {
              const input = event.currentTarget.elements.namedItem(field.name)
              if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) continue
              // Native min/max length excludes programmatically refilled values.
              // Validate trimmed defaults too, then use the Constraint Validation API.
              const value = input.value.trim()
              const tooShort = "minLength" in field && value.length < field.minLength
              input.setCustomValidity(tooShort || value.length > field.maxLength ? contactFieldErrorText(field.name, copy) : "")
              if (!input.checkValidity()) {
                invalid.push(field.name)
              }
            }
            setInvalidFields(invalid)
            if (invalid.length > 0) event.preventDefault()
          }}>
          <input type="hidden" name="form" value="contact" />
          <input type="hidden" name="sourcePath" value={publicPath} />
          <input type="hidden" name="sourceLocale" value={locale ?? ""} />
          <input type="text" name="x_f7k2" maxLength={CONTACT_LIMITS.honeypotMax} tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
          <div className="grid grid-cols-1 gap-gutter sm:grid-cols-2">
            {CONTACT_FIELDS.map((field) => {
              const fieldId = `${id}-${field.name}`
              const labelKey = `${field.name}Label` as const
              const placeholderKey = `${field.name}Placeholder` as const
              const errorKey = `${field.name}Error` as const
              const common = {
                id: fieldId, name: field.name, required: true,
                autoFocus: field.name === serverInvalidFields(state)[0],
                defaultValue: state.status === "error" ? state.values[field.name] : "",
                maxLength: field.maxLength,
                minLength: "minLength" in field ? field.minLength : undefined,
                "aria-invalid": markedFields.includes(field.name),
                // "required" is said once, in the label; only extra rules describe the field.
                "aria-describedby": [field.name === "message" && `${fieldId}-requirements`,
                  markedFields.includes(field.name) && `${fieldId}-error`].filter(Boolean).join(" ") || undefined,
                placeholder: preview ? undefined : copy[placeholderKey],
                className: "mt-stack w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm", readOnly: preview,
                onInput: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => event.currentTarget.setCustomValidity(""),
              }
              return <div key={field.name} className="sm:col-span-2">
                <label htmlFor={fieldId} className="text-sm font-medium">{show(labelKey)} ({requirements.required})</label>
                {field.name === "message" && <p id={`${fieldId}-requirements`} className="text-caption text-on-surface-muted">{requirements.message}</p>}
                <div className="relative">
                  {field.type === "textarea" ? <textarea {...common} rows={5} /> : <input {...common} type={field.type} autoComplete={field.autoComplete} />}
                  {preview && <div className="absolute inset-x-3 top-2 text-body text-on-surface-muted">{show(placeholderKey)}</div>}
                </div>
                {markedFields.includes(field.name) && <p id={`${fieldId}-error`} className="mt-stack text-caption text-destructive">{slots?.[errorKey] ?? contactFieldErrorText(field.name, copy)}</p>}
              </div>
            })}
          </div>
          <button type={preview ? "button" : "submit"} className="mt-stack inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-2.5 text-sm font-medium text-primary-foreground shadow-xs outline-none hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50" disabled={pending} aria-busy={pending}>
            {pending ? show("submittingLabel") : show("submitLabel")}
          </button>
          {privacyNote && <div className="mt-stack text-caption text-on-surface-muted">{privacyNote}</div>}
        </form>
      </CardContent>
    </>}
  </Card>
}
