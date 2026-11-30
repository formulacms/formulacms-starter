import { describe, expect, test } from "vitest"
import { parseSiteAddress, siteAddressError } from "./site-address"

describe("parseSiteAddress", () => {
  test.each([
    ["https://example.com", "https://example.com"],
    ["https://example.com/", "https://example.com"],
    ["  https://EXAMPLE.com:443/  ", "https://example.com"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["\n\thttps://example.com/\t\n", "https://example.com"],
    ["HTTPS://EXAMPLE.COM", "https://example.com"],
    ["https://café.example", "https://xn--caf-dma.example"],
    ["https://example.com.", "https://example.com."],
    ["http://[::1]:3000", "http://[::1]:3000"],
  ])("accepts %s as %s", (raw, origin) => {
    expect(parseSiteAddress(raw)).toBe(origin)
  })

  test.each([
    "https://example.com/about",
    "https://example.com/about/..",
    "https://example.com/./",
    "https://example.com\\about",
    "https://example.com?ref=x",
    "https://example.com#top",
    "https://example.com?",
    "https://example.com#",
    "https://user:pass@example.com",
    "https://example.com///",
    "ftp://example.com",
    "https:example.com",
    "https:/example.com",
    "example.com",
    "https://",
    " ",
    "",
  ])("refuses %s rather than dropping details", (raw) => {
    expect(parseSiteAddress(raw)).toBeNull()
  })
})

describe("siteAddressError", () => {
  test.each(["", "https://example.com", "http://[::1]:3000"])(
    "clears the error for optional or valid input %s",
    (raw) => expect(siteAddressError(raw)).toBeNull()
  )

  test.each([" \n\t", "   ", "example.com", "https://example.com/about", "https://example.com/./"])(
    "reports invalid input %s",
    (raw) => expect(siteAddressError(raw)).toBe("invalid")
  )
})
