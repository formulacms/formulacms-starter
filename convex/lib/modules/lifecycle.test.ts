import { describe, expect, test } from "vitest"
import { MODULE_CATALOG } from "../../../lib/modules/catalog"
import { MODULE_OWNED_BLOCKER_MODULE_IDS, MODULE_SWITCH_OFF_STEPS } from "../../cms/modules"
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

  test("turning Inbox off while Form is on cascades to Form and leaves Email on", () => {
    const preview = previewModuleTransition(snapshot(["email", "inbox", "form"]), [{ moduleId: "inbox", enabled: false }])
    expect(preview.blockers).toEqual([])
    expect(preview.changes).toEqual([
      { moduleId: "inbox", fromEnabled: true, toEnabled: false },
      { moduleId: "form", fromEnabled: true, toEnabled: false, cascadeFromModuleId: "inbox" },
    ])
    expect(preview.readiness.find((m) => m.moduleId === "email")!.enabled).toBe(true)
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


test("catalog switch-off contract: only strategic modules own blockers", () => {
  for (const descriptor of MODULE_CATALOG) {
    const switchOff = "switchOff" in descriptor ? descriptor.switchOff : undefined
    if (descriptor.required) expect(switchOff).toBeUndefined()
    else expect(["replaceable", "strategic"]).toContain(switchOff)
    if (MODULE_OWNED_BLOCKER_MODULE_IDS.some((id) => id === descriptor.id)) expect(switchOff).toBe("strategic")
    else if (!descriptor.required) expect(switchOff).toBe("replaceable")
  }
  expect(MODULE_OWNED_BLOCKER_MODULE_IDS).toEqual(["multilingual"])
})

test("every switch-off step belongs to an optional module of the catalog", () => {
  for (const moduleId of MODULE_SWITCH_OFF_STEPS.keys()) {
    const descriptor = MODULE_CATALOG.find((entry) => entry.id === moduleId)
    expect(descriptor, moduleId).toBeDefined()
    expect(descriptor!.required, moduleId).toBe(false)
  }
  // A new step is a reviewed addition, as for the module-owned blockers above.
  expect([...MODULE_SWITCH_OFF_STEPS.keys()]).toEqual(["ai"])
})

test("Email off, Form explicitly on is contradictory; Form off alone changes nothing else", () => {
  const current = snapshot(["email", "smtp", "resend", "inbox", "form"])
  const conflict = previewModuleTransition(current, [{ moduleId: "email", enabled: false }, { moduleId: "form", enabled: true }])
  expect(conflict.blockers).toContainEqual({ code: "DEPENDENCY_NOT_LISTED", moduleId: "form", relatedModuleId: "email" })
  expect(previewModuleTransition(current, [{ moduleId: "form", enabled: false }]).changes).toEqual([{ moduleId: "form", fromEnabled: true, toEnabled: false }])
})
