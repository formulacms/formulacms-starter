import { GIT_OID, RECIPE_VERSION, SHA256 } from "../setup/creation-receipt"

/**
 * What the updates did to a site. The two records of the installer say how the
 * site was made and never change; this one starts with the first update.
 */
export const UPDATE_RECORD_FILE = ".formulacms/update.json"

export type RecordedRelease = { version: string; engineSha: string; digest: string; lockSha256: string }
/** A file, or one point of package.json, that an update left as it was. A file has its three fingerprints, a point its three values. */
export type OpenPoint = { path: string; point?: string[]; why: string; old?: unknown; new?: unknown; site?: unknown }
export type UpdateRecord = {
  format: "formulacms.update-record"
  schemaVersion: 1
  /** False until every open point, every file to look at and the rest of the work is done. */
  finished: boolean
  /** Each update of this site, the first one first. `start` is the commit that it began from. */
  updates: { from: RecordedRelease; to: RecordedRelease; when: string; start: string }[]
  /** Files of the present release that this site never got: the installer leaves them out. */
  notCopied: string[]
  open: OpenPoint[]
  /** Files that Git merged from both sides. Somebody must look at them. */
  look: string[]
  todo: string[]
}

/** What is left once the open points are solved, in this order. The two writing steps come first: a step counts only for the files that it was done on. */
export const WRITING_STEPS = ["lock file", "generated files"]
/** The checks that need no backend: the command of the site, and the line of its answer that names the first error. */
export const CHECKS: { name: string; command: string[]; error?: RegExp }[] = [
  { name: "factories", command: ["check:factories"] },
  { name: "block coverage", command: ["check:blocks:coverage"], error: /^Block field coverage (failed|unverified)/ },
  { name: "tokens", command: ["check:tokens"] },
  { name: "lint", command: ["lint", "--quiet"], error: /^\d+:\d+\s+error\b/ },
  { name: "type check", command: ["typecheck"], error: /\berror TS\d+/ },
  // The new release brings its own list, in its package.json.
  { name: "tests", command: ["test:update"], error: /^FAIL\b/ },
]
/** The owner looks at their own pages in the copy and says yes. */
export const LOOK_STEP = "look of the owner"
export const UPDATE_STEPS = [...WRITING_STEPS, ...CHECKS.map((check) => check.name), LOOK_STEP]

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string")
const isRelease = (value: unknown): value is RecordedRelease =>
  isObject(value) && RECIPE_VERSION.test(String(value.version)) && GIT_OID.test(String(value.engineSha)) && SHA256.test(String(value.digest)) && SHA256.test(String(value.lockSha256))

export function parseUpdateRecord(text: string): UpdateRecord {
  const value = JSON.parse(text) as UpdateRecord
  const fits = isObject(value) && value.format === "formulacms.update-record" && value.schemaVersion === 1 && typeof value.finished === "boolean"
    && Array.isArray(value.updates) && value.updates.length > 0
    && value.updates.every((step, index, all) => isObject(step) && isRelease(step.from) && isRelease(step.to) && GIT_OID.test(String(step.start)) && !Number.isNaN(Date.parse(step.when)) && (index === 0 || all[index - 1]!.to.lockSha256 === step.from.lockSha256))
    && isList(value.notCopied) && isList(value.look) && isList(value.todo)
    && Array.isArray(value.open) && value.open.every((point) => isObject(point) && typeof point.path === "string" && typeof point.why === "string")
  if (!fits) throw new Error(`${UPDATE_RECORD_FILE} is not a record that this release understands.`)
  return value
}

/** The word alone finishes nothing: an update with a point that is still named is not finished. */
export const isFinished = ({ finished, open, look, todo }: UpdateRecord) => finished && [open, look, todo].every((list) => list.length === 0)

/** Do the updates lead from the release with the first lock to the one with the second? */
export function updatesLead(record: UpdateRecord, firstLock: string, lastLock: string): boolean {
  return record.updates[0]!.from.lockSha256 === firstLock && record.updates.at(-1)!.to.lockSha256 === lastLock
}
