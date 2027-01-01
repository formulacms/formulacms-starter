import { isConsentLabel, textsOfInput, type FormInputs } from "./formInputs"

/** The label of a question with a usual name, for a page that has none for it. Each language that FormulaCMS has words for. */
const USUAL_LABELS: Readonly<Record<string, Readonly<Record<"name" | "email" | "phone" | "message", string>>>> = {
  en: { name: "Name", email: "Email", phone: "Phone", message: "Message" },
  fr: { name: "Nom", email: "E-mail", phone: "Téléphone", message: "Message" },
  es: { name: "Nombre", email: "Correo electrónico", phone: "Teléfono", message: "Mensaje" },
  it: { name: "Nome", email: "Email", phone: "Telefono", message: "Messaggio" },
  pt: { name: "Nome", email: "E-mail", phone: "Telefone", message: "Mensagem" },
  nl: { name: "Naam", email: "E-mail", phone: "Telefoon", message: "Bericht" },
  sv: { name: "Namn", email: "E-post", phone: "Telefon", message: "Meddelande" },
  pl: { name: "Imię i nazwisko", email: "E-mail", phone: "Telefon", message: "Wiadomość" },
  ru: { name: "Имя", email: "Эл. почта", phone: "Телефон", message: "Сообщение" },
  tr: { name: "Ad", email: "E-posta", phone: "Telefon", message: "Mesaj" },
  hi: { name: "नाम", email: "ईमेल", phone: "फ़ोन", message: "संदेश" },
  zh: { name: "姓名", email: "电子邮箱", phone: "电话", message: "留言" },
  ja: { name: "お名前", email: "メールアドレス", phone: "電話番号", message: "メッセージ" },
  ko: { name: "이름", email: "이메일", phone: "전화번호", message: "메시지" },
}

/** The usual label of a question in the language of its page. A language without words of FormulaCMS reads English. */
export const usualLabels = (locale = "en"): Readonly<Record<string, string>> => USUAL_LABELS[baseOf(locale)] ?? USUAL_LABELS.en!
const baseOf = (locale: string) => locale.toLowerCase().split("-")[0]!

type Samples = { readonly inputs?: FormInputs; readonly localizedSample?: Readonly<Record<string, Readonly<Record<string, string>>>> }

/** The sample words of a block in one language. "fr-CA" reads "fr", and its own words win where it has some. */
export function sampleWords({ localizedSample = {} }: Samples, locale: string): Readonly<Record<string, string>> {
  return { ...localizedSample[baseOf(locale)], ...localizedSample[locale.toLowerCase()] }
}

/** The button and the answer of a form, by their usual names. Without words nobody could send it, or know that it was sent. */
const ALWAYS_SAID = ["submitLabel", "thankYouMessage"]

/**
 * The texts of a form that a page does not have: the code got another question, or the page is from before its block had
 * questions. A text that is stored empty stays empty, because the site owner emptied it; only for visitors do the button
 * and the answer read their sample words then. Nobody agrees to words that the site owner did not see, so a consent gets none.
 */
export function withFormTexts(def: Samples, primary: Readonly<Record<string, unknown>>, stored: Readonly<Record<string, unknown>>, locale: string, isPublic: boolean): Record<string, unknown> {
  // As for the words of the public site, a language without words of FormulaCMS reads English.
  const words = sampleWords(def, USUAL_LABELS[baseOf(locale)] ? locale : "en"), usual = usualLabels(locale)
  const given: Record<string, unknown> = {}
  for (const [name, input] of Object.entries(def.inputs ?? {})) for (const text of textsOfInput(name, input)) {
    const word = words[text] ?? (text === `${name}Label` ? usual[name] : undefined)
    if (stored[text] === undefined && word && !isConsentLabel(input, name, text)) given[text] = word
  }
  for (const text of ALWAYS_SAID) if (words[text] && (stored[text] === undefined || (isPublic && !String(stored[text]).trim()))) given[text] = words[text]
  return { ...primary, ...given }
}
