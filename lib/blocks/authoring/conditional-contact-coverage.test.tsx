import { expect, test, vi } from "vitest"

vi.mock("@/lib/forms/contact-presentation", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/forms/contact-presentation")>()
  const { createElement } = await import("react")
  return {
    ...original,
    contactFormPresentation: (...args: Parameters<typeof original.contactFormPresentation>) => {
      const view = original.contactFormPresentation(...args)
      return { ...view, slots: { ...view.slots, thankYouMessage: createElement("span", null, "not bound") } }
    },
  }
})

test("a conditional contact slot without a bound host makes coverage refuse", async () => {
  const { checkBlockFieldCoverage } = await import("./verify-coverage")
  const outcome = (await checkBlockFieldCoverage()).find((entry) => entry.type === "contact-form")
  expect(outcome?.outcome).toBe("failed")
  if (outcome?.outcome === "failed")
    expect(outcome.defects.some((item) => item.path === "primary.thankYouMessage")).toBe(true)
})
