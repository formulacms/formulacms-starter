import { describe, expect, test } from "vitest"
import { assertPushBuildTarget, assertPushIdentity, convexSelector, readBackendIdentity, selectPushTarget } from "./target"

const backend = { deploymentName: "test-site", url: "https://test-site.convex.cloud" }

describe("one Convex target for every step", () => {
  test.each([
    [{}, ["--prod"], undefined],
    [{ CONVEX_DEPLOYMENT: "dev:test-dev" }, ["--prod"], undefined],
    [{ CONVEX_DEPLOY_KEY: "prod:test-site|fixture" }, [], "test-site"],
    [{ CONVEX_DEPLOY_KEY: "test-site|fixture" }, [], "test-site"],
    [{ CONVEX_DEPLOYMENT_TOKEN: "prod:test-site|fixture" }, [], "test-site"],
    [{ CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3910", CONVEX_SELF_HOSTED_ADMIN_KEY: "fixture" }, [], undefined],
  ])("selects without putting a key in arguments: %j", (env, selector, deploymentName) => {
    expect(selectPushTarget(env)).toEqual({ selector, ...(deploymentName ? { deploymentName } : {}) })
    for (const command of ["function-spec", "export", "import"] as const) {
      expect(convexSelector(selectPushTarget(env), command)).toEqual(selector)
    }
    expect(convexSelector(selectPushTarget(env), "deploy")).toEqual([])
  })

  test.each(["dev:test-site|fixture", "preview:team:project|fixture", "project:team:project|fixture"])(
    "refuses a non-production key", (key) => {
      expect(() => selectPushTarget({ CONVEX_DEPLOY_KEY: key })).toThrow("production")
    }
  )

  test.each([
    { CONVEX_SELF_HOSTED_URL: "http://localhost:3910" },
    { CONVEX_SELF_HOSTED_URL: "http://localhost:3910", CONVEX_SELF_HOSTED_ADMIN_KEY: "fixture", CONVEX_DEPLOY_KEY: "prod:test-site|fixture" },
    { CONVEX_SELF_HOSTED_URL: "http://localhost:3910", CONVEX_SELF_HOSTED_ADMIN_KEY: "fixture", CONVEX_DEPLOYMENT: "dev:test-site" },
    { CONVEX_SELF_HOSTED_ADMIN_KEY: "fixture" },
  ])("refuses incomplete or conflicting self-hosted settings", (env) => {
    expect(() => selectPushTarget(env)).toThrow()
  })

  test("takes identity from function-spec, including self-hosted host:port", () => {
    expect(readBackendIdentity(JSON.stringify({ url: backend.url, functions: [] }), { selector: ["--prod"] })).toEqual(backend)
    expect(readBackendIdentity('{"url":"http://127.0.0.1:3910","functions":[]}', { selector: [] })).toEqual({
      deploymentName: "127.0.0.1:3910", url: "http://127.0.0.1:3910",
    })
    expect(() => readBackendIdentity(JSON.stringify({ url: backend.url }), { selector: [], deploymentName: "other" })).toThrow("do not match")
  })

  test.each(["not-json", "null", "{}", '{"url":"https://user:fixture@example.com"}', '{"url":"file:///tmp/no"}'])(
    "refuses an invalid reported identity", (stdout) => {
      expect(() => readBackendIdentity(stdout, { selector: [] })).toThrow()
    }
  )

  test("refuses a different URL, deployment name, or Vercel project", () => {
    const expected = { backend, vercelProjectId: "prj_fixture" }
    expect(() => assertPushIdentity(expected, expected)).not.toThrow()
    for (const actual of [
      { ...expected, backend: { ...backend, url: "https://other.convex.cloud" } },
      { ...expected, backend: { ...backend, deploymentName: "other" } },
      { ...expected, vercelProjectId: "prj_other" },
    ]) expect(() => assertPushIdentity(actual, expected)).toThrow("does not match")
  })

  test("the build cannot proceed without the backed-up deployment URL", () => {
    const env = { FORMULACMS_PUSH_BACKEND_URL: backend.url, NEXT_PUBLIC_CONVEX_URL: backend.url }
    expect(() => assertPushBuildTarget(env)).not.toThrow()
    expect(() => assertPushBuildTarget({ ...env, NEXT_PUBLIC_CONVEX_URL: "https://other.convex.cloud" })).toThrow("Nothing was put online.")
    expect(() => assertPushBuildTarget({})).toThrow()
  })
})
