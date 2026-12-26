import "server-only"

// Another version of a held copy, dark or with the styles of the site: one job for each copy, so a second window or a second
// press pays nothing. Like the rounds of a paste, the first answer and the repair each have a request of their own.

import { readFile } from "node:fs/promises"
import { heldAnswer, holdVersion } from "@/app/(sim)/block-sim/from-code/held"
import { assertLocalDevelopment } from "@/lib/assert-local-dev"
import { readDarkTable } from "@/lib/blocks/authoring/code/dark-version"
import { reasonOf } from "@/lib/blocks/authoring/code/emit"
import { repairFault, type RepairFault } from "@/lib/blocks/authoring/code/repair"
import { rootFile } from "@/lib/blocks/authoring/paths"
import { previewBlockSpecPersistence } from "@/lib/blocks/authoring/persist"
import { assertBlockWritesReady } from "@/lib/blocks/authoring/write-lock"
import { requireInstallationOwner } from "@/lib/owner-server"
import { asBlockWriteRefusal } from "@/lib/place"
import { BlockCreatorSetupError, prepareBlockCreatorRun } from "./ai-creator-run"
import { HOUR, notAnswered, refused, type PasteRound } from "./ai-paste-round"

type Copy = NonNullable<ReturnType<typeof heldAnswer>>
type Held = Extract<PasteRound, { status: "held" }>
/** `More`: what a version tells beside the held block. */
export type VersionRound<More> = Exclude<PasteRound, Held> | (Held & More)
export type Version<More> = {
  jobs: symbol
  /** For the log, and what its table gives. */
  name: string; gives: string
  refuses?: (copy: Copy) => boolean
  /** The text for AI. Undefined: nothing is open, so AI is not asked. */
  question: (copy: Copy, css: string, last?: { answer: string; faults: string[] }) => string | undefined
  /** `partly`: a body with faults is good too, after the repair. */
  read: (copy: Copy, css: string, table: Record<string, unknown>) => { body: string; faults: RepairFault[]; more: More; partly?: boolean }
}
type Job<More> = {
  until: number
  /** The round that runs now, or whose result nobody got yet, and how many requests wait for it. Infinity: AI answered, so no Cancel stops it. */
  running?: { round: Promise<VersionRound<More>>; stop: AbortController; waiting: number }
  last?: { answer: string; faults: RepairFault[] }
  done?: Held & More
}
/** On `globalThis`, because `next dev` loses the state of a module when it compiles again. */
function jobsOf<More>({ jobs }: Version<More>) {
  const scope = globalThis as unknown as Record<symbol, Map<string, Job<More>>>
  return (scope[jobs] ??= new Map())
}

/** `id`: the held copy. `again`: the repair, after an answer with faults. */
export async function runVersionRound<More>(version: Version<More>, id: string, again: boolean, signal: AbortSignal): Promise<VersionRound<More>> {
  assertLocalDevelopment("Block authoring in the admin")
  await requireInstallationOwner("Only the installation owner can author blocks.")
  const copy = heldAnswer(id)
  if (!copy || copy.copyOf || version.refuses?.(copy)) return notAnswered()
  const jobs = jobsOf(version)
  for (const [old, { until }] of jobs) if (until < Date.now()) jobs.delete(old)
  const job = jobs.get(id) ?? { until: copy.created + HOUR }
  jobs.set(id, job)
  // Cancel stopped this one, but its answer can have arrived just before.
  if (job.running?.stop.signal.aborted) await job.running.round
  if (job.done && heldAnswer(job.done.nonce)) return job.done
  // The repair is paid once: it needs the answer that it repairs.
  if (!job.running && again && !job.last) return notAnswered()
  const stop = new AbortController()
  const running = job.running ??= { waiting: 0, stop, round: oneRound(version, id, copy, job, stop.signal).catch((error: unknown) => {
    if (!running.waiting) {
      delete job.running
      return notAnswered()
    }
    console.error(`[block-creator] no ${version.name}: ` + (error instanceof Error ? error.message : String(error)))
    // Without an answer the repair is not used up.
    if (running.waiting === Infinity) delete job.last
    const told = error instanceof BlockCreatorSetupError ? error : asBlockWriteRefusal(error)
    return told ? refused(told.message, reasonOf(told)) : notAnswered()
  }) }
  running.waiting++
  // Cancel in one window leaves the job to the other.
  const leave = () => { if (!--running.waiting) running.stop.abort() }
  signal.addEventListener("abort", leave, { once: true })
  if (signal.aborted) leave()
  const round = await running.round
  signal.removeEventListener("abort", leave)
  signal.throwIfAborted()
  if (job.running === running) delete job.running
  return round
}

async function oneRound<More>(version: Version<More>, id: string, copy: Copy, job: Job<More>, signal: AbortSignal): Promise<VersionRound<More>> {
  const { last } = job
  // Save would refuse, so AI is not paid.
  assertBlockWritesReady()
  const css = await readFile(rootFile(process.cwd(), "app/globals.css"), "utf8")
  const prompt = version.question(copy, css, last && { answer: last.answer, faults: last.faults.map(({ line }) => line) })
  let text = "{}"
  if (prompt !== undefined) {
    const run = await prepareBlockCreatorRun("renderer-jsx")
    signal.throwIfAborted();
    ({ text } = await run({ systemPrompt: "Answer the request.", images: [], signal, prompt }))
  }
  // The answer is paid. From here Cancel stops nothing, and the next press gets what comes of it.
  job.running!.waiting = Infinity
  const table = readDarkTable(text)
  const { body, faults, more, partly } = table ? version.read(copy, css, table)
    : { body: copy.body, faults: [repairFault(["answer", "the answer", `one json object, ${version.gives}`, "another text"])] }
  if (more && (!faults.length || last && partly)) {
    const { savedBody } = await previewBlockSpecPersistence(copy.spec, { rendererBody: body })
    if (savedBody !== body) throw new Error(`Save would change the ${version.name}`)
    job.done = { status: "held", ...holdVersion(id, copy, body), ...more }
    delete job.last
    delete job.running
    return job.done
  }
  if (last) throw new Error(faults.map(({ line }) => line).join("\n"))
  job.last = { answer: text, faults }
  return { status: "next", id }
}
