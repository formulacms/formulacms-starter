import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { date, group, list, text, type Primitive } from "../../convex/lib/blocks/primitives"
import { readRemovals, REMOVED_FIELDS_PATH, removedPaths, withRemovals } from "./removed-fields"

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "removed-fields-")); mkdirSync(join(root, "site")) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const before = {
  primary: group({ title: text(), subtitle: text(), when: text(), speaker: group({ name: text(), role: text() }), days: list(group({ day: text(), note: text() })) }),
  items: list(group({ room: text(), floor: text() })),
}
const fields = before.primary.config.fields as Record<string, Primitive>
const update = (after: Parameters<typeof removedPaths>[2]) => removedPaths("event", before, after)

test("a removed field gets one line, also in a group, in a list and with everything in it", () => {
  const paths = update({
    primary: group({ title: text(), when: text(), speaker: group({ name: text() }), days: list(group({ day: text() })) }),
    items: list(group({ room: text() })),
  })
  expect(paths).toEqual(["primary.subtitle", "primary.speaker.role", "primary.days.note", "items.floor"])
  const { title, subtitle, when, days } = fields
  expect(update({ primary: group({ title: title!, subtitle: subtitle!, when: when!, days: days! }) })).toEqual(["primary.speaker", "items"])
  expect(readRemovals(root)).toEqual([])
  writeFileSync(join(root, REMOVED_FIELDS_PATH), withRemovals(root, "card", ["primary.note"]))
  writeFileSync(join(root, REMOVED_FIELDS_PATH), withRemovals(root, "event", paths))
  const lines = readRemovals(root)
  expect(lines.map(({ block, path }) => `${block} ${path}`)).toEqual(["card primary.note", ...paths.map((path) => `event ${path}`)])
  expect(new Set(lines.map(({ id }) => id)).size).toBe(5)
})

test("a field keeps its type, also in a group, in a list and in the list of the block", () => {
  const change = (more: Record<string, Primitive>) => () => update({ ...before, primary: group({ ...fields, ...more }) })
  expect(change({ when: date() })).toThrow('The field "When" of the block "Event" keeps its type. Add a new field with another name first, then remove this one.')
  expect(change({ speaker: text() })).toThrow('"Speaker"')
  expect(change({ days: list(group({ day: date(), note: text() })) })).toThrow('"Days > Day"')
  expect(change({ days: list(text()) })).toThrow('"Days"')
  expect(() => update({ ...before, items: list(text()) })).toThrow('"Items"')
  // A label, a limit and the required mark are not the type.
  expect(change({ when: text({ maxLength: 5 }).optional() })()).toEqual([])
})

test("a field that takes the place of another one is refused, also in a group, in a list and in the list of the block", () => {
  const { subtitle, ...rest } = fields
  const replace = (more: Record<string, Primitive>, labels = {}) => () => removedPaths("event", before, { ...before, primary: group({ ...rest, ...more }) }, labels)
  expect(replace({ intro: subtitle! }, { "primary.subtitle": { en: "Lead", fr: "Chapeau" } }))
    .toThrow('This update removes "Lead" (subtitle) and adds "Intro" (intro). To change only the name that you see, keep the field subtitle and change its label "primary.subtitle" in fieldLabels')
  expect(replace({ subtitle: subtitle!, speaker: group({ name: text(), job: text() }) })).toThrow('"primary.speaker.role"')
  expect(replace({ subtitle: subtitle!, days: list(group({ day: text(), remark: text() })) })).toThrow('"primary.days[].note"')
  expect(() => update({ ...before, items: list(group({ room: text(), level: text() })) })).toThrow('"items[].floor"')
  // One field goes and one of another type comes: that is no other name.
  expect(replace({ start: date() })()).toEqual(["primary.subtitle"])
})

test.each(["[", "{}", '[{"id":"a"}]'])("the file %s is refused", (source) => {
  writeFileSync(join(root, REMOVED_FIELDS_PATH), source)
  expect(() => readRemovals(root)).toThrow("site/removed-fields.json cannot be read. No words were deleted.")
})
