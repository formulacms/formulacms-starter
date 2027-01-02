import { expect, test } from "vitest"
import { isPackageName, packageOf } from "./package-name"

test.each(["sample-slider", "@gsap/react", "lodash.debounce", "JSONStream", "events", "3d-force-graph", "@types/three"])("%s is a name for the command", (name) => {
  expect(isPackageName(name)).toBe(true)
  expect(packageOf(`${name}/part`)).toBe(name)
})

test.each(["", ".", "..", "-g", "--global", "_hidden", "@scope", "@scope/", "@-s/x", "a b", "a;b", "a&&b", "$(id)", "`id`", "a\nb", "node:fs", "a@1.2.3", "node_modules", "favicon.ico", "café", "a".repeat(215)])("%j gives no command", (name) => {
  expect(isPackageName(name)).toBe(false)
  expect(packageOf(name)).toBe(name)
})
