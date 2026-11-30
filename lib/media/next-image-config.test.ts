import { describe, expect, test } from "vitest"
import {
  allowsLocalIpImageOptimization,
  getConvexStorageRemotePatterns,
} from "./next-image-config"

describe("local-IP image optimization environment compatibility", () => {
  test("development is always enabled", () => {
    expect(allowsLocalIpImageOptimization({ NODE_ENV: "development" })).toBe(
      true
    )
  })

  test("reads formulacms first and falls back to the legacy flag", () => {
    expect(
      allowsLocalIpImageOptimization({
        NODE_ENV: "production",
        FORMULACMS_ALLOW_LOCAL_IMAGE_IPS: "1",
      })
    ).toBe(true)
    expect(
      allowsLocalIpImageOptimization({
        NODE_ENV: "production",
        NEXTCMS_ALLOW_LOCAL_IMAGE_IPS: "1",
      })
    ).toBe(true)
    expect(
      allowsLocalIpImageOptimization({
        NODE_ENV: "production",
        FORMULACMS_ALLOW_LOCAL_IMAGE_IPS: "0",
        NEXTCMS_ALLOW_LOCAL_IMAGE_IPS: "1",
      })
    ).toBe(false)
  })
})

describe("local Convex image ports", () => {
  test.each([
    { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3710" },
    { NEXT_PUBLIC_CONVEX_SITE_URL: "http://localhost:3710" },
  ])("allows both loopback names on the configured port (%j)", (env) => {
    const patterns = getConvexStorageRemotePatterns(env)
    for (const hostname of ["localhost", "127.0.0.1"]) {
      expect(patterns).toContainEqual({
        protocol: "http",
        hostname,
        port: "3710",
        pathname: "/api/storage/**",
      })
    }
  })

  test("allows both ports when the backend and HTTP endpoint are set", () => {
    const patterns = getConvexStorageRemotePatterns({
      NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3710",
      NEXT_PUBLIC_CONVEX_SITE_URL: "http://localhost:3711",
    })
    for (const port of ["3710", "3711"]) {
      for (const hostname of ["localhost", "127.0.0.1"]) {
        expect(patterns).toContainEqual({
          protocol: "http",
          hostname,
          port,
          pathname: "/api/storage/**",
        })
      }
    }
    expect(patterns).not.toContainEqual(expect.objectContaining({ port: "3210" }))
  })

  test.each([
    {},
    { NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud" },
    { NEXT_PUBLIC_CONVEX_URL: "http://example.com:3710" },
    { NEXT_PUBLIC_CONVEX_URL: "not-a-url" },
  ])("falls back to ports 3210–3213 without a local backend (%j)", (env) => {
    const patterns = getConvexStorageRemotePatterns(env)
    for (const port of ["3210", "3211", "3212", "3213"]) {
      for (const hostname of ["localhost", "127.0.0.1"]) {
        expect(patterns).toContainEqual({
          protocol: "http",
          hostname,
          port,
          pathname: "/api/storage/**",
        })
      }
    }
    expect(patterns).not.toContainEqual(expect.objectContaining({ port: "3710" }))
  })
})
