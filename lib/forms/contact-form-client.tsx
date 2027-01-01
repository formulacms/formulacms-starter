"use client"

import { useActionState, useContext, useEffect, useId, useRef, useState, type ReactNode, type FormEvent } from "react"
import { VisitorPageContext } from "@/components/public/presentation-locale"
import { buttonVariants, Card, CardContent, CardHeader } from "@/lib/site/parts.generated"
import { cn } from "@/lib/utils"
import { submitContactAction, type ContactFormState } from "@/app/(public)/[locale]/_actions/contact"
import { CONTACT_FIELDS, CONTACT_LIMITS, contactPayloadSchema, contactRefusalText, contactFieldErrorText, contactErrorCountText,
  type ContactFieldKey, type ContactFormCopy, type ContactValues } from "./contact"

const INITIAL_STATE: ContactFormState = { status: "idle" }
export type { ContactFormCopy } from "./contact"

/**
 * When the call itself fails (no connection, or a deployment after this page was opened), React would take the form away
 * with the text in it. The server gets the action as it is: its address makes the form work without JavaScript.
 */
const sendContact: typeof submitContactAction = typeof window === "undefined" ? submitContactAction : (state, formData) =>
  submitContactAction(state, formData).catch(() =>
    ({ status: "error", kind: "network", message: "", values: Object.fromEntries(formData) as ContactValues }))

// The server's refused fields (no-JavaScript POST, or input the browser
// accepts but Zod refuses); shown only when the client found none.
function serverInvalidFields(state: ContactFormState): ContactFieldKey[] {
  return state.status === "error" && state.kind === "validation" ? state.fields ?? [] : []
}

/** Engine-owned behavior: block copies keep the same validation and submit path. */
export function ContactFormClient({ locale, copy, slots, thankYouMessage, heading, preview = false, labelledBy, publicPath, blockKey, statusOnly = false }: {
  locale?: string
  copy: ContactFormCopy
  /**
   * The visitor-facing address of this page, computed on the server from the
   * route ("/contact", "/fr/contact"). Never usePathname(): a build-time
   * prerender has the internal /en/contact route (vercel/next.js#52700).
   * In the menu, which has no page of its own, VisitorPageContext names the page.
   */
  publicPath: string
  /** Persisted block occurrence ID, independent of locale defaults and render order. */
  blockKey: string
  slots?: { submitLabel?: ReactNode; thankYouMessage?: ReactNode }
  thankYouMessage: string
  heading?: ReactNode
  preview?: boolean
  /** Keep receiving old public postbacks after Form is turned off. */
  statusOnly?: boolean
  labelledBy?: string
}) {
  const id = useId()
  const visitorPage = useContext(VisitorPageContext)
  const statusRef = useRef<HTMLDivElement>(null)
  // The permalink is React's documented no-JavaScript target: the server
  // renders action="<this page>" instead of an empty, invalid action="", and
  // keys the returned state "p" + permalink. The page that answers the POST
  // must ask for the same key, so the served copy and every later render use
  // this one server-computed address (react/react#27372).
  const [state, formAction, pending] = useActionState(sendContact, INITIAL_STATE, `${publicPath}#${blockKey}`)
  const [invalidFields, setInvalidFields] = useState<ContactFieldKey[]>([])
  const [corrections, setCorrections] = useState<{ state: ContactFormState; send: ContactFieldKey[]; fields: Partial<Record<ContactFieldKey, boolean>> } | null>(null)
  const watchedFields = useRef(new Set<ContactFieldKey>())
  const originalFields = invalidFields.length > 0 ? invalidFields : serverInvalidFields(state)
  const currentCorrections = corrections?.state === state && corrections.send === invalidFields ? corrections.fields : {}
  const markedFields = CONTACT_FIELDS.map((field) => field.name).filter((field) => currentCorrections[field] ?? originalFields.includes(field))
  const refusal = invalidFields.length === 0 && state.status === "error" &&
    !(state.kind === "validation" && serverInvalidFields(state).length > 0 && corrections?.state === state && corrections.send === invalidFields) ? state : null
  const show = (key: Exclude<keyof ContactFormCopy, "errorCount" | "throttledError">) => key === "submitLabel" ? slots?.submitLabel ?? copy[key] : copy[key]
  useEffect(() => {
    if (state.status === "success") watchedFields.current.clear()
    else serverInvalidFields(state).forEach((field) => watchedFields.current.add(field))
    if (pending) return
    if (!statusOnly && (invalidFields.length > 0 || serverInvalidFields(state).length > 0)) {
      statusRef.current?.focus()
      return
    }
    if (state.status === "error") statusRef.current?.focus()
    if (state.status === "success") statusRef.current?.querySelector<HTMLElement>("[data-contact-success]")?.focus()
  }, [state, invalidFields, pending, statusOnly])

  const status = <div ref={statusRef} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true"
      className={(statusOnly ? state.status === "error" : refusal || markedFields.length > 0) ? "mx-6 mt-stack text-body text-destructive" : undefined}>
      {!pending && (statusOnly ? state.status === "error" && copy.unavailableError : markedFields.length > 0 ? <>
        {contactErrorCountText(markedFields.length, locale, copy)}
        <ul>{markedFields.map((field) => <li key={field}><a href={`#${id}-${field}`}>{copy[`${field}Label`]}</a></li>)}</ul>
      </> : refusal && contactRefusalText(refusal, locale, copy))}
      {state.status === "success" && (statusOnly
        ? <p tabIndex={-1} data-contact-success>{slots?.thankYouMessage ?? thankYouMessage}</p>
        : <CardHeader><p tabIndex={-1} data-contact-success>{slots?.thankYouMessage ?? thankYouMessage}</p></CardHeader>)}
    </div>

  // Only a postback result owns markup; an idle receiver renders nothing.
  if (statusOnly) return state.status === "idle" ? null : status

  return <>
    {heading}
    <div className="mt-section w-full max-w-prose-content"><Card>
    {status}
    {state.status !== "success" && <>
      <CardContent>
        <form action={formAction} noValidate aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : copy.formTitle}
          onSubmit={(event) => {
            if (preview || pending) { event.preventDefault(); return }
            const invalid: ContactFieldKey[] = []
            originalFields.forEach((field) => watchedFields.current.add(field))
            for (const field of CONTACT_FIELDS) {
              const input = event.currentTarget.elements.namedItem(field.name)
              if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) continue
              // Native min/max length excludes programmatically refilled values.
              // Validate trimmed defaults too, then use the Constraint Validation API.
              const value = input.value.trim()
              const tooShort = "minLength" in field && value.length < field.minLength
              input.setCustomValidity(tooShort || value.length > field.maxLength ? contactFieldErrorText(field.name, copy) : "")
              const watchedInvalid = watchedFields.current.has(field.name) &&
                !contactPayloadSchema.shape[field.name].safeParse(input.value).success
              const unresolvedRefusal = serverInvalidFields(state).includes(field.name) && markedFields.includes(field.name)
              if (!input.checkValidity() || watchedInvalid || unresolvedRefusal) {
                invalid.push(field.name)
              }
            }
            invalid.forEach((field) => watchedFields.current.add(field))
            setInvalidFields(invalid)
            // Preserve watched fields across failed Sends and retire stale server errors.
            setCorrections({ state, send: invalid, fields: Object.fromEntries([...watchedFields.current].map((field) => [field, invalid.includes(field)])) })
            if (invalid.length > 0) event.preventDefault()
          }}>
          <input type="hidden" name="form" value="contact" />
          <input type="hidden" name="sourcePath" value={visitorPage ?? publicPath} />
          <input type="hidden" name="sourceLocale" value={locale ?? ""} />
          <input type="text" name="x_f7k2" maxLength={CONTACT_LIMITS.honeypotMax} tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
          <div className="grid grid-cols-1 gap-6">
            {CONTACT_FIELDS.map((field) => {
              const fieldId = `${id}-${field.name}`
              const labelKey = `${field.name}Label` as const
              const placeholderKey = `${field.name}Placeholder` as const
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
                onInput: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                  event.currentTarget.setCustomValidity("")
                  if (!watchedFields.current.has(field.name) && !originalFields.includes(field.name)) return
                  const invalid = !contactPayloadSchema.shape[field.name].safeParse(event.currentTarget.value).success
                  if (invalid && !markedFields.includes(field.name)) return
                  setCorrections({ state, send: invalidFields, fields: { ...currentCorrections, [field.name]: invalid } })
                },
                onBlur: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                  if (!watchedFields.current.has(field.name) && !originalFields.includes(field.name)) return
                  const invalid = !contactPayloadSchema.shape[field.name].safeParse(event.currentTarget.value).success
                  setCorrections({ state, send: invalidFields, fields: { ...currentCorrections, [field.name]: invalid } })
                },
              }
              return <div key={field.name} >
                <label htmlFor={fieldId} className="text-sm font-medium">{show(labelKey)} ({copy.required})</label>
                {field.name === "message" && <p id={`${fieldId}-requirements`} className="text-caption text-on-surface-muted">{copy.messageRequirement}</p>}
                <div className="relative">
                  {field.type === "textarea" ? <textarea {...common} rows={5} /> : <input {...common} type={field.type} autoComplete={field.autoComplete} />}
                  {preview && <div className="absolute inset-x-3 top-2 text-body text-on-surface-muted">{show(placeholderKey)}</div>}
                </div>
                {markedFields.includes(field.name) && <p id={`${fieldId}-error`} className="mt-stack text-caption text-destructive">{contactFieldErrorText(field.name, copy)}</p>}
              </div>
            })}
          </div>
          <button type={preview ? "button" : "submit"} className={cn(buttonVariants(), "mt-stack w-full border-0 shadow-xs transition-none select-auto whitespace-normal focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-0 disabled:pointer-events-auto")} disabled={pending} aria-busy={pending}>
            {pending ? show("submittingLabel") : show("submitLabel")}
          </button>
        </form>
      </CardContent>
    </>}
  </Card></div>
  </>
}
