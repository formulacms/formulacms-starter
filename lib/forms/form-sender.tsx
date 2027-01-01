"use client"

import { createContext, Fragment, startTransition, use, useActionState, useEffect, useRef, useState, type ChangeEvent, type ComponentProps, type FormEvent, type MouseEvent, type ReactNode } from "react"
import { sendFormAction } from "@/app/(public)/[locale]/_actions/form"
import { VisitorPageContext } from "@/components/public/presentation-locale"
import { isTick, TICKED, type FormQuestion } from "@/convex/lib/blocks/formInputs"
import { cn } from "@/lib/utils"
import { answersIn, checkAnswers, OWN_FIELDS, problemsOf, readMarks, TRAP, writeMarks, type AnswerProblems, type FormRefusal, type FormState } from "./answers"
import { drawInput, type DrawnInput } from "./form-input"
import { problemText, refusalText, type FormWords } from "./form-words"

const IDLE: FormState = { status: "idle" }
// The words stand on the colors of the site, because the color behind the form is the site owner's.
const ON_PAPER = "bg-background text-foreground"

/**
 * When the call itself fails (no connection, or a deployment after this page was opened), React would take the form away
 * with the answers in it. The server gets the action as it is: its address makes the form work without JavaScript.
 */
const send: typeof sendFormAction = typeof window === "undefined" ? sendFormAction : (state, data) =>
  sendFormAction(state, data).catch((): FormState => ({ status: "refused", refusal: { kind: "network" }, values: Object.fromEntries(answersIn(data)), marks: String(data.get(OWN_FIELDS.marks) ?? "") }))

/** What is wrong with each answer, and the answers of a page that came back without JavaScript. `sending`: they are on their way, so they stay as they are.
 * `sentences`: the mark of each consent. */
const Answers = createContext<{ problems: Record<string, string>; values: Record<string, readonly string[]>; sending: boolean; sentences: Record<string, string> }>({ problems: {}, values: {}, sending: false, sentences: {} })

/** The form of a block on a public page. Only the classes of the site owner give it its look. */
export function FormSender({ id, address, formId, pageId, menuItem, locale, questions, words, name, className, children, ...stampProps }: {
  /** The identifier of the block: a page that comes back without JavaScript shows this place. */
  id: string
  /** The address of this page with the identifier. React finds the result of a send without JavaScript by it (react/react#27372). */
  address: string
  formId: string
  /** Where the block stands: a page, or an item of the main menu. */
  pageId?: string
  menuItem?: string
  locale: string
  questions: FormQuestion[]
  words: FormWords
  /** What names the form. */
  name?: Pick<ComponentProps<"form">, "aria-label" | "aria-labelledby">
  className?: string
  children?: ReactNode
}) {
  // The menu is drawn once for all pages, so only the browser knows on which page the visitor is.
  const visitorPage = use(VisitorPageContext)
  const [state, formAction, pending] = useActionState(send, IDLE, visitorPage ? `${visitorPage}#${id}` : address)
  // What this browser found since the last answer of the server.
  const [own, setOwn] = useState<{ since: FormState; refusal: FormRefusal | null }>()
  const key = useRef<string>(undefined), toShow = useRef(false)
  const refusal = own?.since === state ? own.refusal : state.status === "refused" ? state.refusal : null
  const problems = problemsOf(refusal)
  const wrong = questions.filter(({ name }) => problems[name])
  const text = refusal && refusalText(refusal, words, locale)
  const sentences = Object.fromEntries(questions.flatMap(({ name, kind, mark }) => kind === "consent" ? [[name, mark]] : []))
  // A tick at a sentence that the visitor did not read is no consent.
  const read = state.status === "refused" ? readMarks(state.marks) : undefined
  const values = state.status === "refused" ? Object.fromEntries(Object.entries(state.values).filter(([name]) => !sentences[name] || sentences[name] === read!.get(name))) : {}

  useEffect(() => { if (state !== IDLE) toShow.current = true }, [state])
  useEffect(() => {
    if (pending || !toShow.current) return
    toShow.current = false
    const form = document.getElementById(id)
    form?.querySelector<HTMLElement>("[data-form-note]")?.focus()
    if (!text) form?.querySelector<HTMLElement>("[aria-invalid=true]:not([role]),[aria-invalid=true] input,[data-form-wrong] input")?.focus()
  }, [refusal, state, pending, id, text])

  /** What is wrong in the form as it stands. For a number or a date that the browser cannot read, its data holds nothing. */
  function faultOf(form: HTMLFormElement): FormRefusal | null {
    const found = checkAnswers(questions, answersIn(new FormData(form))).refusal ?? null
    const unread: AnswerProblems = Object.fromEntries(questions.flatMap(({ name, kind }) =>
      (kind === "number" || kind === "date") && form.querySelector<HTMLInputElement>(`input[name=${name}]`)?.validity.badInput ? [[name, kind]] : []))
    return Object.keys(unread).length ? { kind: "answers", problems: { ...problemsOf(found), ...unread } } : found
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    // React empties a form that it sends itself, also after a refusal (react/react#29034), so the form is sent by hand.
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget), found = faultOf(event.currentTarget)
    setOwn({ since: state, refusal: found })
    if (found) { toShow.current = true; return }
    // One for each opened form: the same answers that are sent twice are stored once.
    key.current ??= Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(36)).join("-")
    data.set(OWN_FIELDS.key, key.current)
    startTransition(() => formAction(data))
  }

  /** The message of an answer goes as soon as the answer is right. */
  function corrected(event: FormEvent<HTMLFormElement>) {
    const { name } = event.target as HTMLInputElement
    if (!refusal || !("problems" in refusal) || !refusal.problems[name]) return
    const still = problemsOf(faultOf(event.currentTarget))[name]
    const others = Object.entries(refusal.problems).filter(([other]) => other !== name)
    setOwn({ since: state, refusal: { ...refusal, problems: Object.fromEntries(still ? [...others, [name, still]] : others) } })
  }

  // In the place of the form, with its classes.
  if (state.status === "sent") return <div id={id} className={className} {...stampProps}><FormNote>{words.sent}</FormNote></div>

  const hidden = { form: formId, ...(menuItem ? { menu: menuItem } : { page: pageId }), block: id, locale, marks: writeMarks(questions) }
  // No `aria-busy`: a screen reader would not say the status in it.
  // The browser checks the inputs itself until this script runs: only it knows that it cannot read a number or a date.
  return <form id={id} action={formAction} ref={(form) => { if (form) form.noValidate = true }} onSubmit={submit} onInput={corrected}
    className={cn(className, pending && "cursor-progress opacity-60")} {...stampProps} {...name}>
    {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={OWN_FIELDS[name as keyof typeof hidden]} value={value} />)}
    {/* A textarea: with a second <input> of one line, Enter would not send a form that has one input and no button. */}
    <textarea name={TRAP} tabIndex={-1} autoComplete="off" className="sr-only" aria-hidden="true" />
    <span role="status" className="sr-only">{pending && words.sending}</span>
    {!pending && text && <FormNote refused>{text}</FormNote>}
    <Answers value={{
      problems: Object.fromEntries(wrong.map((question) => [question.name, problemText(problems[question.name]!, question, words, locale)])),
      values, sentences, sending: pending,
    }}>{children}</Answers>
  </form>
}

function FormNote({ refused, children }: { refused?: boolean; children: ReactNode }) {
  return <p tabIndex={-1} data-form-note="" data-form-says=""
    className={cn("col-span-full w-full shrink-0 rounded-md not-last:mb-4 border p-4 text-base outline-none", ON_PAPER, refused ? "border-destructive" : "border-border")}>{children}</p>
}

/** What stands at an input after a refusal: its marks, and the sentence under it. */
function useProblem({ id, name, described, isBox }: { id: string; name: string; described?: string; isBox?: boolean }) {
  const problem = use(Answers).problems[name], note = `${id}-problem`
  return {
    problem,
    marks: { "aria-invalid": problem ? true : undefined, "aria-describedby": [described, problem && note].filter(Boolean).join(" ") || undefined },
    // A width, and no `basis-full`: in a column with a height of its own that is the whole height, and the words would stand beside the input.
    sentence: problem && <span data-form-says="" className={`${isBox ? "col-span-full " : ""}mt-1 block w-full text-sm`}><span id={note} className="block w-fit rounded bg-background px-2 py-1">{problem}</span></span>,
  }
}

/** What is wrong with a tick box, below the box and its words: a part of its own, because the words stand beside the box. */
export function FormProblem(own: { id: string; name: string }) {
  return useProblem({ ...own, isBox: true }).sentence
}

/** One input of the form around it: the input of the block, with the answer that came back and with what is wrong with it. */
export function FormField({ "aria-describedby": described, ...own }: DrawnInput) {
  const { problem, marks, sentence } = useProblem({ ...own, described })
  const { values, sending, sentences } = use(Answers), list = useRef<HTMLSelectElement>(null), chosen = useRef("")
  useEffect(() => { if (sending && list.current) chosen.current = list.current.value }, [sending])
  // `disabled` would take the focus away. A list knows no `readOnly`, so it goes back to the answer that is on its way.
  const lock = isTick(own.kind) ? heldTick(sending) : own.kind === "choice" ? { ref: list, "aria-disabled": sending || undefined, onChange: (event: ChangeEvent<HTMLSelectElement>) => { if (sending) event.currentTarget.value = chosen.current } } : { readOnly: sending }
  // The rule in app/globals.css marks a wrong answer. Only an important border of the input would win over it.
  const className = problem ? own.className?.split(" ").filter((name) => !/border.*!$|(?:^|:)!.*border/.test(name)).join(" ") : own.className
  const given = values[own.name], came = isTick(own.kind) ? { defaultChecked: given?.includes(TICKED) } : { defaultValue: given?.[0] }
  // Another sentence draws another box, and that one is empty.
  return <><Fragment key={sentences[own.name]}>{drawInput({ ...own, ...marks, ...lock, className, ...came })}</Fragment>{!isTick(own.kind) && sentence}</>
}
/** A browser takes the choice back when the click is refused, also that of an arrow key. */
const heldTick = (sending: boolean) => ({ "aria-disabled": sending || undefined, onClick: (event: MouseEvent) => { if (sending) event.preventDefault() } })

/** The buttons or the boxes of one question. What is wrong with the answer stands under all of them. */
export function FormOptions({ name, "aria-describedby": described, ...own }: { id: string; name: string } & ComponentProps<"div">) {
  const { marks: { "aria-invalid": isWrong, ...marks }, sentence } = useProblem({ id: own.id, name, described })
  // Only radio buttons can be wrong together: https://www.w3.org/TR/wai-aria-1.2/#aria-invalid
  return <><div {...own} {...marks} {...(own.role === "radiogroup" ? { "aria-invalid": isWrong } : { "data-form-wrong": isWrong && "" })} />{sentence}</>
}

/** One radio button or one box. */
export function FormOption(own: ComponentProps<"input"> & { name: string }) {
  const { values, sending } = use(Answers)
  return <input {...own} defaultChecked={values[own.name]?.includes(String(own.value))} {...heldTick(sending)} />
}

/** While the Form module is off, the block is not on the page. A visitor who sent from an older page without JavaScript still reads what happened. */
export function FormResult({ address, words }: { address: string; words: FormWords }) {
  const [state] = useActionState(send, IDLE, address)
  return state.status === "idle" ? null
    : <div className="mx-auto max-w-prose-content p-6"><FormNote refused={state.status === "refused"}>{state.status === "sent" ? words.sent : words.unavailable}</FormNote></div>
}
