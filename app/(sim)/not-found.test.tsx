import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import SimNotFound from "./not-found"

test("a retired preview renders Page not found inside the simulator's existing document", () => {
  const markup = renderToStaticMarkup(<SimNotFound />)
  expect(markup).toMatch(/<h1\b[^>]*>Page not found<\/h1>/)
  expect(markup).not.toMatch(/<\/?(?:html|body)\b/i)
})
