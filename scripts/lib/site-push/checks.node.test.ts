import { describe, expect, test, vi } from "vitest"
import { checkPages, checkPublicHome, PageCheckError } from "./checks"
const config = { defaultLocale: "en", enabledLocales: ["en", "fr"], siteUrl: "https://site.example" }
const backendUrl = "https://fixture.convex.cloud"

describe("restore public page checks", () => {
  test("checks the canonical home of every public language, not row counts", async () => {
    const fetchPage = vi.fn<typeof fetch>(async () => new Response("ok", { status: 200 }))
    await checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null, loadConfig: async () => config, fetchPage })
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual(["https://site.example/", "https://site.example/fr"])
    expect(fetchPage.mock.calls.every(([, init]) => init?.redirect === "manual" && init.cache === "no-store")).toBe(true)
  })
  test.each([302, 307, 404, 500])("refuses status %s (including setup redirects)", async (status) => {
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null, loadConfig: async () => config,
      fetchPage: async () => new Response(null, { status }) })).rejects.toThrow("not complete")
  })
  test.each(["/setup", "/sign-in", "/admin", "/admin/pages"])("refuses a successful redirect to %s", async (path) => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: path } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null,
      loadConfig: async () => ({ ...config, enabledLocales: ["en"] }), fetchPage })).rejects.toThrow(path)
  })
  test.each(["/setup", "/sign-in", "/admin", "/admin/pages"])("normalizes trailing slashes on non-public %s redirects", async (path) => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { location: `${path}/` } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    await expect(checkPublicHome(new URL("/", config.siteUrl), "en", fetchPage)).rejects.toMatchObject({
      check: "home:en", kind: "non-public", finalPage: { path, origin: config.siteUrl },
    })
  })
  test.each(["/docs/setup/", "/docs/setup", "/"].flatMap((path) =>
    [["en"], []].map((enabledLocales) => ({ path, enabledLocales }))))(
    "backend setup state rejects final $path with languages $enabledLocales", async ({ path, enabledLocales }) => {
      const fetchPage = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
      if (path !== "/") fetchPage.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: path } }))
      await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: "https://deployment.example",
        loadConfig: async () => ({ onboardingCompletedAt: null, defaultLocale: "en", enabledLocales, siteUrl: "" }),
        fetchPage })).rejects.toMatchObject({
        check: "home:en", kind: "non-public", finalPage: { path: "/setup", origin: "https://deployment.example" },
        message: "Public home page check failed for en: the site sent visitors to /setup instead of a public page. Open https://deployment.example to see what visitors see. The restore is not complete.",
      })
      expect(fetchPage.mock.calls.map(([url]) => url)).toEqual(path === "/"
        ? ["https://deployment.example/"] : ["https://deployment.example/", `https://deployment.example${path}`])
    })
  test.each(["/guides/setup", "/setup"])("backend setup state keeps set-up sites' path rules at %s", async (path) => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: path } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    const result = checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null,
      loadConfig: async () => ({ ...config, enabledLocales: ["en"], onboardingCompletedAt: 1 }), fetchPage })
    if (path === "/guides/setup") await expect(result).resolves.toBeUndefined()
    else await expect(result).rejects.toMatchObject({
      check: "home:en", kind: "non-public", finalPage: { path: "/setup", origin: config.siteUrl },
    })
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })
  test.each(["server error", "unsafe redirect"])("backend setup state preserves %s failures", async (failure) => {
    const fetchPage = vi.fn<typeof fetch>(async () => failure === "server error"
      ? new Response(null, { status: 500 })
      : new Response(null, { status: 307, headers: { location: "https://elsewhere.example/setup" } }))
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null,
      loadConfig: async () => ({ ...config, enabledLocales: ["en"], onboardingCompletedAt: null }), fetchPage }))
      .rejects.toMatchObject({ check: "home:en", kind: "other" })
    expect(fetchPage).toHaveBeenCalledOnce()
  })
  test("unreadable config does not imply the backend needs setup", async () => {
    const fetchPage = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: "https://deployment.example",
      loadConfig: async () => { throw Error("unreadable") }, fetchPage })).rejects.toMatchObject({
      check: "public-languages", kind: "other", message: "Could not read public languages for the page checks.",
    })
    expect(fetchPage).toHaveBeenCalledOnce()
  })
  test.each([
    { path: "/setup", passes: false }, { path: "/sign-in", passes: false },
    { path: "/admin", passes: false }, { path: "/admin/pages", passes: false },
    { path: "/en", passes: true }, { path: "/about", passes: true },
    { path: "/setup-guide", passes: true }, { path: "/administration", passes: true },
    { path: "/sign-in-help", passes: true }, { path: "/setup?from=home", passes: false },
    { path: "/", passes: true }, { path: "/about/", passes: true },
  ].flatMap((entry) => [false, true].map((redirect) => ({ ...entry, redirect }))))(
    "final $path (redirect: $redirect, passes: $passes)", async ({ path, passes, redirect }) => {
      const fetchPage = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
      if (redirect) fetchPage.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: path } }))
      const result = checkPublicHome(new URL(redirect ? "/" : path, config.siteUrl), "en", fetchPage)
      if (passes) await expect(result).resolves.toBeUndefined()
      else await expect(result).rejects.toMatchObject({
        check: "home:en", kind: "non-public",
        finalPage: { path: new URL(path, config.siteUrl).pathname, origin: "https://site.example" },
        message: `Public home page check failed for en: the site sent visitors to ${new URL(path, config.siteUrl).pathname} instead of a public page. Open https://site.example to see what visitors see. The restore is not complete.`,
      })
      expect(fetchPage).toHaveBeenCalledTimes(redirect ? 2 : 1)
    })
  test.each(["en", "fr"])("ordinary failures retain the home check language %s", async (locale) => {
    await expect(checkPublicHome(new URL("/", config.siteUrl), locale, async () => new Response(null, { status: 500 })))
      .rejects.toMatchObject({ check: `home:${locale}`, kind: "other", message: `Public home page check failed for ${locale}. The restore is not complete.` })
    await expect(checkPublicHome(new URL("/", config.siteUrl), locale, async () => { throw Error("network") }))
      .rejects.toBeInstanceOf(PageCheckError)
  })
  test.each([
    { site: "https://site.example", location: "/en", status: 200, passes: true },
    { site: "http://localhost:3000", location: "/en", status: 200, passes: true },
    { site: "https://site.example", location: "https://www.site.example/en", status: 200, passes: true },
    { site: "https://www.site.example", location: "https://site.example/en", status: 204, passes: true },
    { site: "https://site.example", location: "https://elsewhere.example/en", status: 200, passes: false },
    { site: "http://site.example", location: "https://www.site.example/en", status: 200, passes: false },
    { site: "https://site.example", location: "https://www.site.example:444/en", status: 200, passes: false },
    { site: "https://www.site.example", location: "https://www.www.site.example/en", status: 200, passes: false },
    { site: "https://site.example", location: "/en", status: 404, passes: false },
    { site: "https://site.example", location: "/en", status: 500, passes: false },
  ])("redirect $site -> $location -> $status (passes: $passes)", async ({ site, location, status, passes }) => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { location } }))
      .mockResolvedValueOnce(new Response(null, { status }))
    const result = checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null,
      loadConfig: async () => ({ ...config, enabledLocales: ["en"], siteUrl: site }), fetchPage })
    if (passes) await expect(result).resolves.toBeUndefined()
    else await expect(result).rejects.toThrow("not complete")
    expect(fetchPage.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true)
    if (new URL(location, site).origin !== new URL(site).origin && !passes) expect(fetchPage).toHaveBeenCalledOnce()
  })
  test("bounds redirects to five hops and checks every hop against the initial origin", async () => {
    const options = { backendUrl, env: { NODE_ENV: "test" as const }, deploymentUrl: null,
      loadConfig: async () => ({ ...config, enabledLocales: ["en"] }) }
    const fetchPage = vi.fn<typeof fetch>(async () => new Response(null, { status: 308, headers: { location: "/again" } }))
    await expect(checkPages({ ...options, fetchPage })).rejects.toThrow("not complete")
    expect(fetchPage).toHaveBeenCalledTimes(6)
    fetchPage.mockReset().mockResolvedValue(new Response(null, { status: 200 }))
    for (let hop = 0; hop < 5; hop++) {
      fetchPage.mockResolvedValueOnce(new Response(null, { status: 308, headers: { location: "/again" } }))
    }
    await expect(checkPages({ ...options, fetchPage })).resolves.toBeUndefined()
    expect(fetchPage).toHaveBeenCalledTimes(6)
    fetchPage.mockReset().mockResolvedValue(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { location: "https://www.site.example" } }))
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { location: "https://www.www.site.example" } }))
    await expect(checkPages({ ...options, fetchPage })).rejects.toThrow("not complete")
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })
  test("refuses errors reading public languages and invalid language lists", async () => {
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null, loadConfig: async () => { throw Error("private") } })).rejects.toThrow("Could not read public languages")
    await expect(checkPages({ backendUrl, env: { NODE_ENV: "test" }, deploymentUrl: null, loadConfig: async () => ({ ...config, enabledLocales: [] }),
      fetchPage: async () => new Response(null, { status: 200 }) })).rejects.toThrow("languages are invalid")
  })
  test.each(["unreadable", "empty"])("classifies non-public homes before giving up on %s languages", async (languages) => {
    const loadConfig = async () => {
      if (languages === "unreadable") throw Error("private")
      return { ...config, defaultLocale: "fr", enabledLocales: [] }
    }
    const options = { backendUrl, env: { NODE_ENV: "test" as const }, deploymentUrl: "https://deployment.example", loadConfig }
    const origin = languages === "unreadable" ? "https://deployment.example" : config.siteUrl
    const locale = languages === "unreadable" ? "en" : "fr"
    for (const path of ["/setup", "/sign-in", "/admin"]) {
      const fetchPage = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: path } }))
        .mockResolvedValueOnce(new Response(null, { status: 200 }))
      await expect(checkPages({ ...options, fetchPage })).rejects.toMatchObject({
        check: `home:${locale}`, kind: "non-public", finalPage: { path, origin },
      })
      expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([`${origin}/`, `${origin}${path}`])
    }
    const original = { check: "public-languages", kind: "other", message: languages === "unreadable"
      ? "Could not read public languages for the page checks."
      : "The restored public languages are invalid. Page checks did not pass." }
    for (const fetchPage of [
      vi.fn<typeof fetch>(async () => new Response(null, { status: 200 })),
      vi.fn<typeof fetch>(async () => new Response(null, { status: 500 })),
      vi.fn<typeof fetch>(async () => { throw Error("network") }),
    ]) {
      await expect(checkPages({ ...options, fetchPage })).rejects.toMatchObject(original)
      expect(fetchPage).toHaveBeenCalledOnce()
    }
  })
  test("missing config uses the environment origin and English; invalid origins retain the language error", async () => {
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "/setup" } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    const options = { backendUrl, env: { NODE_ENV: "test" as const, NEXT_PUBLIC_SITE_URL: "https://env.example" },
      deploymentUrl: null, loadConfig: async () => null, fetchPage }
    await expect(checkPages(options)).rejects.toMatchObject({
      check: "home:en", kind: "non-public", finalPage: { path: "/setup", origin: "https://env.example" },
    })
    fetchPage.mockClear()
    await expect(checkPages({ ...options, loadConfig: async () => ({ ...config, enabledLocales: [], siteUrl: "invalid" }) }))
      .rejects.toMatchObject({ check: "public-languages", kind: "other", message: "The restored public languages are invalid. Page checks did not pass." })
    expect(fetchPage).not.toHaveBeenCalled()
  })
  test("checks the new deployment when siteUrl is empty, rather than an inherited development URL", async () => {
    const fetchPage = vi.fn<typeof fetch>(async () => new Response(null))
    await checkPages({ backendUrl, env: { NODE_ENV: "test", NEXT_PUBLIC_SITE_URL: "https://env.example" }, deploymentUrl: "https://deployment.example", loadConfig: async () => ({ ...config, siteUrl: "" }), fetchPage })
    expect(fetchPage.mock.calls[0][0]).toBe("https://deployment.example/")
  })
})
