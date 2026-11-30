import { describe, expect, test } from "vitest"
import { previewModuleTransition } from "./lifecycle"
import { resolveEffectiveModuleStateFromEnabled } from "./state"

const snapshot = (enabled: string[]) =>
  resolveEffectiveModuleStateFromEnabled(1, new Set(enabled))
const codes = (enabled: string[], moduleId: string, on: boolean) =>
  previewModuleTransition(snapshot(enabled), [{ moduleId, enabled: on }])
    .blockers.map((b) => `${b.code}:${b.moduleId}:${b.relatedModuleId}`)

describe("module transition blockers", () => {
  test("turning Form on while Inbox is off names only the missing dependency", () => {
    expect(codes(["email"], "form", true)).toEqual([
      "DEPENDENCY_NOT_LISTED:form:inbox",
    ])
  })

  test("turning Inbox off while Form is on names only the enabled dependant", () => {
    expect(codes(["email", "inbox", "form"], "inbox", false)).toEqual([
      "DEPENDANT_ENABLED:inbox:form",
    ])
  })

  test("turning Inbox off with Form already off has no blocker", () => {
    expect(codes(["email", "inbox"], "inbox", false)).toEqual([])
  })

  test("Form requires both optional dependencies and accepts them when enabled", () => {
    expect(codes([], "form", true)).toEqual([
      "DEPENDENCY_NOT_LISTED:form:email",
      "DEPENDENCY_NOT_LISTED:form:inbox",
    ])
    expect(codes(["email", "inbox"], "form", true)).toEqual([])
  })

  test("Redirects depends only on required Publication: no blocker either way", () => {
    expect(codes([], "redirects", true)).toEqual([])
    expect(codes(["redirects"], "redirects", false)).toEqual([])
  })

  test("turning Publication off is refused as a required module only", () => {
    expect(codes(["redirects"], "publication", false)).toEqual([
      "REQUIRED_MODULE:publication:publication",
    ])
  })
})
