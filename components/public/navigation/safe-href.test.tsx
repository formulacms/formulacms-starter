import { describe, expect, test } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Footer } from "@/components/public/footer"
import { trimMenuTargetUrls } from "@/lib/admin/menu/validation"

describe.each(["internal", "external"] as const)("public footer href safety (%s)", (type) => {
  test.each([
    "javascript:void(0)",
    "JaVaScRiPt:console.log(1)",
    "  javascript:console.log(1)",
    "java\tscript:console.log(1)",
    "javascript%3Aconsole.log(1)",
    "data:text/html,<b>x</b>",
    "vbscript:x",
    "<script>console.log(1)</script>",
    '"><img src=x onerror=console.log(1)>',
    "//evil.example",
    String.raw`/\evil.example`,
    "https://user:pass@evil.example",
    "https://user@evil.example",
    "https://:pass@evil.example",
    "/..//evil.example", "/.//evil.example", "/%2e%2e//evil.example",
    "/a/..//evil.example", "https:evil.example/x", "https:/..//evil.example",
    "http:/x",
    // Protocol-relative address whose host equals the resolve base.
    "//base.invalid/path", "///base.invalid/path", "//BASE.invalid:443/path",
  ])("pasted address %j renders as text, never a link", (href) => {
    // Footer calls decideMenu before its final rendering guard. Neither stage
    // may lose the label or turn an unsafe destination into an anchor.
    const html = renderToStaticMarkup(createElement(Footer, {
      chrome: null, logoUrl: null, locale: "en", defaultLocale: "en",
      footerMenu: { nav: [{
        id: "pasted", label: "Pasted destination",
        target: { type, url: href },
      }] },
    }))
    expect(html).toMatch(/<span[^>]*>Pasted destination<\/span>/)
    const footer = document.createElement("div")
    footer.innerHTML = html
    for (const anchor of footer.querySelectorAll("a")) {
      expect(anchor.textContent).not.toContain("Pasted destination")
    }
    for (const element of footer.querySelectorAll("[href]")) {
      const destination = element.getAttribute("href")!
      expect(destination).not.toContain(href)
      expect(destination).not.toMatch(/javascript:|vbscript:|data:|\/\/evil|\\evil|@evil/i)
    }
    expect(html).not.toMatch(/<(?:script|img)\b/)
  })
})

test.each(["https://partner.example.com/aide", "mailto:owner@example.com", "tel:+15149550226"])(
  "a trimmed saved address renders as a footer link: %s", (url) => {
    const target = trimMenuTargetUrls([{
      id: "partner", label: { en: "Partner" },
      target: { type: "external", url: ` ${url} ` },
    }])[0]!.target
    if (target?.type !== "external") throw new Error("Expected external target")
    const html = renderToStaticMarkup(createElement(Footer, {
      chrome: null, logoUrl: null, locale: "en", defaultLocale: "en",
      footerMenu: { nav: [{ id: "partner", label: "Partner", target }] },
    }))
    const footer = document.createElement("div")
    footer.innerHTML = html
    const anchor = [...footer.querySelectorAll("a")].find((element) => element.textContent === "Partner")
    expect(anchor?.getAttribute("href")).toBe(url)
  }
)

test("B664 a French address with no // after the scheme renders as text, never a link", () => {
  const html = renderToStaticMarkup(createElement(Footer, {
    chrome: null, logoUrl: null, locale: "fr", defaultLocale: "en",
    footerMenu: { nav: [{
      id: "pasted", label: "Destination collée",
      // The server resolves localizedUrls.fr to this url before the page renders.
      target: { type: "external", url: "https:evil.com/x" },
    }] },
  }))
  const footer = document.createElement("div")
  footer.innerHTML = html
  expect(footer.querySelector("a[href*='evil']")).toBeNull()
  expect(html).toMatch(/<span[^>]*>Destination collée<\/span>/)
})
