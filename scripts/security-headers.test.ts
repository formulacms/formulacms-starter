import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server"
import { afterEach, describe, expect, test, vi } from "vitest"
import { PHASE_PRODUCTION_BUILD } from "next/constants"
import createNextConfig from "../next.config"
import {
  ENFORCED_CONTENT_SECURITY_POLICY,
  getPortableSecurityHeaders,
  IMAGE_CONTENT_SECURITY_POLICY,
  PORTABLE_SECURITY_HEADER_VALUES,
  REPORT_ONLY_CONTENT_SECURITY_POLICY,
} from "../lib/security/headers"

const nextConfig = createNextConfig(PHASE_PRODUCTION_BUILD)

function asHeaderMap(headers: Array<{ key: string; value: string }>) {
  return Object.fromEntries(headers.map(({ key, value }) => [key, value]))
}

/** The project folder, with this text in site/allow.json, or without the file. */
const roots: string[] = []
function projectWith(allow?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "allow-file-"))
  roots.push(root)
  mkdirSync(join(root, "site"))
  if (allow !== undefined) writeFileSync(join(root, "site/allow.json"), typeof allow === "string" ? allow : JSON.stringify(allow))
  vi.spyOn(process, "cwd").mockReturnValue(root)
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("portable security-header baseline", () => {
  test("keeps the enforced policy structural and nonce-free", () => {
    expect(ENFORCED_CONTENT_SECURITY_POLICY).toBe(
      "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'self'"
    )
    expect(ENFORCED_CONTENT_SECURITY_POLICY).not.toMatch(
      /(?:script|style)-src/
    )
    expect(ENFORCED_CONTENT_SECURITY_POLICY).not.toContain("nonce-")
    expect(ENFORCED_CONTENT_SECURITY_POLICY).not.toContain("unsafe-inline")
  })

  test("keeps script and style enforcement report-only", () => {
    expect(REPORT_ONLY_CONTENT_SECURITY_POLICY).toContain("script-src 'self'")
    expect(REPORT_ONLY_CONTENT_SECURITY_POLICY).toContain("style-src 'self'")
    expect(REPORT_ONLY_CONTENT_SECURITY_POLICY).not.toContain("unsafe-inline")
    expect(REPORT_ONLY_CONTENT_SECURITY_POLICY).toContain("frame-src 'self'")
    expect(REPORT_ONLY_CONTENT_SECURITY_POLICY).toContain(
      "frame-ancestors 'self'"
    )
  })

  test("carries the structural floor into Next image responses", () => {
    expect(IMAGE_CONTENT_SECURITY_POLICY).toContain(
      ENFORCED_CONTENT_SECURITY_POLICY
    )
    expect(IMAGE_CONTENT_SECURITY_POLICY).toContain("script-src 'none'")
    expect(IMAGE_CONTENT_SECURITY_POLICY).toContain("sandbox")
    expect(nextConfig.images?.contentSecurityPolicy).toBe(
      IMAGE_CONTENT_SECURITY_POLICY
    )
  })

  test("defines every required portable response header", () => {
    expect(asHeaderMap(getPortableSecurityHeaders())).toEqual(
      PORTABLE_SECURITY_HEADER_VALUES
    )
    expect(PORTABLE_SECURITY_HEADER_VALUES["X-Frame-Options"]).toBe(
      "SAMEORIGIN"
    )
    expect(PORTABLE_SECURITY_HEADER_VALUES["X-Content-Type-Options"]).toBe(
      "nosniff"
    )
    expect(PORTABLE_SECURITY_HEADER_VALUES["Referrer-Policy"]).toBe(
      "strict-origin-when-cross-origin"
    )
    expect(PORTABLE_SECURITY_HEADER_VALUES["Permissions-Policy"]).toBe(
      "camera=(), microphone=(), geolocation=()"
    )
  })

  test("wires the baseline to every Next route and removes framework disclosure", async () => {
    expect(nextConfig.poweredByHeader).toBe(false)
    expect(nextConfig.headers).toBeTypeOf("function")

    projectWith()
    const rules = await nextConfig.headers!()
    expect(rules).toHaveLength(1)
    expect(rules[0]?.source).toBe("/(.*)")
    expect(asHeaderMap(rules[0]?.headers ?? [])).toEqual(
      PORTABLE_SECURITY_HEADER_VALUES
    )

    const source = readFileSync("next.config.ts", "utf8")
    expect(source).toContain("poweredByHeader: false")
    expect(source).toContain("getPortableSecurityHeaders()")
  })
})

// A race team: the newsletter form posts to a mail service, and a map at another address asks for the location.
describe("site/allow.json", () => {
  const MAP = "https://maps.example.com"
  const raceTeam = { forms: ["https://buttondown.com"], location: ["self", MAP] }

  test.each([
    ...["/", "/book", "/fr/reserver", "/administration", "/fr/admin"].map((path) => [path, true] as const),
    ...["/admin", "/Admin", "/ADMIN/pages", "/admin/pages/1/live-frame/en", "/setup", "/sign-in", "/Sign-In", "/recover", "/block-sim/hero", "/api/preview", "/auth/refresh", "/_next/static/a.js"].map((path) => [path, false] as const),
  ])("%s opens: %s", async (path, open) => {
    projectWith(raceTeam)
    const { headers } = await unstable_getResponseFromNextConfig({ url: `https://race.example${path}`, nextConfig })
    expect(Object.fromEntries(headers)).toMatchObject(Object.fromEntries(Object.entries({
      ...PORTABLE_SECURITY_HEADER_VALUES,
      ...(open && {
        "Content-Security-Policy": "base-uri 'self'; object-src 'none'; form-action 'self' https://buttondown.com; frame-ancestors 'self'",
        "Permissions-Policy": `camera=(), microphone=(), geolocation=(self "${MAP}")`,
      }),
    }).map(([key, value]) => [key.toLowerCase(), value])))
  })

  test.each([
    ["{ forms: }", 'cannot be read: write it as JSON, such as { "forms": ["https://example.com"] }.'],
    [{ form: [] }, 'has the unknown name "form": use "forms", "location", "camera" or "microphone".'],
    [{ forms: "https://buttondown.com" }, 'needs a list for "forms", such as ["https://example.com"].'],
    [{ forms: ["https://buttondown.com/api/subscribe"] }, 'has a wrong value in "forms", "https://buttondown.com/api/subscribe": write the exact https address without a path, such as "https://buttondown.com".'],
    [{ forms: ["http://buttondown.com"] }, 'has a wrong value in "forms", "http://buttondown.com": write the exact https address without a path, such as "https://example.com".'],
    [{ camera: ["*"] }, 'has a wrong value in "camera", "*": write the exact https address without a path, such as "https://example.com", or "self" for your own site.'],
    [{ forms: ["https://*.example.com"] }, 'has a wrong value in "forms", "https://*.example.com": write the exact https address without a path, such as "https://example.com".'],
    [{ location: [MAP] }, 'must also list "self" in "location": a browser lets another address use it only when your own site may use it too.'],
  ])("%j stops the build with one sentence", async (allow, sentence) => {
    projectWith(allow)
    await expect(nextConfig.headers!()).rejects.toThrow(new Error(`The file site/allow.json ${sentence}`))
  })
})
