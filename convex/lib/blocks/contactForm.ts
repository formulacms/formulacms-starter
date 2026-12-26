import { v, type Infer } from "convex/values"
import { group, text, richText } from "./primitives"
import { CONTACT_EDITABLE_DEFAULTS } from "../../../lib/forms/contact"
import { buildPMDocForContract } from "../richtext/build"
import type { BlockCoverageException } from "./identity"

const headingField = {
  contract: "title",
  heading: { role: "blockTitle" },
  placeholder: "Get in touch",
} as const
const primary = group({
  heading: richText(headingField),
  submitLabel: text({
    ownerOnly: true,
    placeholder: CONTACT_EDITABLE_DEFAULTS.en.submitLabel,
  }).optional(),
  thankYouMessage: text({
    placeholder: CONTACT_EDITABLE_DEFAULTS.en.thankYouMessage,
  }).optional(),
})

const titleDoc = (text: string) =>
  JSON.stringify(buildPMDocForContract(text, headingField))

/** A section heading over a form; only its invitation and outcome are authored. */
export const contactFormDef = {
  type: "contact-form" as const,
  requiresModule: "form",
  localizedSample: {
    en: {
      heading: titleDoc("Get in touch"),
      submitLabel: "Send message",
      thankYouMessage:
        "Thank you for your message. We’ll get back to you soon.",
    },
    fr: {
      heading: titleDoc("Contactez-nous"),
      submitLabel: "Envoyer le message",
      thankYouMessage:
        "Merci pour votre message. Nous vous répondrons bientôt.",
    },
    es: {
      heading: titleDoc("Ponte en contacto"),
      submitLabel: "Enviar mensaje",
      thankYouMessage: "Gracias por tu mensaje. Te responderemos pronto.",
    },
    it: {
      heading: titleDoc("Contattaci"),
      submitLabel: "Invia messaggio",
      thankYouMessage: "Grazie per il tuo messaggio. Ti risponderemo presto.",
    },
    pt: {
      heading: titleDoc("Entre em contato"),
      submitLabel: "Enviar mensagem",
      thankYouMessage: "Obrigado pela sua mensagem. Responderemos em breve.",
    },
    nl: {
      heading: titleDoc("Neem contact op"),
      submitLabel: "Bericht verzenden",
      thankYouMessage:
        "Bedankt voor je bericht. We nemen binnenkort contact met je op.",
    },
    sv: {
      heading: titleDoc("Kontakta oss"),
      submitLabel: "Skicka meddelande",
      thankYouMessage: "Tack för ditt meddelande. Vi återkommer snart.",
    },
    pl: {
      heading: titleDoc("Skontaktuj się z nami"),
      submitLabel: "Wyślij wiadomość",
      thankYouMessage: "Dziękujemy za wiadomość. Wkrótce odpowiemy.",
    },
    ru: {
      heading: titleDoc("Свяжитесь с нами"),
      submitLabel: "Отправить сообщение",
      thankYouMessage: "Спасибо за ваше сообщение. Мы скоро вам ответим.",
    },
    tr: {
      heading: titleDoc("Bizimle iletişime geçin"),
      submitLabel: "Mesaj gönder",
      thankYouMessage:
        "Mesajınız için teşekkür ederiz. En kısa sürede size dönüş yapacağız.",
    },
    hi: {
      heading: titleDoc("हमसे संपर्क करें"),
      submitLabel: "संदेश भेजें",
      thankYouMessage: "आपके संदेश के लिए धन्यवाद। हम जल्द ही आपसे संपर्क करेंगे।",
    },
    zh: {
      heading: titleDoc("联系我们"),
      submitLabel: "发送消息",
      thankYouMessage: "感谢您的留言。我们会尽快回复您。",
    },
    ja: {
      heading: titleDoc("お問い合わせ"),
      submitLabel: "メッセージを送信",
      thankYouMessage:
        "お問い合わせありがとうございます。近日中にご返信いたします。",
    },
    ko: {
      heading: titleDoc("문의하기"),
      submitLabel: "메시지 보내기",
      thankYouMessage: "메시지를 보내 주셔서 감사합니다. 곧 답변드리겠습니다.",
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
