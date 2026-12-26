import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { PageRenderer } from "./page"

const page = {
  _id: "page:test" as Id<"pages">,
  _creationTime: 0,
  pageType: "page",
  slug: "sample-page",
  status: "published",
  createdAt: 0,
  updatedAt: 0,
  content: { en: { title: "Page title", blocks: [] } },
} as unknown as Doc<"pages">

describe("PageRenderer", () => {
  it("renders only page content", () => {
    render(
      <PageRenderer
        page={page as never}
        content={page.content!.en! as never}
        blocks={[]}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
        locale="en"
        renderLocale="en"
        defaultLocale="en"
      />
    )

    expect(screen.getByText("No content yet.")).toBeInTheDocument()
    expect(screen.queryByRole("heading")).toBeNull()
  })
  it("forwards Home identity to the shared empty body", () => {
    render(<PageRenderer page={page as never} content={page.content!.en! as never}
      blocks={[]} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      locale="en" renderLocale="en" defaultLocale="en" isHomePage />)
    expect(screen.getByText("Add blocks to your home page.")).toBeInTheDocument()
  })

  it("keeps the home-page empty text off other pages", () => {
    render(<PageRenderer page={page as never} content={page.content!.en! as never}
      blocks={[]} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      locale="en" renderLocale="en" defaultLocale="en" />)
    expect(screen.queryByText("Add blocks to your home page.")).not.toBeInTheDocument()
  })
})
