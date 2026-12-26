import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { writeFixturePlace } from "@/test-utils/fixture-place"
import { frozenAnswer } from "./frozen-answers"

const paste = "<section><p>By boat</p></section>"
const answer = { fields: { first: { kind: "text" } }, sample: { first: "By boat" }, body: "<section />" }
let temp: string, answers: string

function writeAnswer(folder: string) {
  const to = join(folder, createHash("sha256").update(paste).digest("hex"))
  mkdirSync(to, { recursive: true })
  writeFileSync(join(to, "fields.json"), JSON.stringify(answer.fields))
  writeFileSync(join(to, "sample.json"), JSON.stringify(answer.sample))
  writeFileSync(join(to, "body.jsx"), answer.body)
}
// Every switch is on; each test turns one off.
beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), "frozen-")))
  answers = join(temp, "answers")
  mkdirSync(join(temp, "app"))
  writeAnswer(answers)
  writeFixturePlace(join(temp, "app"), "mother")
  vi.spyOn(process, "cwd").mockReturnValue(join(temp, "app"))
  vi.stubEnv("NODE_ENV", "development")
  vi.stubEnv("FORMULACMS_BLOCK_VERIFICATION", "1")
  vi.stubEnv("FORMULACMS_BLOCK_FROZEN_ANSWERS", answers)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(temp, { recursive: true, force: true })
})

it("finds the answer of exactly this paste in the source repository", () => {
  expect(frozenAnswer("frozen-answer", paste)).toEqual(answer)
  expect(frozenAnswer("frozen-answer", `${paste} `)).toBeUndefined()
})

it("is never reached by a site made from the starter, with every switch on", () => {
  writeFixturePlace(join(temp, "app"), "child")
  expect(frozenAnswer("frozen-answer", paste)).toBeUndefined()
})

it("needs development, its own switch under the new name and its own scenario", () => {
  for (const scenario of [undefined, null, "", "proposal", ["frozen-answer"]]) expect(frozenAnswer(scenario, paste)).toBeUndefined()
  vi.stubEnv("FORMULACMS_BLOCK_VERIFICATION", undefined)
  vi.stubEnv("NEXTCMS_BLOCK_VERIFICATION", "1")
  expect(frozenAnswer("frozen-answer", paste)).toBeUndefined()
  vi.stubEnv("FORMULACMS_BLOCK_VERIFICATION", "1")
  vi.stubEnv("NODE_ENV", "production")
  expect(frozenAnswer("frozen-answer", paste)).toBeUndefined()
})

it("reads no folder of the repository", () => {
  const inside = join(temp, "app", "answers")
  writeAnswer(inside)
  for (const folder of [inside, join(temp, "app"), "../answers"]) {
    vi.stubEnv("FORMULACMS_BLOCK_FROZEN_ANSWERS", folder)
    expect(() => frozenAnswer("frozen-answer", paste)).toThrow(/outside the repository/)
  }
  vi.stubEnv("FORMULACMS_BLOCK_FROZEN_ANSWERS", undefined)
  expect(frozenAnswer("frozen-answer", paste)).toBeUndefined()
})
