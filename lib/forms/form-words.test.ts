import { expect, test } from "vitest"
import { PUBLIC_MESSAGES } from "@/lib/i18n/public-message-catalog"
import { questionsOf } from "@/convex/lib/blocks/formInputs"
import { problemText, refusalText } from "./form-words"

const [guests, day] = questionsOf({ guests: { kind: "number", min: 1.5, max: 1000 }, day: { kind: "date", earliest: "2027-03-01" } }, { guestsLabel: "Guests", dayLabel: "Day" })
const [question] = questionsOf({ message: { kind: "longText", minLength: 2, maxLength: 21 } }, { messageLabel: "Message" })

test("a length and a wait are said in the grammar of the language", () => {
  const { en, pl, ru } = PUBLIC_MESSAGES
  expect(problemText("tooShort", question!, en.form, "en")).toBe("Write at least 2 characters.")
  expect(problemText("tooShort", question!, pl.form, "pl")).toBe("Wpisz co najmniej 2 znaki.")
  expect(problemText("tooLong", question!, ru.form, "ru")).toBe("Введите не более 21 символа.")
  expect(refusalText({ kind: "throttled", retryAfter: 61_000 }, en.form, "en")).toBe("Too many messages. Try again in 2 minutes.")
  expect(refusalText({ kind: "throttled", retryAfter: 1 }, en.form, "en")).toBe("Too many messages. Try again in 1 minute.")
})

test("a limit is said as the language of the page writes it", () => {
  const { en, fr, sv } = PUBLIC_MESSAGES
  expect(problemText("tooSmall", guests!, sv.form, "sv")).toBe("Ange 1,5 eller mer.")
  expect(problemText("tooBig", guests!, en.form, "en")).toBe("Enter 1,000 or less.")
  expect(problemText("tooEarly", day!, fr.form, "fr")).toBe("Choisissez le 1 mars 2027 ou un jour suivant.")
})
