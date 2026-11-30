import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { LandingPageRenderer } from "./landing-page"

const page = {
  _id: "landing-page:test" as Id<"pages">,
  _creationTime: 0,
  pageType: "landing-page",
  slug: "home",
  status: "published",
  createdAt: 0,
  updatedAt: 0,
  content: { en: { title: "Landing title", heading: "Landing title", blocks: [] } },
} as unknown as Doc<"pages">

describe("LandingPageRenderer", () => {
  it("forwards Home identity to the shared empty body", () => {
    render(<LandingPageRenderer page={page as never} content={page.content!.en! as never}
      blocks={[]} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      locale="en" renderLocale="en" defaultLocale="en" bylines={[]} isHomePage />)
    expect(screen.getByText("Add blocks to your home page.")).toBeInTheDocument()
  })

  it("renders landing-page content", () => {
    render(
      <LandingPageRenderer
        page={page as never}
        content={page.content!.en! as never}
        blocks={[]}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
        locale="en"
        renderLocale="en"
        defaultLocale="en"
        bylines={[]}
      />
    )

    expect(
      screen.getByRole("heading", { name: "Landing title" })
    ).toBeInTheDocument()
  })
})
