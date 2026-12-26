import { expect, test } from "vitest"
import { contactFormDef } from "./contactForm"

test("O10/Q1/Q2: the AI asks for only heading and thank-you message; Send label belongs to the owner", () => {
  const hint = contactFormDef.aiHint
  expect(hint.purpose).toBe(
    "A short contact section: a heading over a form where visitors send their full name, email and message."
  )
  expect([...hint.fields.matchAll(/\[([a-zA-Z]+)\]/g)].map((match) => match[1])).toEqual([
    "heading", "thankYouMessage",
  ])
  expect([...hint.fields.matchAll(/\[\/([a-zA-Z]+)\]/g)].map((match) => match[1])).toEqual([
    "heading", "thankYouMessage",
  ])
})
