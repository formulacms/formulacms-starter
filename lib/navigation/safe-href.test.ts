import { describe, expect, test } from "vitest"
import { safeHref, safeMenuHref } from "./safe-href"

describe("B77 public href allowlist", () => {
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
  ])("pasted address %j is refused by the helpers", (href) => {
    expect(safeHref(href)).toBeNull()
    for (const type of ["internal", "external", "anchor", "placeholder"]) {
      expect(safeMenuHref({ type, url: href })).toBeNull()
    }
  })

  test.each([
    "javascript:console.log(1)", "JaVaScRiPt:console.log(1)", "data:text/html,code",
    "vbscript:msgbox(1)", "//evil.example", "/\\evil.example", "\\\\evil.example",
    " javascript:console.log(1)", "\u0000javascript:console.log(1)", "java\tscript:console.log(1)",
    "/\nevil.example", "\thttps://example.com", "https://example.com/\rcode",
    "ftp://example.com", "https://", "relative/path", "##section", "",
    "#section\n", "#sec\ttion", "#\\section",
    // Case 1: dot segments resolve to a path starting "//"; a scheme with no "//"
    // reads as relative on an https page.
    "/..//evil.com", "/.//evil.com", "/%2e%2e//evil.com", "/a/..//evil.com",
    "https:evil.com/x", "HTTPS:evil.com/x", "https:/..//evil.com", "http:/x",
    // Case 1 guard: a protocol-relative address whose host equals the resolve
    // base (placeholder-origin collision) is another host in a browser.
    "//base.invalid/path", "///base.invalid/path", "//BASE.invalid:443/path",
    "////base.invalid", "//user@base.invalid/x", "//base.invalid?x", "//base.invalid#x",
  ])("refuses %j", (href) => {
    expect(safeHref(href)).toBeNull()
    for (const type of ["internal", "external", "anchor", "placeholder"]) {
      expect(safeMenuHref({ type, url: href })).toBeNull()
    }
  })

  test.each([
    "https://example.com/a?q=1#part", "http://example.com", "HTTPS://example.com",
    "mailto:owner@example.com", "tel:+15555550123", "/", "/about", "/fr/about?q=1#part",
    "#section", "#",
    // Case 3: well-formed links stay unchanged.
    "/fr/contact", "/contact", "https://example.com", "mailto:a@b.co",
    "tel:+15145550123", "/a//b", "/?next=//x", "/a/../b",
  ])("preserves %s", (href) => {
    expect(safeHref(href)).toBe(href)
  })

  test.each(["internal", "external", "anchor", "placeholder"])(
    "preserves same-document fragments for %s menu targets",
    (type) => {
      expect(safeMenuHref({ type, url: "#section" })).toBe("#section")
    }
  )

  test("preserves placeholders and refuses unsafe menu targets", () => {
    expect(safeMenuHref({ type: "placeholder", url: "#" })).toBe("#")
    expect(safeMenuHref({ type: "anchor", url: "javascript:console.log(1)" })).toBeNull()
    expect(safeMenuHref({ type: "placeholder", url: "//evil.example" })).toBeNull()
  })
})
