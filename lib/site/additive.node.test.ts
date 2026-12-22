import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { appendMissing, applyAdditive, planAdditive } from "./additive"
import * as record from "./record"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function fixture(text: string) {
  const root = mkdtempSync(join(tmpdir(), "site-additive-"))
  roots.push(root)
  mkdirSync(join(root, "site/styles"), { recursive: true })
  writeFileSync(join(root, "site/styles/tokens.css"), text)
  return root
}
const light = { file: "site/styles/tokens.css", selector: "[data-public-ui]", entries: [{ name: "--new", value: "1" }] }
const dark = { ...light, selector: ".dark [data-public-ui]", entries: [{ name: "--new", value: "2" }] }

test("one new name is added under light and dark selectors and a second run changes nothing", () => {
  const original = "/* owner */\n"
  const root = fixture(original)
  expect(planAdditive(root, [light, dark])).toHaveLength(1)
  const write = vi.spyOn(record, "writeFileDurably")
  try {
    expect(applyAdditive(root, [light, dark], () => {})).toEqual([light.file])
    expect(write).toHaveBeenCalledTimes(1)
  } finally {
    write.mockRestore()
  }
  const output = `${original}\n[data-public-ui] {\n  --new: 1;\n}\n\n.dark [data-public-ui] {\n  --new: 2;\n}\n`
  expect(readFileSync(join(root, light.file), "utf8")).toBe(output)
  expect(applyAdditive(root, [light, dark], () => {})).toEqual([])
  expect(readFileSync(join(root, light.file), "utf8")).toBe(output)
})

test("an owner declaration under any selector wins for both specs", () => {
  const original = ":root { --new: owner; }\n"
  const root = fixture(original)
  expect(applyAdditive(root, [light, dark], () => {})).toEqual([])
  expect(readFileSync(join(root, light.file), "utf8")).toBe(original)
})

test("the same selector and name planned twice is added only once", () => {
  const root = fixture("/* owner */\n")
  const sameSelector = { ...light, selector: "  [data-public-ui]  " }
  expect(applyAdditive(root, [light, sameSelector], () => {})).toEqual([light.file])
  expect(readFileSync(join(root, light.file), "utf8")).toBe("/* owner */\n\n[data-public-ui] {\n  --new: 1;\n}\n")
})

test("one spec keeps the existing output exactly", () => {
  expect(appendMissing("[data-public-ui] { --own: 7; }\n", light).text)
    .toBe("[data-public-ui] { --own: 7; }\n\n[data-public-ui] {\n  --new: 1;\n}\n")
})

test("the additive step does not create a missing file", () => {
  const root = fixture("unchanged")
  const missing = { ...light, file: "site/styles/missing.css" }
  expect(applyAdditive(root, [missing], () => {})).toEqual([])
  expect(() => readFileSync(join(root, missing.file))).toThrow()
})
