import { memo, use, useEffect, useState, type ReactNode } from "react"
import { notFound, redirect } from "next/navigation"
import { render } from "@testing-library/react"
import { prerender } from "react-dom/static"
import { afterEach, expect, test, vi } from "vitest"

// A site owner writes the header and the footer. A fault in one of them must
// not take the page away.

const parts = vi.hoisted(() => ({ SiteHeader: (): unknown => null, SiteFooter: (): unknown => null }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/site/chrome.generated", () => ({ get SiteHeader() { return parts.SiteHeader }, get SiteFooter() { return parts.SiteFooter } }))
vi.mock("@/lib/blocks/public-site-shell.server", () => ({ loadPublicSiteShell: async () => ({ header: {}, footer: {} }) }))

const { renderPublicSiteChrome } = await import("@/lib/blocks/public-site-chrome.server")
const { ChromeBoundary } = await import("./chrome-boundary")

async function pageHtml() {
  const { header, footer } = await renderPublicSiteChrome("en", {} as never)
  const { prelude } = await prerender(<>{header}<main>Page</main>{footer}</>, { onError: () => {} })
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "")
}
const broken = () => { throw new Error("The own part is broken") }
const brokenLater = async () => { await Promise.resolve(); broken() }

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

test.each([
  ["header", { SiteHeader: broken, SiteFooter: () => <footer>Foot</footer> }, "<main>Page</main><footer>Foot</footer>"],
  ["header", { SiteHeader: brokenLater, SiteFooter: () => <footer>Foot</footer> }, "<main>Page</main><footer>Foot</footer>"],
  ["footer", { SiteHeader: () => <header>Head</header>, SiteFooter: broken }, "<header>Head</header><main>Page</main>"],
])("a fault in the %s leaves its place empty, keeps the page and goes to the log", async (name, own, html) => {
  Object.assign(parts, own)
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  expect(await pageHtml()).toBe(html)
  expect(log).toHaveBeenCalledWith(`The ${name} of the site is not shown, because it has an error.`, expect.any(Error))

  vi.stubEnv("NODE_ENV", "development")
  await expect(pageHtml()).rejects.toThrow("The own part is broken")
})

const word = Promise.resolve("Head")
test.each([
  // The server gets a client component as an object that it cannot call.
  ["is a client component", memo(function ClientHeader() { return <header>{useState("Head")[0]}</header> }), "<header>Head</header>"],
  ["is async", async () => { await word; return <header>Head</header> }, "<header>Head</header>"],
  ["waits with use()", () => <header>{use(word)}</header>, "<header>Head</header>"],
  ["calls redirect()", () => redirect("/other"), "NEXT_REDIRECT"],
  ["calls notFound() later", async () => { await word; notFound() }, "NEXT_HTTP_ERROR_FALLBACK;404"],
])("a header that %s is not a fault", async (_what, SiteHeader, expected) => {
  Object.assign(parts, { SiteHeader, SiteFooter: () => null })
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const page = await pageHtml().catch((signal: Error) => signal.message)
  expect(page).toBe(expected.startsWith("<") ? `${expected}<main>Page</main>` : expected)
  expect(log).not.toHaveBeenCalled()
})

test("a fault in a client part of the header, in the browser, keeps the page", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  function ClientPart(): ReactNode {
    const [ready, setReady] = useState(false)
    useEffect(() => setReady(true), [])
    return ready ? broken() : <button>Menu</button>
  }
  const { container } = render(<><ChromeBoundary><header><ClientPart /></header></ChromeBoundary><main>Page</main></>)
  expect(container.innerHTML).toBe("<main>Page</main>")
})
