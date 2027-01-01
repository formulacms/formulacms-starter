import { v, type Infer } from "convex/values"
import { inputTexts, type FormInputs } from "./formInputs"
import { group, text, richText } from "./primitives"
import { buildPMDocForContract } from "../richtext/build"
import type { BlockCoverageException } from "./identity"

const headingField = {
  contract: "title",
  heading: { role: "blockTitle" },
  placeholder: "Get in touch",
} as const
/** The inputs of the form. The label, the help and the placeholder of each one are texts of the page. */
const inputs = {
  name: { kind: "text", required: true, maxLength: 120, autocomplete: "name" },
  email: { kind: "email", required: true, autocomplete: "email" },
  message: { kind: "longText", required: true, minLength: 10, maxLength: 5000 },
} as const satisfies FormInputs

const primary = group({
  heading: richText(headingField),
  ...inputTexts(inputs),
  submitLabel: text({
    ownerOnly: true,
    placeholder: "Send message",
  }).optional(),
  thankYouMessage: text({
    placeholder: "Thank you for your message. We’ll get back to you soon.",
  }).optional(),
})

const titleDoc = (text: string) =>
  JSON.stringify(buildPMDocForContract(text, headingField))

/** The words of a new block. A page in English from before it had questions reads them too. */
const englishSample = {
  heading: titleDoc("Get in touch"),
  submitLabel: "Send message",
  thankYouMessage:
    "Thank you for your message. We’ll get back to you soon.",
  nameLabel: "Full name (required)",
  namePlaceholder: "Your full name",
  emailLabel: "Email (required)",
  emailPlaceholder: "you@example.com",
  messageLabel: "Message (required)",
  messageHelp: "at least 10 characters",
  messagePlaceholder: "How can we help?",
}

/** A section heading over a form. A page that has no words for a question yet shows those of its language below. */
export const contactFormDef = {
  type: "contact-form" as const,
  requiresModule: "form",
  // The answers of the visitors stand under this identifier, so it never changes.
  formId: "contact",
  inputs,
  localizedSample: {
    en: englishSample,
    fr: {
      heading: titleDoc("Contactez-nous"),
      submitLabel: "Envoyer le message",
      thankYouMessage:
        "Merci pour votre message. Nous vous répondrons bientôt.",
      nameLabel: "Nom complet (obligatoire)",
      namePlaceholder: "Votre nom complet",
      emailLabel: "E-mail (obligatoire)",
      emailPlaceholder: "vous@exemple.com",
      messageLabel: "Message (obligatoire)",
      messageHelp: "au moins 10 caractères",
      messagePlaceholder: "Comment pouvons-nous vous aider ?",
    },
    es: {
      heading: titleDoc("Ponte en contacto"),
      submitLabel: "Enviar mensaje",
      thankYouMessage: "Gracias por tu mensaje. Te responderemos pronto.",
      nameLabel: "Nombre completo (obligatorio)",
      namePlaceholder: "Tu nombre completo",
      emailLabel: "Correo electrónico (obligatorio)",
      emailPlaceholder: "tu@ejemplo.com",
      messageLabel: "Mensaje (obligatorio)",
      messageHelp: "al menos 10 caracteres",
      messagePlaceholder: "¿Cómo podemos ayudarte?",
    },
    it: {
      heading: titleDoc("Contattaci"),
      submitLabel: "Invia messaggio",
      thankYouMessage: "Grazie per il tuo messaggio. Ti risponderemo presto.",
      nameLabel: "Nome completo (obbligatorio)",
      namePlaceholder: "Il tuo nome completo",
      emailLabel: "Email (obbligatorio)",
      emailPlaceholder: "tu@esempio.com",
      messageLabel: "Messaggio (obbligatorio)",
      messageHelp: "almeno 10 caratteri",
      messagePlaceholder: "Come possiamo aiutarti?",
    },
    pt: {
      heading: titleDoc("Entre em contato"),
      submitLabel: "Enviar mensagem",
      thankYouMessage: "Obrigado pela sua mensagem. Responderemos em breve.",
      nameLabel: "Nome completo (obrigatório)",
      namePlaceholder: "O seu nome completo",
      emailLabel: "Email (obrigatório)",
      emailPlaceholder: "voce@exemplo.com",
      messageLabel: "Mensagem (obrigatório)",
      messageHelp: "pelo menos 10 caracteres",
      messagePlaceholder: "Como podemos ajudar?",
    },
    nl: {
      heading: titleDoc("Neem contact op"),
      submitLabel: "Bericht verzenden",
      thankYouMessage:
        "Bedankt voor je bericht. We nemen binnenkort contact met je op.",
      nameLabel: "Volledige naam (verplicht)",
      namePlaceholder: "Uw volledige naam",
      emailLabel: "E-mail (verplicht)",
      emailPlaceholder: "u@voorbeeld.nl",
      messageLabel: "Bericht (verplicht)",
      messageHelp: "minimaal 10 tekens",
      messagePlaceholder: "Hoe kunnen we helpen?",
    },
    sv: {
      heading: titleDoc("Kontakta oss"),
      submitLabel: "Skicka meddelande",
      thankYouMessage: "Tack för ditt meddelande. Vi återkommer snart.",
      nameLabel: "Fullständigt namn (obligatoriskt)",
      namePlaceholder: "Ditt fullständiga namn",
      emailLabel: "E-post (obligatoriskt)",
      emailPlaceholder: "du@exempel.se",
      messageLabel: "Meddelande (obligatoriskt)",
      messageHelp: "minst 10 tecken",
      messagePlaceholder: "Hur kan vi hjälpa dig?",
    },
    pl: {
      heading: titleDoc("Skontaktuj się z nami"),
      submitLabel: "Wyślij wiadomość",
      thankYouMessage: "Dziękujemy za wiadomość. Wkrótce odpowiemy.",
      nameLabel: "Imię i nazwisko (wymagane)",
      namePlaceholder: "Twoje imię i nazwisko",
      emailLabel: "E-mail (wymagane)",
      emailPlaceholder: "ty@przyklad.pl",
      messageLabel: "Wiadomość (wymagane)",
      messageHelp: "co najmniej 10 znaków",
      messagePlaceholder: "Jak możemy pomóc?",
    },
    ru: {
      heading: titleDoc("Свяжитесь с нами"),
      submitLabel: "Отправить сообщение",
      thankYouMessage: "Спасибо за ваше сообщение. Мы скоро вам ответим.",
      nameLabel: "Имя и фамилия (обязательно)",
      namePlaceholder: "Ваши имя и фамилия",
      emailLabel: "Электронная почта (обязательно)",
      emailPlaceholder: "vy@example.com",
      messageLabel: "Сообщение (обязательно)",
      messageHelp: "не менее 10 символов",
      messagePlaceholder: "Чем мы можем помочь?",
    },
    tr: {
      heading: titleDoc("Bizimle iletişime geçin"),
      submitLabel: "Mesaj gönder",
      thankYouMessage:
        "Mesajınız için teşekkür ederiz. En kısa sürede size dönüş yapacağız.",
      nameLabel: "Ad soyad (zorunlu)",
      namePlaceholder: "Adınız ve soyadınız",
      emailLabel: "E-posta (zorunlu)",
      emailPlaceholder: "siz@ornek.com",
      messageLabel: "Mesaj (zorunlu)",
      messageHelp: "en az 10 karakter",
      messagePlaceholder: "Nasıl yardımcı olabiliriz?",
    },
    hi: {
      heading: titleDoc("हमसे संपर्क करें"),
      submitLabel: "संदेश भेजें",
      thankYouMessage: "आपके संदेश के लिए धन्यवाद। हम जल्द ही आपसे संपर्क करेंगे।",
      nameLabel: "पूरा नाम (आवश्यक)",
      namePlaceholder: "आपका पूरा नाम",
      emailLabel: "ईमेल (आवश्यक)",
      emailPlaceholder: "aap@example.com",
      messageLabel: "संदेश (आवश्यक)",
      messageHelp: "कम से कम 10 अक्षर",
      messagePlaceholder: "हम आपकी कैसे मदद कर सकते हैं?",
    },
    zh: {
      heading: titleDoc("联系我们"),
      submitLabel: "发送消息",
      thankYouMessage: "感谢您的留言。我们会尽快回复您。",
      nameLabel: "姓名 (必填)",
      namePlaceholder: "您的姓名",
      emailLabel: "电子邮箱 (必填)",
      emailPlaceholder: "you@example.com",
      messageLabel: "留言 (必填)",
      messageHelp: "至少 10 个字符",
      messagePlaceholder: "我们能为您提供什么帮助？",
    },
    ja: {
      heading: titleDoc("お問い合わせ"),
      submitLabel: "メッセージを送信",
      thankYouMessage:
        "お問い合わせありがとうございます。近日中にご返信いたします。",
      nameLabel: "氏名 (必須)",
      namePlaceholder: "お名前",
      emailLabel: "メールアドレス (必須)",
      emailPlaceholder: "you@example.com",
      messageLabel: "メッセージ (必須)",
      messageHelp: "10文字以上",
      messagePlaceholder: "お問い合わせ内容を入力してください。",
    },
    ko: {
      heading: titleDoc("문의하기"),
      submitLabel: "메시지 보내기",
      thankYouMessage: "메시지를 보내 주셔서 감사합니다. 곧 답변드리겠습니다.",
      nameLabel: "성명 (필수)",
      namePlaceholder: "성명을 입력하세요",
      emailLabel: "이메일 (필수)",
      emailPlaceholder: "you@example.com",
      messageLabel: "메시지 (필수)",
      messageHelp: "10자 이상",
      messagePlaceholder: "무엇을 도와드릴까요?",
    },
    "pt-br": {
      nameLabel: "Nome completo (obrigatório)",
      namePlaceholder: "Seu nome completo",
      emailLabel: "E-mail (obrigatório)",
      emailPlaceholder: "voce@exemplo.com",
      messageLabel: "Mensagem (obrigatório)",
      messageHelp: "pelo menos 10 caracteres",
      messagePlaceholder: "Como podemos ajudar?",
    },
  },
  labels: {
    en: {
      label: "Contact Form",
      description: "A form for visitor messages.",
    },
    fr: {
      label: "Formulaire de contact",
      description: "Un formulaire pour les messages des visiteurs.",
    },
  },
  fieldLabels: {
    "primary.heading": { en: "Heading", fr: "Titre de section" },
    "primary.submitLabel": {
      en: "Send button label",
      fr: "Libellé du bouton d'envoi",
    },
    "primary.thankYouMessage": {
      en: "Thank-you message",
      fr: "Message de remerciement",
    },
    "primary.nameLabel": { en: "Name label", fr: "Libellé du champ Nom" },
    "primary.nameHelp": { en: "Name help", fr: "Aide du champ Nom" },
    "primary.namePlaceholder": { en: "Name placeholder", fr: "Exemple dans le champ Nom" },
    "primary.emailLabel": { en: "Email label", fr: "Libellé du champ E-mail" },
    "primary.emailHelp": { en: "Email help", fr: "Aide du champ E-mail" },
    "primary.emailPlaceholder": { en: "Email placeholder", fr: "Exemple dans le champ E-mail" },
    "primary.messageLabel": { en: "Message label", fr: "Libellé du champ Message" },
    "primary.messageHelp": { en: "Message help", fr: "Aide du champ Message" },
    "primary.messagePlaceholder": { en: "Message placeholder", fr: "Exemple dans le champ Message" },
  },
  coverage: [
    {
      path: "primary.thankYouMessage",
      status: "unsupported",
      reason: "Thank-you message shown only after a successful send.",
    },
  ] satisfies BlockCoverageException[],
  primary,
  validator: v.object({
    id: v.string(),
    type: v.literal("contact-form"),
    enabled: v.boolean(),
    primary: primary.validator,
  }),
  preview: { primary: englishSample },
  aiHint: {
    purpose:
      "A short contact section: a heading over a form where visitors send their full name, email and message.",
    fields: [
      "Return the fields below, each wrapped in matching fenced tags.",
      '[heading]\nShort section heading (e.g., "Get in touch").\n[/heading]',
      "[thankYouMessage]\nOne thank-you message shown after a successful send.\n[/thankYouMessage]",
    ].join("\n\n"),
  },
}

export const contactFormBlock = contactFormDef.validator
export type ContactFormBlock = Infer<typeof contactFormBlock>
