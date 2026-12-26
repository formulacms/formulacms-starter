// Release 0.5.5 step 10, second part: one round of AI for a block from a description. No AI is called: every description
// and every answer here is written by hand. The engine under a round has its tests beside the round of a paste.
import { randomUUID } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { heldBlock } from "@/app/(sim)/block-sim/from-code/held"
import { BLOCK_INPUT_CAPS } from "@/lib/blocks/authoring/contracts"
import { readManifest } from "@/lib/blocks/authoring/registration"
import { anchor, bound, listOf, none, pair, rows, words } from "@/test-utils/link-blocks"
import { runPasteRound, type PasteRound } from "./ai-paste-round"
import { runPromptRound } from "./ai-prompt-round"
import { createHeldBlockAction } from "./create/actions"
import { POST } from "./create/ai-paste/route"

const mocks = vi.hoisted(() => ({ run: vi.fn(), prepare: vi.fn(), usage: vi.fn(), settings: vi.fn(), owner: vi.fn() }))
vi.mock("./ai-creator-run", async importOriginal => ({
  ...(await importOriginal<typeof import("./ai-creator-run")>()), prepareBlockCreatorRun: mocks.prepare,
}))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: mocks.owner }))
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(),
  fetchAuthQuery: (query: never, args: unknown) => getFunctionName(query) === "cms/settings:getSettings" ? mocks.settings() : mocks.usage(query, args),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("./gate", () => ({ runBlockGate: vi.fn() }))

// Each test runs in a project of its own, with the real checks, the real held files and the real writer.
const repository = process.cwd()
const free = { complete: true, archived: false, hasHistory: false, usageCount: 0 }
let root: string
beforeEach(() => {
  mocks.run.mockReset()
  mocks.prepare.mockReset().mockResolvedValue(mocks.run)
  mocks.owner.mockReset().mockResolvedValue({ authId: "owner" })
  mocks.usage.mockReset().mockResolvedValue(free)
  mocks.settings.mockReset().mockResolvedValue(null)
  root = mkdtempSync(join(tmpdir(), "prompt-round-"))
  mkdirSync(join(root, ".formulacms"))
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
  symlinkSync(join(repository, "node_modules"), join(root, "node_modules"), "dir")
  for (const path of ["package.json", "tsconfig.json", "app/globals.css", "convex/lib/blocks/primitives.ts", "convex/lib/blocks/fields.ts",
    "convex/lib/richtext", "convex/lib/blocks/index.ts", "lib/blocks/builder.ts", "lib/blocks/blocks.manifest.json",
    "components/blocks/block-registry.tsx"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(path, join(root, path), { recursive: true })
  }
  process.chdir(root)
})
afterEach(() => {
  process.chdir(repository)
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

/** An answer of AI: a title and people, each with a link that shows only an icon. */
const answer = ({ label = "FAQ", heading = "Ask our team", profile = "Page of [Name]", classes = "bg-surface", designOnly = undefined as unknown } = {}) => {
  const link = anchor("item0", 1, "primary.people[${index0}].", "text-brand",
    `<KitIcon ${bound("primary.people[${index0}].symbol", "size-5")} place="pasted" /><span className="sr-only">${words("primary.people[${index0}].link1Label")}</span>`)
  return `\`\`\`json
${JSON.stringify({ label, description: "Questions and who answers them.", icon: "Users", group: "faq", designOnly,
    fields: { heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle", level: 2 } } },
      people: listOf({ name: { kind: "text" }, symbol: { kind: "icon" }, ...pair(1) }) },
    sample: { heading, people: [{ name: "[Name]", symbol: "", link1Label: profile, link1: none }] } })}
\`\`\`

\`\`\`jsx
<section className="${classes}"><RichText ${bound("primary.heading", "text-title text-on-surface")} /><ul className="mt-6">${rows(0, "primary", "people", "py-2", words("primary.people[${index0}].name", "p") + link)}</ul></section>
\`\`\``
}
const says = (...texts: string[]) => { for (const text of texts) mocks.run.mockResolvedValueOnce({ text, modelId: "model" }) }
const asked = "A section with the title Ask our team and the people who answer, each with a link to their page."
const never = () => new AbortController().signal
const first = (described = asked, press: string = randomUUID(), signal = never()) => runPromptRound({ press, described }, signal)
const named = (name: string) => runPromptRound({ press: randomUUID(), described: asked, name }, never())
const idOf = (round: PasteRound) => {
  if (round.status !== "next") throw new Error(JSON.stringify(round))
  return round.id
}
const again = (round: PasteRound) => runPromptRound({ id: idOf(round) }, never())
const specOf = async (round: PasteRound) => {
  if (round.status !== "held") throw new Error(JSON.stringify(round))
  return (await heldBlock(round.nonce))!.spec
}
const prompt = (call: number) => (mocks.run.mock.calls[call]![0] as { prompt: string }).prompt
const heldFiles = () => {
  const folder = join(root, ".formulacms/local/from-code")
  return existsSync(folder) ? readdirSync(folder) : []
}
const noAnswer = { status: "refused", reasonInfo: { key: "code.noAnswer" } }
const refusal = (code: string) => ({ status: "refused", reasonInfo: { key: `prompt.refused.${code}` } })

// Real case: two descriptions that both say "FAQ".
it("holds a block that is saved only by Create, and a name that is taken before Create is refused without another call", async () => {
  says(answer(), answer(), answer())
  const [one, two] = [await first(), await first()]
  expect(prompt(0)).toContain(`<description>\n${asked}\n</description>`)
  expect(await specOf(one)).toMatchObject({ type: "faq", label: "FAQ", description: "Questions and who answers them.", icon: "Users", group: "faq" })
  expect((await specOf(two)).label).toBe("FAQ")
  const types = async () => (await readManifest(root)).map(({ type }) => type)
  expect(await types()).not.toContain("faq")
  if (one.status !== "held" || two.status !== "held") return

  expect(await createHeldBlockAction(one.nonce)).toMatchObject({ type: "faq" })
  expect(await createHeldBlockAction(two.nonce)).toMatchObject({ status: "refused", reason: "own", message: expect.stringContaining("faq") })
  expect((await types()).filter(type => type.startsWith("faq"))).toEqual(["faq"])
  expect(mocks.run).toHaveBeenCalledTimes(2)
  // The next one gets a name of its own at once.
  expect(await specOf(await first())).toMatchObject({ type: "faq-2", label: "FAQ 2" })
  // So does one that the site owner typed: it wins over the name of AI.
  says(answer({ label: "Questions" }), answer({ label: "Questions" }))
  expect(await specOf(await named(" FAQ "))).toMatchObject({ type: "faq-2", label: "FAQ 2" })
  expect(await specOf(await named("Our team"))).toMatchObject({ type: "our-team", label: "Our team" })
}, 30_000)

// Real case: the site owner types a name that no block can have. AI could not repair it.
it("refuses a typed name that no block can have, with the sentence of From code, before any call", async () => {
  expect(await named("a".repeat(62))).toMatchObject({ status: "refused", reasonInfo: { key: "code.nameLimit", values: { limit: 61 } } })
  expect(await named("a ".repeat(41))).toMatchObject({ status: "refused", reasonInfo: { key: "code.labelLimit", values: { limit: 80 } } })
  expect(mocks.prepare).not.toHaveBeenCalled()
})

// Real case: pnpm stopped while another block was saved. Create would refuse, so AI is not paid.
it("says before any call that a change to another block stopped before its end", async () => {
  mkdirSync(join(root, ".formulacms/local"), { recursive: true })
  const pending = { format: 1, block: "guard-rowan", startedAt: new Date().toISOString(), source: "interrupted", files: [] }
  writeFileSync(join(root, ".formulacms/local/block-change.pending.json"), JSON.stringify(pending))
  const reason = "A change to the block guard-rowan stopped before the end. To undo it, run pnpm blocks:recover."
  expect(await first()).toMatchObject({ status: "refused", reason, reasonInfo: { key: "write.pending", values: { block: "guard-rowan" } } })
  expect(mocks.prepare).not.toHaveBeenCalled()
})

// Real case: a site owner who writes in Japanese, or in any language without Latin letters, makes a second block.
it("gives each name without Latin letters a code name of its own, and the name keeps its letters", async () => {
  says(answer({ label: "お知らせ" }), answer({ label: "料金" }))
  const one = await first()
  expect(await specOf(one)).toMatchObject({ type: "section", label: "お知らせ" })
  expect(await createHeldBlockAction((one as { nonce: string }).nonce)).toMatchObject({ type: "section" })
  expect(await specOf(await first())).toMatchObject({ type: "section-2", label: "料金 2" })
  expect(mocks.run).toHaveBeenCalledTimes(2)
}, 30_000)

it("gives no name of a block that was deleted and still stands in the history of a page", async () => {
  mocks.usage.mockImplementation(async (_query, { type }) => ({ ...free, hasHistory: type !== "faq-3" }))
  says(answer())
  expect(await specOf(await first())).toMatchObject({ type: "faq-3", label: "FAQ 3" })
  expect(mocks.usage.mock.calls.map(([, { type }]) => type)).toEqual(["faq", "faq-2", "faq-3"])
}, 20_000)

// Real case: the description of a person card. convex/lib/blocks/profile.ts is a file of ours and no block.
it("gives no name whose file exists without a block, and asks AI once", async () => {
  cpSync(join(repository, "convex/lib/blocks/profile.ts"), join(root, "convex/lib/blocks/profile.ts"))
  says(answer({ label: "Profile" }))
  expect(await specOf(await first())).toMatchObject({ type: "profile-2", label: "Profile 2" })
  expect(mocks.run).toHaveBeenCalledTimes(1)
}, 20_000)

// Real case: a title that is not in the description stands in brackets, as our text for AI asks.
it("holds a title that starts with a bracket after one call, and saves the same words", async () => {
  says(answer({ heading: "[Title of the section]" }))
  const round = await first()
  const { preview } = await specOf(round)
  expect(JSON.parse((preview!.primary as { heading: string }).heading)).toMatchObject({ content: [{ type: "heading", content: [{ text: "[Title of the section]" }] }] })
  expect(await createHeldBlockAction((round as { nonce: string }).nonce)).toMatchObject({ type: "faq" })
  expect(readFileSync(join(root, "convex/lib/blocks/faq.ts"), "utf8")).toContain("[Title of the section]")
  expect(mocks.run).toHaveBeenCalledTimes(1)
}, 20_000)

// Real case: AI needs more than the 60 seconds that the login lives.
it("a login that ended while AI answered pays nothing again: the next request checks the name", async () => {
  const ended = new Error("[CONVEX Q(cms/blockLibrary)] Server Error")
  mocks.usage.mockRejectedValueOnce(ended)
  says(answer())
  const round = await first()
  expect(heldFiles()).toEqual([])
  expect((await specOf(await again(round))).label).toBe("FAQ")
  expect(mocks.run).toHaveBeenCalledTimes(1)

  mocks.usage.mockRejectedValue(ended)
  says(answer())
  // The sentence names the block, also when AI wrote the name.
  expect(await again(await first())).toMatchObject({ status: "refused", nameInfo: { key: "nameUnverified", name: "faq" } })
  expect(mocks.run).toHaveBeenCalledTimes(2)

  // A typed name that is taken waits with the answer, and is made free without a second paid call.
  mocks.usage.mockReset().mockImplementation(async (_query, { type }) => ({ ...free, hasHistory: type === "visit-us" })).mockRejectedValueOnce(ended)
  says(answer())
  expect(await specOf(await again(await named("Visit us")))).toMatchObject({ type: "visit-us-2", label: "Visit us 2" })
  expect(mocks.run).toHaveBeenCalledTimes(3)
}, 20_000)

// Real case: a list of people whose links show only an icon.
it("repairs a link without a name with the faults and the last answer", async () => {
  const wrong = answer({ profile: "" })
  says(wrong, answer())
  const round = await first()
  expect(Object.keys(round)).toEqual(["status", "id"])
  expect(heldFiles()).toEqual([])
  expect(await again(round)).toMatchObject({ status: "held", notCopied: [] })
  expect(prompt(1).startsWith(prompt(0).trimEnd())).toBe(true)
  expect(prompt(1)).toMatch(/<faults>\n[^<]*link1[^<]* needs content/)
  expect(prompt(1)).toContain(`<answer>\n${wrong}\n</answer>`)
  // The id is used up.
  expect(await again(round)).toMatchObject(noAnswer)
  expect(mocks.run).toHaveBeenCalledTimes(2)

  // The typed name goes through the repair, and is made free there.
  mocks.usage.mockImplementation(async (_query, { type }) => ({ ...free, hasHistory: type === "visit-us" }))
  says(wrong, answer())
  expect(await specOf(await again(await named("Visit us")))).toMatchObject({ type: "visit-us-2", label: "Visit us 2" })
  expect(mocks.run).toHaveBeenCalledTimes(4)
}, 20_000)

// Real case: the owner wrote in Settings what the site is about, and describes a block.
it("sends the facts of Settings with a description and its repair, and nothing that the browser says about the site", async () => {
  mocks.settings.mockResolvedValue({
    siteName: "Studio Nord", defaultLocale: "en", enabledLocales: ["en"], siteDescriptions: { en: "Piano lessons in Lyon" },
    aboutSite: "Ten lessons cost 340 €.", brandVoice: "Calm and simple.", contactPhone: "+33 4 72 00 00 00",
  })
  says(answer({ profile: "" }), answer())
  const round = await runPromptRound({ press: randomUUID(), described: asked, site: "Another site" } as never, never())
  expect(await again(round)).toMatchObject({ status: "held" })
  for (const call of [0, 1]) {
    expect(prompt(call)).toContain("\n<site>\nSite name: Studio Nord\nSite description: Piano lessons in Lyon\nAbout the site:\nTen lessons cost 340 €.\nVoice of the texts: Calm and simple.\n</site>\n")
    expect(prompt(call)).not.toMatch(/Another site|\+33/)
  }
  // Without settings a block is made as before.
  mocks.settings.mockResolvedValue(null)
  says(answer())
  expect(await first()).toMatchObject({ status: "held" })
  expect(prompt(2)).not.toContain("<site>")
}, 20_000)

// Real case: "A clock that counts down to the opening day". The clock is drawn, and the site owner reads that it does not run.
it("says that a script is missing when AI says it, also after a repair that leaves it out", async () => {
  says(answer({ designOnly: true }), answer(), answer({ designOnly: true, profile: "" }), answer(), answer({ designOnly: "yes" }), answer())
  expect(await first()).toMatchObject({ status: "held", designOnly: true })
  expect(await first()).not.toHaveProperty("designOnly")
  expect(await again(await first())).toMatchObject({ status: "held", designOnly: true })
  // Another value is a fault, and says nothing about the block.
  const round = await again(await first())
  expect(round.status).toBe("held")
  expect(round).not.toHaveProperty("designOnly")
  expect(prompt(5)).toMatch(/<faults>\nanswer \| "designOnly" \| [^\n]*"yes"\n<\/faults>/)
}, 30_000)

it("stops after the third wrong answer", async () => {
  says("Here is your block.", answer({ profile: "" }), answer({ classes: "bg-(--nobody)" }))
  expect(await again(await again(await first()))).toMatchObject(refusal("notCreated"))
  expect(mocks.run).toHaveBeenCalledTimes(3)
  expect(heldFiles()).toEqual([])
}, 20_000)

it("gives the code of a refusal, and takes another code for a wrong answer", async () => {
  const refuses = (code: string) => `\`\`\`json\n{ "refused": "${code}" }\n\`\`\``
  says(refuses("siteHeaderFooter"), refuses("tooHard"), answer())
  expect(await first("The header of our site with a wide menu.")).toMatchObject(refusal("siteHeaderFooter"))
  const round = await first()
  expect(await again(round)).toMatchObject({ status: "held" })
  expect(prompt(2)).toMatch(/<faults>\n[^<]*siteHeaderFooter[^<]*"tooHard"\n<\/faults>/)
}, 20_000)

it("asks nothing for an empty description or one above the limit", async () => {
  expect(await first(" \n ")).toMatchObject(refusal("notBlock"))
  expect(await first("a".repeat(BLOCK_INPUT_CAPS.described + 1))).toMatchObject(refusal("notCreated"))
  expect(mocks.prepare).not.toHaveBeenCalled()
  says('{ "refused": "notBlock" }')
  expect(await first("a".repeat(BLOCK_INPUT_CAPS.described))).toMatchObject(refusal("notBlock"))
  expect(mocks.run).toHaveBeenCalledTimes(1)
})

it("asks nothing for somebody else than the owner, and says what is missing when AI is off or does not answer", async () => {
  mocks.owner.mockRejectedValueOnce(new Error("Only the installation owner can author blocks."))
  await expect(first()).rejects.toThrow("Only the installation owner")
  expect(mocks.prepare).not.toHaveBeenCalled()

  const { BlockCreatorSetupError } = await import("./ai-creator-run")
  mocks.prepare.mockRejectedValueOnce(new BlockCreatorSetupError("AI is not enabled. You can enable it here."))
  expect(await first()).toMatchObject({ status: "refused", reasonInfo: { key: "code.diagnostic", values: { detail: "AI is not enabled. You can enable it here." } } })
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  // Real case: the error of a provider repeats the request.
  mocks.run.mockImplementationOnce(async ({ prompt }: { prompt: string }) => { throw new TypeError(`Refused: ${prompt}`) })
  expect(await first()).toMatchObject(noAnswer)
  expect(log.mock.calls).toEqual([["[block-creator] no answer for a description: TypeError"]])
})

it("holds nothing and starts no next round when it is cancelled while AI answers or just after", async () => {
  const during = new AbortController()
  mocks.run.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason))
    during.abort()
  }))
  const stopped = ({ signal }: AbortController) => first(asked, randomUUID(), signal).then(round => ({ round }), (error: unknown) => error)
  expect(await stopped(during)).toBe(during.signal.reason)

  // After a right answer, and after one with a fault, while the block is checked. The name is asked just before.
  for (const text of [answer(), answer({ profile: "" })]) {
    const late = new AbortController()
    says(text)
    mocks.usage.mockImplementationOnce(async () => { setTimeout(() => late.abort()); return free })
    expect(await stopped(late)).toBe(late.signal.reason)
  }
  expect(heldFiles()).toEqual([])
  expect(mocks.run).toHaveBeenCalledTimes(3)
}, 20_000)

it("an id of a description starts no round of a paste, and the reverse, and stays good for its own", async () => {
  says(answer({ profile: "" }), "Here is your block.", answer())
  const described = await first()
  const pasted = await runPasteRound({ press: randomUUID(), pasted: ['<section class="p-4"><p>Open daily</p></section>', "Hours", "as-pasted"] }, never())
  expect(await runPasteRound({ id: idOf(described) }, never())).toMatchObject({ status: "refused", reasonInfo: { key: "code.noAnswer" } })
  expect(await runPromptRound({ id: idOf(pasted) }, never())).toMatchObject(noAnswer)
  expect(mocks.run).toHaveBeenCalledTimes(2)
  expect(await again(described)).toMatchObject({ status: "held" })
}, 20_000)

it("the route takes a description and its repair, and one press that arrives twice pays once", async () => {
  const send = async (body: object) => {
    const response = await POST(new Request("http://localhost:3000/admin/blocks/create/ai-paste", {
      method: "POST", body: JSON.stringify(body), headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" },
    }))
    return response.status === 200 ? await response.json() as PasteRound : response.status
  }
  says(answer({ profile: "" }), answer())
  const press = { press: randomUUID(), described: asked, name: "Our team" }
  const both = await Promise.all([send(press), send(press)]) as PasteRound[]
  expect(both.map(({ status }) => status).sort()).toEqual(["next", "refused"])
  const round = both.find(({ status }) => status === "next")!
  expect(await specOf(await send({ id: idOf(round) }) as PasteRound)).toMatchObject({ label: "Our team" })
  expect(mocks.run).toHaveBeenCalledTimes(2)
  for (const body of [{ described: asked }, { press: "", described: asked }, { press: randomUUID(), described: [asked] }, { press: randomUUID(), described: asked, name: 1 }])
    expect(await send(body)).toBe(400)
}, 20_000)
