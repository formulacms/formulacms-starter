import { describe, expect, test } from "vitest"
import {
  devServerArguments,
  devServerNodeOptions,
  resolveDevBundler,
  resolveDevServerOrigin,
} from "./dev-server-origin"

describe("development server origin", () => {
  test("a local NEXT_PUBLIC_SITE_URL is the fixed Next.js address", () => {
    expect(
      resolveDevServerOrigin({ NEXT_PUBLIC_SITE_URL: "http://localhost:3001" })
    ).toEqual({
      hostname: "localhost",
      origin: "http://localhost:3001",
      port: 3001,
    })
  })

  test("refuses a local origin with a path", () => {
    expect(() =>
      resolveDevServerOrigin({
        NEXT_PUBLIC_SITE_URL: "http://localhost:3000/admin",
      })
    ).toThrow(/must not include a path/)
  })

  test("a deployed or schemeless site address leaves the default", () => {
    for (const value of ["https://cms.example.com", "example.com"]) {
      expect(resolveDevServerOrigin({ NEXT_PUBLIC_SITE_URL: value }).origin).toBe(
        "http://localhost:3000"
      )
    }
  })

  test("defaults to localhost 3000 when the site address is not set", () => {
    expect(resolveDevServerOrigin({})).toEqual({
      hostname: "localhost",
      origin: "http://localhost:3000",
      port: 3000,
    })
  })
})

// Real case: an owner has http://127.0.0.1:3000 as the site address, or looks
// at the copy that `pnpm site:update` opens. The real Next start is in
// `pnpm check:public:routing`.
describe("a site address that is a number", () => {
  test("127.0.0.1: Next listens on localhost, sorted ipv4first, and the address stays", () => {
    const config = resolveDevServerOrigin({ NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100" })
    expect(config.origin).toBe("http://127.0.0.1:3100")
    expect(devServerArguments(config, "turbopack").slice(2)).toEqual(["--hostname", "localhost", "--port", "3100"])
    expect(devServerNodeOptions(config)).toBe("--dns-result-order=ipv4first")
    expect(devServerNodeOptions(config, "--max-old-space-size=4096")).toBe("--max-old-space-size=4096 --dns-result-order=ipv4first")
  })

  test("[::1] is no address of pnpm dev: it leaves the default", () => {
    const config = resolveDevServerOrigin({ NEXT_PUBLIC_SITE_URL: "http://[::1]:3100" })
    expect(config.origin).toBe("http://localhost:3000")
    expect(devServerNodeOptions(config)).toBeUndefined()
  })

  test("localhost, or no address, leaves the order of the computer", () => {
    for (const address of ["http://localhost:3001", undefined]) {
      const config = resolveDevServerOrigin({ NEXT_PUBLIC_SITE_URL: address })
      expect(devServerNodeOptions(config)).toBeUndefined()
      expect(devServerNodeOptions(config, "--inspect")).toBe("--inspect")
    }
  })
})

describe("development bundler selection", () => {
  const origin = {
    hostname: "localhost",
    origin: "http://localhost:3001",
    port: 3001,
  }

  test("defaults to Turbopack and passes the flag explicitly", () => {
    expect(resolveDevBundler({})).toBe("turbopack")
    expect(resolveDevBundler({ FORMULACMS_DEV_BUNDLER: "  " })).toBe(
      "turbopack"
    )
    expect(devServerArguments(origin, "turbopack")).toEqual([
      "dev",
      "--turbopack",
      "--hostname",
      "localhost",
      "--port",
      "3001",
    ])
  })

  test("keeps webpack available through the environment variable", () => {
    const bundler = resolveDevBundler({ FORMULACMS_DEV_BUNDLER: "webpack" })
    expect(bundler).toBe("webpack")
    expect(devServerArguments(origin, bundler)).toEqual([
      "dev",
      "--webpack",
      "--hostname",
      "localhost",
      "--port",
      "3001",
    ])
  })

  test("rejects an unknown bundler instead of guessing", () => {
    expect(() =>
      resolveDevBundler({ FORMULACMS_DEV_BUNDLER: "rspack" })
    ).toThrow(/must be "turbopack" or "webpack"; received "rspack"/)
    expect(() =>
      resolveDevBundler({ FORMULACMS_DEV_BUNDLER: "Webpack" })
    ).toThrow(/must be/)
  })
})
