import { describe, expect, test } from "vitest"
import { hasTrustedAddressSource, resolveContactClientIp } from "./client-ip"

const headers = new Headers({
  "x-forwarded-for": "198.51.100.99, 203.0.113.10, 192.0.2.20",
  "x-real-ip": "198.51.100.88",
  "x-vercel-forwarded-for": "203.0.113.30",
})

describe("contact client IP trust", () => {
  test("ignores all visitor-provided headers without explicit deployment trust", () => {
    expect(resolveContactClientIp(headers, {})).toBeNull()
    expect(resolveContactClientIp(headers, { vercel: "true" })).toBeNull()
  })
  test("uses only Vercel's documented platform header under VERCEL=1", () => {
    expect(resolveContactClientIp(headers, { vercel: "1", trustedProxyHops: "2" })).toBe("203.0.113.30")
    expect(resolveContactClientIp(new Headers({ "x-forwarded-for": "203.0.113.10" }), { vercel: "1" })).toBeNull()
  })
  test.each([["1", "192.0.2.20"], ["2", "203.0.113.10"], ["3", "198.51.100.99"]])("takes hop %s from the right", (trustedProxyHops, expected) => {
    expect(resolveContactClientIp(headers, { trustedProxyHops })).toBe(expected)
  })
  test.each([undefined, "", "0", "-1", "1.5", "1x", " 1", "01", "Infinity", "9007199254740992", "4"])("fails closed on invalid or unavailable hop %s", (trustedProxyHops) => {
    expect(resolveContactClientIp(headers, { trustedProxyHops })).toBeNull()
  })
  test.each(["", "bad", "203.0.113.1:80", "203.0.113.1, 192.0.2.1"])("rejects malformed platform address %s", (value) => {
    expect(resolveContactClientIp(new Headers({ "x-vercel-forwarded-for": value }), { vercel: "1" })).toBeNull()
  })
  test("keeps chain positions and accepts plain IPv6", () => {
    expect(resolveContactClientIp(new Headers({ "x-forwarded-for": "203.0.113.1, , 192.0.2.1" }), { trustedProxyHops: "2" })).toBeNull()
    expect(resolveContactClientIp(new Headers({ "x-forwarded-for": "forged, 2001:db8::1" }), { trustedProxyHops: "1" })).toBe("2001:db8::1")
    expect(resolveContactClientIp(new Headers({ "x-real-ip": "203.0.113.1" }), { trustedProxyHops: "1" })).toBeNull()
  })
})

describe("trusted address source configuration", () => {
  test.each([
    [undefined, false], ["", false], ["0", false], ["abc", false],
    ["1", true], ["2", true], ["-1", false], ["1.5", false],
    [" 1", false], ["01", false], ["9007199254740991", true], ["9007199254740992", false],
  ] as const)("proxy hops %s configured=%s", (trustedProxyHops, expected) => {
    expect(hasTrustedAddressSource({ trustedProxyHops })).toBe(expected)
  })
  test.each([
    [undefined, false], ["0", false], ["1", true], ["true", false],
  ] as const)("Vercel %s configured=%s", (vercel, expected) => {
    expect(hasTrustedAddressSource({ vercel })).toBe(expected)
  })
  test("Vercel takes precedence; a valid proxy chain also works outside Vercel", () => {
    expect(hasTrustedAddressSource({ vercel: "1", trustedProxyHops: "abc" })).toBe(true)
    expect(hasTrustedAddressSource({ vercel: "true", trustedProxyHops: "2" })).toBe(true)
  })
})
