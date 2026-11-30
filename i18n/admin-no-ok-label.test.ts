import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Owner, 2026-11-26 (B206): "ui consistency improvment replace all button
// with ok label  to save label". A bare "OK" label hides what the button does;
// admin actions say what they do (Save, Apply, Close…).
const dir = path.join(__dirname, "../messages/admin")

function okValues(value: unknown, at: string, out: string[]) {
  if (typeof value === "string") {
    if (value.trim().toLowerCase() === "ok") out.push(at)
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      okValues(child, at ? `${at}.${key}` : key, out)
    }
  }
}

describe("admin messages", () => {
  it("has no bare OK label", () => {
    const found: string[] = []
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const json = JSON.parse(readFileSync(path.join(dir, file), "utf8"))
      const keys: string[] = []
      okValues(json, "", keys)
      found.push(...keys.map((key) => `${file}:${key}`))
    }
    expect(found).toEqual([])
  })
})
