import { expect, test, vi } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"
import { FIXTURE_CONTACT_TYPE, fixtureContactDef, fixtureContactRenderer } from "@/test-utils/fixture-blocks"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_CONTACT_TYPE, fixtureContactDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_CONTACT_TYPE]: fixtureContactDef } })
})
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

test("the form of a site owner's block without a bound host for its message makes coverage refuse", async () => {
  const { checkPresentationCoverage } = await import("./verify-coverage")
  const draw = await fixtureContactRenderer()
  const outcome = checkPresentationCoverage({ type: FIXTURE_CONTACT_TYPE, presentation: "default", rendererSource: "" }, fixtureContactDef,
    (block, ctx) => draw(block as never, ctx))
  expect(outcome.outcome).toBe("failed")
  if (outcome.outcome === "failed") expect(outcome.defects.map((item) => item.path)).toEqual(["primary.thankYouMessage"])
})

test("a conditional contact slot without a bound host makes coverage refuse", blockProfile(["contact-form"]), async () => {
  const { checkBlockFieldCoverage } = await import("./verify-coverage")
  const outcome = (await checkBlockFieldCoverage()).find((entry) => entry.type === "contact-form")
  expect(outcome?.outcome).toBe("failed")
  if (outcome?.outcome === "failed")
    expect(outcome.defects.some((item) => item.path === "primary.thankYouMessage")).toBe(true)
})
