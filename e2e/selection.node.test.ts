import { describe, expect, test } from "vitest"
import { projectsFor, serverModeFor } from "./selection"

describe("projectsFor", () => {
  test("has one project that matches only specs under non-disposable/", () => {
    const projects = projectsFor()
    expect(projects).toHaveLength(1)
    expect(projects[0]).not.toHaveProperty("dependencies")
    expect(projects[0]!.name).toBe("non-disposable")
    const { testMatch } = projects[0]!
    expect(testMatch.test("/repo/e2e/non-disposable/publication.spec.ts")).toBe(true)
    expect(testMatch.test("/repo/e2e/other/publication.spec.ts")).toBe(false)
    expect(testMatch.test("/repo/e2e/non-disposable/support.ts")).toBe(false)
  })
})

describe("serverModeFor", () => {
  test("defaults to playwright", () => {
    expect(serverModeFor({})).toBe("playwright")
    expect(serverModeFor({ FR6_E2E_SERVER: "playwright" })).toBe("playwright")
  })

  test("external requires an explicit PUBLIC_BASE_URL", () => {
    expect(serverModeFor({ FR6_E2E_SERVER: "external", PUBLIC_BASE_URL: "http://localhost:3000" })).toBe("external")
    expect(() => serverModeFor({ FR6_E2E_SERVER: "external" })).toThrow(/requires PUBLIC_BASE_URL/)
  })

  test("refuses any other value", () => {
    expect(() => serverModeFor({ FR6_E2E_SERVER: "launcher" })).toThrow(/must be playwright or external/)
  })
})
