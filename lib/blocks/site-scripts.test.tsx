import { render } from "@testing-library/react"
import { expect, test, vi } from "vitest"

vi.mock("@/lib/site/scripts.generated", () => ({ siteScripts: { trackingId: "race-team" } }))

import { PageScriptsPlace, SiteScriptsPlace } from "./site-scripts.server"

test("a site that has its own site/scripts.tsx with other exports keeps working", () => {
  const { container } = render(<><SiteScriptsPlace /><main>Page</main><PageScriptsPlace path="/book" /></>)
  expect(container.innerHTML).toBe("<main>Page</main>")
})
