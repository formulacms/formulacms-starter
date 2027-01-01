// Release 0.5.5 step 9, merge 4b: one round of AI for a pasted section. The provider is a fake one under the real engine,
// so no AI is called. Every section and every answer here is written by hand.
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { getFunctionName, type FunctionReference } from "convex/server"
import { ConvexError } from "convex/values"
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { dropAnswer, heldAnswer, holdAnswer } from "@/app/(sim)/block-sim/from-code/held"
import type { AdapterGenerationRequest } from "@/lib/ai/execution-contract"
import { anchor, bound, none, pair, words } from "@/test-utils/link-blocks"
import { SERVER_ACTION_BODY_LIMIT_BYTES } from "@/lib/server-action-body-limit"
import { runSubscriptionCliProcess, type SpawnSubscriptionCli } from "@/scripts/lib/subscription-cli-process"
import { writeHtml } from "@/lib/blocks/authoring/code/react-html"
import * as siteStyles from "@/lib/blocks/authoring/code/site-styles"
import * as siteOutputs from "@/lib/site/generated-outputs"
import * as persist from "@/lib/blocks/authoring/persist"
import * as creatorRun from "./ai-creator-run"
import { runDarkRound } from "./ai-dark-round"
import { runPasteRound, type PasteRound } from "./ai-paste-round"
import { runSiteRound } from "./ai-site-round"
import { POST } from "./create/ai-paste/route"

const mocks = vi.hoisted(() => ({
  generate: vi.fn(), signedIn: vi.fn(), owner: vi.fn(), settings: vi.fn(), mutation: vi.fn(), runTool: vi.fn(), selection: vi.fn(), usage: vi.fn(),
}))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: mocks.owner }))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: (query: FunctionReference<"query">, input: object) =>
    (getFunctionName(query) === "auth:isAuthenticated" ? mocks.signedIn
      : getFunctionName(query).endsWith("getBlockUsageSummary") ? mocks.usage : mocks.settings)(query, input),
  fetchAuthMutation: mocks.mutation,
}))
vi.mock("@/convex/lib/localAiAuditProof", async importOriginal => ({
  ...(await importOriginal<typeof import("@/convex/lib/localAiAuditProof")>()), signLocalAiAudit: async () => { throw new Error("no secret here") },
}))
const site = vi.hoisted(() => ({ modes: "both" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return site.modes } }))
// Settings has an API connection for the Block creator, and no local tool.
vi.mock("@/lib/local-request", () => ({ isLocalToolRequest: async () => true }))
vi.mock("@/scripts/lib/dev-ai-selection", async importOriginal => ({
  ...(await importOriginal<typeof import("@/scripts/lib/dev-ai-selection")>()), readDevAiSelection: mocks.selection,
}))
// For the test with a local tool: a stand-in command in place of Claude Code.
vi.mock("@/lib/ai/local-block-creator-readiness.server", () => ({
  resolveLocalBlockCreatorReadiness: async (choice: object) => ({ ready: true, choice }),
}))
vi.mock("@/lib/ai/local-tool-funding", () => ({ fundingForAuditEngine: async () => "plan" }))
vi.mock("@/scripts/lib/ai-engine", async importOriginal => {
  const engines = await importOriginal<typeof import("@/scripts/lib/ai-engine")>()
  return { ...engines, createEngine: (id: "claude", options: object) =>
    engines.createEngine(id, { ...options, claudeDeps: { runProcess: mocks.runTool } }) }
})
vi.mock("@/app/(sim)/block-sim/from-code/held", async importOriginal => {
  const held = await importOriginal<typeof import("@/app/(sim)/block-sim/from-code/held")>()
  return { ...held, holdAnswer: vi.fn(held.holdAnswer) }
})
// The HTML that is written from a React paste, so that a test can make a fault in it.
vi.mock("@/lib/blocks/authoring/code/react-html", async importOriginal => {
  const html = await importOriginal<typeof import("@/lib/blocks/authoring/code/react-html")>()
  return { ...html, writeHtml: vi.fn(html.writeHtml) }
})
vi.mock("@/lib/local-api-keys-file", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/local-api-keys-file")>()),
  readLocalApiKeys: () => ({ anthropic: "not-a-key" }),
  localProviderKeyPresenceNow: () => ({ anthropic: true, openai: false, openrouter: false }),
}))
vi.mock("@/scripts/lib/local-api-model-catalog", async () => {
  const { BUNDLED_MODEL_CATALOG } = await import("@/lib/ai/model-catalog")
  return { fetchLocalApiModelCatalog: async () => BUNDLED_MODEL_CATALOG }
})
vi.mock("@/lib/ai/adapters/anthropic-api", () => ({
  createAnthropicGenerationAdapter: () => ({ provider: "anthropic", generate: mocks.generate }),
}))
// Redirect only the folder of the held answers, and the record of an unfinished change to a block.
const root = mkdtempSync(join(tmpdir(), "paste-round-"))
const unfinished = join(root, "block-change.pending.json")
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return { ...paths, rootFile: (base: string, name: string) =>
    /^\.(formulacms\/local|nextcms)\/from-code\//.test(name) ? paths.rootFile(root, `held/${basename(name)}`)
      : basename(name) === basename(unfinished) ? unfinished : paths.rootFile(base, name) }
})

const unused = { complete: true, archived: false, hasHistory: false, usageCount: 0 }
const tuple = { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "low" } }
beforeEach(() => {
  mocks.generate.mockReset()
  mocks.signedIn.mockReset().mockResolvedValue(true)
  mocks.owner.mockReset().mockResolvedValue({ authId: "owner" })
  mocks.usage.mockReset().mockResolvedValue(unused)
  mocks.selection.mockReset().mockReturnValue({ version: 3, engine: "openrouter" })
  mocks.settings.mockReset().mockResolvedValue({
    provider: "anthropic", tuple, instructions: "", catalog: [], defaults: {},
    choices: { anthropic: [{ model: tuple.model, name: "Model", efforts: ["low"], providerDefault: "low" }], openai: [], openrouter: [] },
  })
  mocks.mutation.mockReset().mockImplementation(async (reference: FunctionReference<"mutation">, { request }) =>
    getFunctionName(reference).endsWith("admitLocalAttempt")
      ? { admitted: true, attemptKey: request.attemptKey, estimateMicros: 1, priceRevision: "test" } : {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  // The answers in this file are made for the colours of formulacms, and a site has its own.
  vi.spyOn(siteOutputs, "siteCss").mockReturnValue(readFileSync("app/globals.css", "utf8"))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(join(root, "held"), { recursive: true, force: true })
  rmSync(unfinished, { force: true })
})
afterAll(() => rmSync(root, { recursive: true }))

const paste = `
<section class="bg-slate-50 p-4">
  <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M4 4h9"/></svg>
  <p class="text-slate-900">Our crew</p>
  <p id="hours" class="text-sm">Open daily</p>
</section>
`
/** The answer of AI, right or with other words than the paste. */
const answer = ({ heading = "Our crew", copy = "Open daily" } = {}) => `\`\`\`json
${JSON.stringify({ fields: { icon1: { kind: "icon" }, heading: { kind: "text" }, copy: { kind: "text" } }, sample: { icon1: "", heading, copy }, lost: [], unknown: [] })}
\`\`\`

\`\`\`jsx
<section className="bg-slate-50 p-4">
  <KitIcon ${bound("primary.icon1", "size-5")} place="pasted" />
  ${words("primary.heading", "p", "text-slate-900")}
  ${words("primary.copy", "p", "text-sm")}
</section>
\`\`\``
const says = (text: string, finishReason = "stop") => ({ text, finishReason, actualModel: tuple.model, usage: { inputTokens: 1, outputTokens: 1 } })
const first = (code = paste, signal = new AbortController().signal) => runPasteRound({ press: randomUUID(), pasted: [code, " Crew ", "as-pasted"] }, signal)
const again = (round: PasteRound, signal = new AbortController().signal) => {
  if (round.status !== "next") throw new Error(JSON.stringify(round))
  return runPasteRound({ id: round.id }, signal)
}
const prompt = (call: number) => (mocks.generate.mock.calls[call]![0] as { input: { messages: { content: { text: string }[] }[] } }).input.messages[0]!.content[0]!.text
const heldFiles = () => existsSync(join(root, "held")) ? readdirSync(join(root, "held")) : []
/** The product puts the drawing of an icon into its field: AI gets the svg as that of a package icon, on the same lines. */
const withoutShapes = (code: string) => code.replace(/(<svg[^>]*>)([^]*?)(?=<\/svg>)/g, (_, open: string, shapes: string) => `${open}<path d="M0 0"></path>${shapes.replace(/[^\n]/g, "")}`)
/** The spending record: what was admitted, and how each attempt ended. */
const record = () => mocks.mutation.mock.calls.map(([reference, { request, outcome }]) => request ? "admitted" : `${getFunctionName(reference).split(":")[1]} ${outcome}`)
const noAnswer = { status: "refused", reason: "AI did not answer. Try again.", reasonInfo: { key: "code.noAnswer" } }
const useSnapshot = { status: "refused", reason: "This section can't be copied. Use Snapshot instead.", reasonInfo: { key: "code.noTailwind" } }

it("holds the block of a right answer", async () => {
  mocks.generate.mockResolvedValueOnce(says(answer()))
  const round = await first()
  // An icon field writes aria-hidden itself. A field takes no id: no visitor sees that, so the list is empty.
  expect(round).toMatchObject({ status: "held", notCopied: [] })
  if (round.status !== "held") return
  expect(heldAnswer(round.nonce)).toMatchObject({ paste, name: "Crew", look: "as-pasted", spec: { type: "crew" } })
  expect(mocks.generate.mock.calls[0]![0]).toMatchObject({ instructions: "Answer the request." })
  expect(paste).toContain("<path")
  expect(prompt(0)).toContain(`<code>\n${withoutShapes(paste.trim())}\n</code>`)
  expect(record()).toEqual(["admitted", "settleLocalAttempt completed"])
}, 20_000)

it("keeps the script of a paste beside its block, also in the dark version, and AI never sees it", async () => {
  const script = `const hours = document.getElementById("hours")\nhours.addEventListener("click", () => hours.classList.toggle("font-bold"))`
  mocks.generate.mockResolvedValueOnce(says(answer().replace('"text-sm"', '"js-1 text-sm"'))).mockResolvedValueOnce(says('{ "1": "dark:bg-slate-900", "3": "dark:text-white" }'))
  const round = await first(`${paste}<script>\n${script}\n</script>`)
  expect(round).toMatchObject({ status: "held", notCopied: [], hasScript: true })
  if (round.status !== "held") return
  expect(prompt(0)).not.toMatch(/classList|id="hours"/)
  const kept = { wiring: { "js-1": [{ attributes: { id: "hours" } }] }, source: expect.stringContaining(script), packages: [] }
  expect(heldAnswer(round.nonce)).toMatchObject({ script: kept })
  const dark = await runDarkRound({ dark: round.nonce, again: false }, new AbortController().signal)
  expect(dark).toMatchObject({ status: "held", hasScript: true })
  if (dark.status === "held") expect(heldAnswer(dark.nonce)).toMatchObject({ script: kept })
}, 20_000)

it("keeps the CSS of a paste beside its block, also in its other versions, and AI never sees it", async () => {
  const code = `<style>
html { font-size: 62.5%; }
.container { max-width: 900px; padding: 4rem; }
.flex { display: grid; grid-template-columns: 2fr 1fr; }
.box { border: 2px solid #b45309; }
.card { padding: 1.6rem; background: white; }
.card:nth-child(2) { background: #fde68a; }
.p-4 { padding: 4px; }
.btn { display: inline-block; padding: 1rem 2rem; color: white; }
.bg-primary { background: #b45309; }
.note { margin-top: 2rem; }
.card.active { box-shadow: 0 0 0 4px #b45309; }
</style>
<div class="container">
  <div class="flex">
    <div class="card box"><h2>Fresh bread every morning</h2><p class="p-4">Baked in our own oven.</p><a href="#" class="btn bg-primary">See the shop</a></div>
    <div class="card box"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='200'/%3E" alt="Bread"><p>Second card</p></div>
  </div>
  <p class="note">Hidden by the script</p>
</div>
<script>document.querySelector(".note").classList.add("hidden"); document.querySelector(".card").classList.add("active")</script>`
  const fields = { heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle", level: 2 } } }, intro: { kind: "text" }, ...pair(1), photo: { kind: "image" }, second: { kind: "text" }, note: { kind: "text" } }
  const sample = { heading: "Fresh bread every morning", intro: "Baked in our own oven.", link1: none, link1Label: "See the shop", photo: { alt: "Bread" }, second: "Second card", note: "Hidden by the script" }
  const body = `<section className="tag-body"><div className="own-container"><div className="own-flex">
    <div className="js-1 card box"><RichText ${bound("primary.heading", "tag-h2")} />${words("primary.intro", "p", "tag-p own-p-4")}${anchor("primary", 1, "primary.", "btn own-bg-primary")}</div>
    <div className="js-1 card box"><KitImage ${bound("primary.photo", "tag-img")} />${words("primary.second", "p", "tag-p")}</div>
  </div>${words("primary.note", "p", "js-2 tag-p note")}</div></section>`
  mocks.generate.mockResolvedValueOnce(says(`\`\`\`json\n${JSON.stringify({ fields, sample, lost: [], unknown: [] })}\n\`\`\`\n\`\`\`jsx\n${body}\n\`\`\``))
  const round = await first(code)
  expect(round).toMatchObject({ status: "held", notCopied: [], hasScript: true })
  if (round.status !== "held") return
  expect(prompt(0)).toContain("CSS, not Tailwind.")
  expect(prompt(0)).not.toMatch(/62\.5%|#fde68a|classList/)
  const held = heldAnswer(round.nonce)
  expect(held).toMatchObject({ css: { source: expect.stringContaining('.card:nth-child(2) { background: #fde68a; }'), fonts: [] }, script: { packages: [] } })
  // Their classes have no colours that AI or the site could change, so AI is not paid.
  for (const other of [await runDarkRound({ dark: round.nonce, again: false }, new AbortController().signal), await runSiteRound({ site: round.nonce, again: false }, new AbortController().signal)]) {
    expect(other.status).toBe("held")
    if (other.status === "held") expect(heldAnswer(other.nonce)).toMatchObject({ body: held!.body, css: held!.css })
  }
  expect(mocks.generate).toHaveBeenCalledOnce()
}, 20_000)

it("makes a block of what stands beside a table, and names the table once, also with the dark version", async () => {
  const table = '\n  <div class="p-2"><table class="w-full"><tr><td><input type="radio" name="plan"> 9 euros</td></tr>\n<tr><td><input type="radio" name="plan"> 19 euros</td></tr></table></div>'
  const code = paste.replace("</svg>", `</svg>${table}`)
  mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Open today" }))).mockResolvedValueOnce(says(answer()))
  const round = await again(await first(code))
  const notCopied = [{ key: "table" }]
  expect(round).toMatchObject({ status: "held", notCopied })
  if (round.status !== "held") return
  // AI reads the rest, in the first answer and in the repair, and the lines keep their numbers.
  for (const call of [0, 1]) expect(prompt(call)).not.toMatch(/19 euros|name="plan"/)
  expect(prompt(1)).toContain("line 6 of the paste")
  expect(heldAnswer(round.nonce)).toMatchObject({ paste: code, notCopied, spec: { type: "crew" } })

  mocks.generate.mockResolvedValueOnce(says('{ "1": "dark:bg-slate-900", "3": "dark:text-white" }'))
  const dark = () => runDarkRound({ dark: round.nonce, again: false }, new AbortController().signal)
  expect(await dark()).toMatchObject({ status: "held", notCopied })
  // The second time it comes from the store.
  expect(await dark()).toMatchObject({ status: "held", notCopied })
  expect(mocks.generate).toHaveBeenCalledTimes(3)
}, 20_000)

it("tells AI where the buttons without words stand that only a script needs", async () => {
  mocks.generate.mockResolvedValueOnce(says(answer()))
  expect(await first(paste.replace("</section>", '<button aria-expanded="false">\n<svg></svg>\n</button>\n</section>'))).toMatchObject({ status: "held" })
  expect(prompt(0)).toContain("\n- the <button> in lines 5 to 7\n")
}, 20_000)

it("names such a button by its line below a part that was cut, and never one that AI does not see", async () => {
  mocks.generate.mockResolvedValueOnce(says(answer()))
  const form = '<form class="p-2">\n<input type="file"><button aria-expanded="false"></button>\n</form>\n'
  const code = paste.trim().replace("  <svg", `${form}<div hidden>${form}</div>\n  <svg`)
    .replace("</section>", '<button aria-expanded="false">\n<svg></svg>\n</button>\n</section>')
  expect(await first(code)).toMatchObject({ status: "held" })
  expect(code.split("\n").slice(11, 14)).toEqual(['<button aria-expanded="false">', "<svg></svg>", "</button>"])
  const [, seen] = /<code>\n([^]*)\n<\/code>/.exec(prompt(0))!
  expect(seen!.split("\n").slice(11, 14)).toEqual(code.split("\n").slice(11, 14))
  expect(seen).not.toMatch(/form|input/)
  expect(prompt(0).match(/^- the <.*/gm)).toEqual(["- the <button> in lines 12 to 14"])
}, 20_000)

it("repairs a fault with the whole input, the fault and the last answer", async () => {
  mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Open today" }))).mockResolvedValueOnce(says(answer()))
  const round = await first()
  expect(Object.keys(round)).toEqual(["status", "id"])
  expect(heldFiles()).toEqual([])
  expect(await again(round)).toMatchObject({ status: "held" })
  expect(prompt(1).startsWith(prompt(0).trimEnd())).toBe(true)
  // Line 4 of the text that AI got, which is line 5 of the paste.
  expect(prompt(1)).toMatch(/<faults>\n[^<]*line 4 of the paste[^<]*Open daily/)
  expect(prompt(1)).toContain(`<answer>\n${answer({ copy: "Open today" })}\n</answer>`)
}, 20_000)

it("stops when the same fault stands at the same place twice", async () => {
  mocks.generate.mockResolvedValue(says(answer({ copy: "Open today" })))
  expect(await again(await first())).toMatchObject(useSnapshot)
  expect(mocks.generate).toHaveBeenCalledTimes(2)
}, 20_000)

it("stops after the third answer with a fault", async () => {
  mocks.generate.mockResolvedValueOnce(says("Here is your block.")).mockResolvedValueOnce(says(answer({ copy: "Open today" })))
    .mockResolvedValueOnce(says(answer({ heading: "Our boats" })))
  expect(await again(await again(await first()))).toMatchObject(useSnapshot)
  expect(mocks.generate).toHaveBeenCalledTimes(3)
  expect(heldFiles()).toEqual([])
}, 20_000)

it.each([
  ["a site header", '<header class="p-4"><a href="/">Harbour</a><nav class="flex"><a href="/tours">Tours</a><a href="/crew">Crew</a></nav></header>', "code.siteHeaderOrFooter"],
  ["a site footer", '<footer class="p-4"><h2 class="sr-only">Footer</h2><p>Open daily</p></footer>', "code.siteHeaderOrFooter"],
  ["a menu bar", '<nav class="flex p-4"><a href="/tours">Tours</a><a href="/crew">Crew</a></nav>', "code.siteHeaderOrFooter"],
  ["a form without an input that a block has", '<form class="p-4"><input class="border" type="file"><button class="p-2">Send</button></form>', "code.mostlyForm"],
  ["two outer elements", '<section class="p-4"><p>One</p></section><section class="p-4"><p>Two</p></section>', "code.severalBlocks"],
  ["80,001 characters", `<section class="p-4"><p>${"a".repeat(80_001 - 38)}</p></section>`, "code.pasteLimit"],
])("refuses %s before any call", async (what, code, key) => {
  if (key === "code.pasteLimit") expect(code).toHaveLength(80_001)
  expect(await first(code)).toMatchObject({ status: "refused", reasonInfo: { key } })
  expect([mocks.generate, mocks.settings, mocks.mutation].map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0])
})

it("says before any call that a change to another block stopped before its end, and keeps the answer that is held", async () => {
  mocks.generate.mockResolvedValue(says(answer()))
  const round = await first()
  if (round.status !== "held") throw new Error(JSON.stringify(round))
  writeFileSync(unfinished, JSON.stringify({ format: 1, block: "guard-rowan", startedAt: new Date().toISOString(), source: "interrupted", files: [] }))
  const reason = "A change to the block guard-rowan stopped before the end. To undo it, run pnpm blocks:recover."
  expect(await first()).toMatchObject({ status: "refused", reason, reasonInfo: { key: "write.pending", values: { block: "guard-rowan" } } })
  // Its dark version is not paid either.
  expect(await runDarkRound({ dark: round.nonce, again: false }, new AbortController().signal))
    .toMatchObject({ status: "refused", reason, reasonInfo: { key: "write.pending", values: { block: "guard-rowan" } } })
  expect(mocks.generate).toHaveBeenCalledTimes(1)
  expect(heldAnswer(round.nonce)).toBeDefined()
}, 20_000)

it("refuses a name whose file Convex cannot push before any call", async () => {
  expect(await runPasteRound({ press: randomUUID(), pasted: [paste, "a".repeat(62), "as-pasted"] }, new AbortController().signal))
    .toMatchObject({ status: "refused", reasonInfo: { key: "code.nameLimit", values: { limit: 61 } } })
  expect(mocks.generate).not.toHaveBeenCalled()
})

it("holds nothing and starts no other round when it is cancelled", async () => {
  const stopped = ({ signal }: AbortController) => first(paste, signal).then(round => ({ round }), (error: unknown) => error)
  const cancel = new AbortController()
  cancel.abort()
  expect(await stopped(cancel)).toBe(cancel.signal.reason)
  expect([mocks.generate.mock.calls.length, record()]).toEqual([0, []])

  // While AI answers: the provider stops, and the call is settled as today.
  const during = new AbortController()
  mocks.generate.mockImplementationOnce(({ abortSignal }: AdapterGenerationRequest) => new Promise((_resolve, reject) => {
    abortSignal.addEventListener("abort", () => reject(abortSignal.reason))
    during.abort()
  }))
  expect(await stopped(during)).toBe(during.signal.reason)
  expect(record()).toEqual(expect.arrayContaining(["admitted", "settleLocalAttempt failed"]))
  expect(record().filter(entry => entry === "admitted")).toHaveLength(1)

  // After a right answer, and after one with a fault, just before the result.
  for (const text of [answer(), answer({ copy: "Open today" })]) {
    const late = new AbortController()
    mocks.generate.mockResolvedValueOnce(says(text))
    // The settlement is the last step of the engine.
    mocks.mutation.mockImplementation(async (reference, { request }) => {
      if (!request) setTimeout(() => late.abort())
      return request ? { admitted: true, attemptKey: request.attemptKey, estimateMicros: 1, priceRevision: "test" } : {}
    })
    expect(await stopped(late)).toBe(late.signal.reason)
  }
  expect(heldFiles()).toEqual([])
}, 20_000)

it("starts nothing for an unknown, an old or a used id, and one round for an id that is sent twice at once", async () => {
  expect(await again({ status: "next", id: "unknown" })).toMatchObject(noAnswer)
  mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Open today" })))
  const old = await first()
  const now = Date.now()
  vi.spyOn(Date, "now").mockReturnValue(now + 3600001)
  expect(await again(old)).toMatchObject(noAnswer)
  vi.mocked(Date.now).mockRestore()
  expect(mocks.generate).toHaveBeenCalledTimes(1)

  mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Open today" }))).mockResolvedValue(says(answer()))
  const round = await first()
  // Somebody else than the owner uses no id up.
  mocks.owner.mockRejectedValueOnce(new Error("Only the installation owner can author blocks."))
  await expect(again(round)).rejects.toThrow("Only the installation owner")
  const both = await Promise.all([again(round), again(round)])
  expect(both.map(({ status }) => status).sort()).toEqual(["held", "refused"])
  expect(await again(round)).toMatchObject(noAnswer)
  expect(mocks.generate).toHaveBeenCalledTimes(3)
}, 20_000)

it("says that AI did not answer when the answer is cut or the provider fails", async () => {
  mocks.generate.mockResolvedValueOnce(says(answer().slice(0, 200), "length"))
  expect(await first()).toMatchObject(noAnswer)
  mocks.generate.mockRejectedValue(new Error("The provider has a fault."))
  expect(await first()).toMatchObject(noAnswer)
  expect(heldFiles()).toEqual([])
  // AI is off: the words of the Prompt tab, and no call.
  mocks.generate.mockClear()
  mocks.settings.mockRejectedValueOnce(new ConvexError("CMS_MODULE_DISABLED"))
  expect(await first()).toMatchObject({ status: "refused", reason: "AI is not enabled. You can enable it here." })
  expect(mocks.generate).not.toHaveBeenCalled()
}, 20_000)

// Real case: a site owner who writes in Greek pastes a second section. The code name of the first one is taken.
it("gives a name without Latin letters the next free number, the same in the repair", async () => {
  mocks.usage.mockImplementation(async (_query, { type }) => ({ ...unused, hasHistory: type === "section" }))
  mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Closed" }))).mockResolvedValueOnce(says(answer()))
  const round = await again(await runPasteRound({ press: randomUUID(), pasted: [paste, "Τιμές", "as-pasted"] }, new AbortController().signal))
  if (round.status !== "held") throw new Error(JSON.stringify(round))
  expect(heldAnswer(round.nonce)!.spec).toMatchObject({ type: "section-2", label: "Τιμές 2" })
})

// Real case: the owner deleted a published block and pastes the section again under its old name.
it.each<[string, () => unknown, string]>([
  ["was used by a published block", () => mocks.usage.mockResolvedValue({ ...unused, hasHistory: true }), "nameReserved"],
  ["cannot be checked", () => mocks.usage.mockRejectedValue(new Error("[CONVEX Q(cms/blockLibrary)] Server Error")), "nameUnverified"],
])("a name that %s pays for nothing", async (_what, change, key) => {
  change()
  mocks.generate.mockResolvedValue(says(answer()))
  expect(await first()).toMatchObject({ status: "refused", nameInfo: { key, name: "crew" } })
  expect(mocks.usage).toHaveBeenCalledWith(expect.anything(), { type: "crew" })
  expect(mocks.generate).not.toHaveBeenCalled()
  expect(record()).toEqual([])
  // Another name, or a connection that is back: the next press gets its block.
  mocks.usage.mockResolvedValue(unused)
  expect(await first()).toMatchObject({ status: "held" })
})

describe("a paste from React", () => {
  const nothingPaid = () => expect([mocks.generate, mocks.settings, mocks.mutation].map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0])
  // Real case: a section that takes its words from the page that uses it, and that page below it in the same field.
  const section = `import { useState } from "react"
export function CrewSlice({ heading, copy }: { heading: string; copy: string }) {
  const [sent, setSent] = useState(false)
  return (
    <section className="bg-slate-50 p-4" onClick={() => setSent(true)}>
      <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M4 4h9" /></svg>
      <p className="text-slate-900">{heading}</p>
      <form className="p-2"><input name="mail" /></form>
      {sent && <p className="text-sm">Thank you</p>}
      <p className="text-sm">{copy}</p>
    </section>
  )
}
`
  const use = '<CrewSlice heading="Our crew" copy="Open daily" />\n'

  it("is an HTML paste for AI, the repair, the held block and its dark version, and what the reader left out is named", async () => {
    mocks.generate.mockResolvedValueOnce(says(answer({ copy: "Open today" }))).mockResolvedValueOnce(says(answer()))
    const round = await again(await first(`\n${section}\n${use}`))
    const left = [{ key: "script-reveal" }, { key: "form" }, { key: "hidden-part" }]
    expect(round).toMatchObject({ status: "held", notCopied: left })
    if (round.status !== "held") return
    const { paste: html } = heldAnswer(round.nonce)!
    expect(html).toMatch(/<p class="text-slate-900"\s*>Our crew<\/p>/)
    expect(html).not.toMatch(/className|import|CrewSlice|form/)
    for (const call of [0, 1]) expect(prompt(call)).toContain(`<code>\n${withoutShapes(html.trim())}\n</code>`)
    mocks.generate.mockResolvedValueOnce(says('{ "1": "dark:bg-slate-900", "3": "dark:text-white" }'))
    expect(await runDarkRound({ dark: round.nonce, again: false }, new AbortController().signal)).toMatchObject({ status: "held", notCopied: left })
    expect(mocks.generate).toHaveBeenCalledTimes(3)
  }, 20_000)

  it.each<[string, string, object]>([
    ["values of another file", `\n\n${section}`, { key: "code.valuesElsewhere", values: { section: "CrewSlice", names: "heading, copy", tag: "<CrewSlice … />" } }],
    ["lines that do not use the section", `${section}\n<Other heading="Our crew" />`, { key: "code.valuesElsewhere", values: { section: "CrewSlice", names: "heading, copy", tag: "<CrewSlice … />" } }],
    ["code that cannot be read below three empty lines", `\n\n\n${section.replace("{heading}", "{translate(heading)}")}\n${use}`, { key: "code.unreadLine", values: { line: 10 } }],
    ["code that cannot be read in the added lines", `\n\n${section}\n${use.replace('"Open daily"', "{load()}")}`, { key: "code.unreadLine", values: { line: 17 } }],
    ["two sections", `${section}\nexport default function Boats() {\n  return <p className="p-4">Boats</p>\n}\n`, { key: "code.severalBlocks" }],
    ["only a form", 'export default function Mail() {\n  return <form className="p-4"><label>Mail <input name="mail" /></label><button className="p-2">Send</button></form>\n}\n', { key: "code.mostlyForm" }],
  ])("pays nothing for %s", async (_what, code, reasonInfo) => {
    expect(await first(code)).toMatchObject({ status: "refused", reasonInfo })
    nothingPaid()
  })

  const crew = `export default () => <section className="p-4">
  <h2 className="text-lg">Our crew</h2><img src="/pier.jpg" alt="At the pier" className="w-10" />
  <a href="/tours" className="p-2">Tours <svg viewBox="0 0 9 9"><path d="M1 1h2" /></svg></a>
  <ul className="grid"><li className="p-2">Ann</li><li className="p-2">Bo</li></ul>
  ${["a", "a", "b", "b"].map((name, i) => `<details name="${name}"><summary>Question ${i}</summary><p>Answer ${i}</p></details>`).join("\n  ")}
</section>`
  it.each<[string, string, (html: string) => string]>([
    ["words", "a word that is gone", html => html.replace("Ann", "An")],
    ["media", "a picture with another text", html => html.replace("At the pier", "At sea")],
    ["links", "an icon that left its link", html => html.replace(/(<svg[^]*?<\/svg>)<\/a>/, "</a>$1")],
    ["rows", "a row that joined the one before it", html => html.replace(/Ann<\/li>\s*<li[^>]*>Bo/, "<p>Ann</p><p>Bo</p>")],
    ["answers", "an answer that is open", html => html.replace("<details", "<details open")],
    // AABB against ABAB: other answers close each other.
    ["answers", "answers in other groups", html => { let i = 0; return html.replace(/ name="[ab]"/g, () => ` name="${"abab"[i++]}"`) }],
  ])("pays nothing when the written HTML differs in its %s: %s", async (what, _case, change) => {
    const { writeHtml: write } = await vi.importActual<typeof import("@/lib/blocks/authoring/code/react-html")>("@/lib/blocks/authoring/code/react-html")
    let made = false
    vi.mocked(writeHtml).mockImplementationOnce((...tree) => { const html = write(...tree); made = change(html) !== html; return change(html) })
    const round = await first(crew)
    expect(made).toBe(true)
    expect(round).toMatchObject({ status: "refused", reasonInfo: { key: "code.cannotAdapt" }, details: [expect.stringMatching(new RegExp(`differs in: .*${what}`))] })
    nothingPaid()
  })
})

describe("the dark version of a held copy", () => {
  // 1 section, 2 icon, 3 heading, 4 copy, which takes its colour from the page.
  const right = '```json\n{ "1": "dark:bg-slate-900", "3": "dark:text-white" }\n```'
  const wrong = '```json\n{ "1": "dark:bg-slate-900" }\n```'
  const copyOf = async (code = paste) => {
    mocks.generate.mockResolvedValueOnce(says(answer()))
    const round = await first(code)
    if (round.status !== "held") throw new Error(JSON.stringify(round))
    mocks.generate.mockClear()
    return round.nonce
  }
  const dark = (id: string, again = false, signal = new AbortController().signal) => runDarkRound({ dark: id, again }, signal)
  /** An answer that waits, and the signal that the provider got. */
  const waits = () => {
    const call: { end?: (text: string) => void; stopped?: boolean } = {}
    mocks.generate.mockImplementationOnce(({ abortSignal }: AdapterGenerationRequest) => new Promise((resolve, reject) => {
      call.end = text => resolve(says(text))
      abortSignal.addEventListener("abort", () => { call.stopped = true; reject(abortSignal.reason) })
    }))
    return call
  }

  it("is held beside the copy, with the same light classes, and is paid once", async () => {
    const id = await copyOf()
    const copy = heldAnswer(id)!
    mocks.generate.mockResolvedValueOnce(says(right))
    const round = await dark(id)
    if (round.status !== "held") throw new Error(JSON.stringify(round))
    const held = heldAnswer(round.nonce)!
    expect(held.body).toBe(copy.body.replace("contain-paint", "contain-paint dark:bg-slate-900").replace("text-slate-900", "text-slate-900 dark:text-white"))
    expect(held).toMatchObject({ copyOf: id, paste, name: "Crew", spec: copy.spec, styleSource: copy.styleSource })
    expect(heldAnswer(id)!.body).toBe(copy.body)
    expect(prompt(0)).toContain('<section n="1" className="bg-slate-50 p-4 contain-paint">')
    expect(prompt(0)).toMatch(/background is #0a0a0a[^]*<unreadable>\ncontrast \| tag 2, KitIcon[^\n]*\ncontrast \| tag 4, RichText primary\.copy/)
    // A second press, also after a repair request that comes too late.
    for (const again of [false, true]) expect(await dark(id, again)).toMatchObject({ status: "held", nonce: round.nonce })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    // It is no copy itself.
    expect(await dark(round.nonce)).toMatchObject(noAnswer)
  }, 20_000)

  it("gets one repair with the faults. Then AI did not answer, the copy stays, and a next press asks for the table only", async () => {
    const id = await copyOf()
    mocks.generate.mockResolvedValueOnce(says(wrong)).mockResolvedValueOnce(says(right))
    expect(await dark(id)).toEqual({ status: "next", id })
    expect(await dark(id, true)).toMatchObject({ status: "held" })
    expect(prompt(1)).toMatch(/<answer>[^<]*dark:bg-slate-900[^<]*<\/answer>\s*<faults>\ncontrast \| tag 3, RichText primary\.heading \|[^\n]*\n<\/faults>/)

    const other = await copyOf()
    mocks.generate.mockResolvedValueOnce(says(wrong)).mockResolvedValueOnce(says("Sorry."))
    await dark(other)
    expect(await dark(other, true)).toMatchObject(noAnswer)
    // The answer was used up: a repair that is sent again pays nothing.
    expect(await dark(other, true)).toMatchObject(noAnswer)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    mocks.generate.mockResolvedValueOnce(says(right))
    expect(await dark(other)).toMatchObject({ status: "held" })
    expect(heldAnswer(other)).toBeDefined()
  }, 20_000)

  it("two windows start one job. Cancel in one leaves it to the other, and Cancel in both stops AI", async () => {
    const id = await copyOf()
    const call = waits()
    const [one, two] = [new AbortController(), new AbortController()]
    const cancelled = dark(id, false, one.signal).catch((error: unknown) => error)
    const kept = dark(id, false, two.signal)
    await vi.waitFor(() => expect(call.end).toBeDefined())
    one.abort()
    call.end!(right)
    expect(await kept).toMatchObject({ status: "held" })
    expect(await cancelled).toBe(one.signal.reason)
    expect([mocks.generate.mock.calls.length, call.stopped]).toEqual([1, undefined])

    const other = await copyOf()
    const last = waits()
    const both = [new AbortController(), new AbortController()]
    const rounds = both.map(({ signal }) => dark(other, false, signal).catch((error: unknown) => error))
    await vi.waitFor(() => expect(last.end).toBeDefined())
    for (const window of both) window.abort()
    expect(await Promise.all(rounds)).toEqual(both.map(({ signal }) => signal.reason))
    await vi.waitFor(() => expect(last.stopped).toBe(true))
    expect(heldAnswer(other)).toBeDefined()
    // Nothing of the stopped job is left.
    mocks.generate.mockResolvedValueOnce(says(right))
    expect(await dark(other)).toMatchObject({ status: "held" })
  }, 20_000)

  it("pays nothing for a site in light only, for a paste with dark colours and for an unknown copy", async () => {
    const id = await copyOf()
    site.modes = "light"
    try {
      expect(await dark(id)).toMatchObject(noAnswer)
    } finally {
      site.modes = "both"
    }
    expect(await dark("0".repeat(64))).toMatchObject(noAnswer)
    const held = heldAnswer(id)!
    const own = holdAnswer([paste.replace("text-slate-900", "text-slate-900 dark:text-white"), "Crew", "as-pasted"], held.answer, held)
    expect(await dark(own.nonce)).toMatchObject(noAnswer)
    expect(mocks.generate).not.toHaveBeenCalled()
  }, 20_000)
})

describe("the version of a held copy with the styles of the site", () => {
  // A label in a pale colour: 3 is its tag. The rest of the paste is clear for the code.
  const pale = "bg-amber-100 text-amber-800"
  const copyOf = async (look = pale) => {
    mocks.generate.mockResolvedValueOnce(says(answer().replace("text-slate-900", look)))
    const round = await first(paste.replace("text-slate-900", look))
    if (round.status !== "held") throw new Error(JSON.stringify(round))
    for (const { mockClear } of [mocks.generate, mocks.settings]) mockClear()
    return round.nonce
  }
  const table = (background: string) => says(JSON.stringify({ 1: { "bg-amber-100": background, "text-amber-800": "text-foreground" } }))
  const styled = (id: string, again = false, signal = new AbortController().signal) => runSiteRound({ site: id, again }, signal)
  const body = (round: PasteRound) => round.status === "held" ? heldAnswer(round.nonce)!.body : JSON.stringify(round)

  it("is held at once, without AI and without a connection to it, when nothing is open", async () => {
    const [floating, id] = [await copyOf("absolute text-slate-900"), await copyOf("text-slate-900")]
    const copy = heldAnswer(id)!
    mocks.settings.mockRejectedValue(new ConvexError("CMS_MODULE_DISABLED"))
    const round = await styled(id)
    expect(round).toMatchObject({ status: "held", notCopied: [], kept: [], check: [] })
    expect(body(round)).toBe(copy.body.replace("bg-slate-50", "bg-muted").replace("text-slate-900", "text-foreground"))
    expect(await styled(id)).toEqual(round)
    expect([mocks.generate.mock.calls.length, mocks.settings.mock.calls.length, heldFiles().length]).toEqual([0, 0, 3])
    expect(heldAnswer(id)!.body).toBe(copy.body)
    // It is no copy itself, and the copy can have a dark version too.
    if (round.status === "held") expect(await styled(round.nonce)).toMatchObject(noAnswer)
    expect(await runDarkRound({ dark: id, again: false }, new AbortController().signal)).toMatchObject({ status: "refused", reason: "AI is not enabled. You can enable it here." })
    // A text that lies on another part: nobody can say what is behind it.
    expect(await styled(floating)).toMatchObject({ status: "held", kept: [], check: [{ text: "Our crew" }] })
  }, 20_000)

  // Release 0.5.8, unit A: the owner wrote a white text colour in site/styles/tokens.css.
  it("reads the colours that the owner wrote in site/styles, and names the text that they make hard to read", async () => {
    const id = await copyOf("text-slate-900")
    vi.spyOn(siteOutputs, "siteCss").mockReturnValueOnce(`${readFileSync("app/globals.css", "utf8")}\n@layer site-public { [data-public-ui] { --foreground: #ffffff; } }`)
    expect(await styled(id)).toMatchObject({ status: "held", check: expect.arrayContaining([{ text: "Open daily" }]) })
  }, 20_000)

  it("asks AI about the open place, once for two windows, and Cancel in one or in both keeps the copy", async () => {
    const id = await copyOf()
    const [one, two] = [new AbortController(), new AbortController()]
    const call: { end?: () => void; stopped?: boolean } = {}
    const waits = ({ abortSignal }: AdapterGenerationRequest) => new Promise((resolve, reject) => {
      call.end = () => resolve(table("bg-accent-brand"))
      abortSignal.addEventListener("abort", () => { call.stopped = true; reject(abortSignal.reason) })
    })
    mocks.generate.mockImplementation(waits)
    const both = [one, two].map(({ signal }) => styled(id, false, signal).catch((error: unknown) => error))
    await vi.waitFor(() => expect(call.end).toBeDefined())
    for (const window of [one, two]) window.abort()
    expect(await Promise.all(both)).toEqual([one.signal.reason, two.signal.reason])
    await vi.waitFor(() => expect(call.stopped).toBe(true))
    expect([heldFiles().length, heldAnswer(id) !== undefined]).toEqual([1, true])

    delete call.end
    const late = new AbortController()
    const cancelled = styled(id, false, late.signal).catch((error: unknown) => error)
    const kept = styled(id)
    await vi.waitFor(() => expect(call.end).toBeDefined())
    late.abort()
    call.end!()
    const round = await kept
    expect(await cancelled).toBe(late.signal.reason)
    expect(round).toMatchObject({ status: "held", kept: [], check: [] })
    expect(body(round)).toContain('className="bg-accent-brand text-foreground"')
    expect(prompt(1)).toMatch(/<RichText row="1" [^]*<rows>\n1: bg-amber-100 text-amber-800\n<\/rows>[^]*<colours>\nname: light \| dark\nbackground: #ffffff/)
    // A next press, also as a repair, gets the same one.
    for (const again of [false, true]) expect(await styled(id, again)).toEqual(round)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  }, 20_000)

  it("names a text that was already hard to read in the paste, and says nothing about a mode that the site does not show", async () => {
    const id = await copyOf("bg-amber-100 text-white")
    mocks.generate.mockResolvedValue(says('{"1":{"bg-amber-100":"keep","text-white":"keep"}}'))
    expect(await styled(id)).toMatchObject({ status: "held", kept: [{ text: "Our crew" }], check: [{ text: "Our crew" }] })
    // White words on a pale section, which gets dark in dark: only in light they are hard to read.
    onTestFinished(() => { site.modes = "both" })
    for (const [modes, check] of [["both", [{ text: "Our crew" }]], ["dark", []]] as const) {
      site.modes = modes
      const own = await copyOf("text-white")
      mocks.generate.mockResolvedValue(says('{"1":{"text-white":"keep"}}'))
      expect([modes, await styled(own)]).toMatchObject([modes, { status: "held", check }])
    }
  }, 20_000)

  it("gets one repair with the faults, and what is still wrong stays as pasted and is named", async () => {
    const id = await copyOf()
    mocks.generate.mockResolvedValueOnce(table("bg-foreground")).mockResolvedValueOnce(table("bg-accent-brand"))
    expect(await styled(id)).toEqual({ status: "next", id })
    expect(heldFiles()).toHaveLength(1)
    expect(await styled(id, true)).toMatchObject({ status: "held", kept: [] })
    expect(prompt(1)).toMatch(/<answer>\n[^<]*bg-foreground[^<]*\n<\/answer>\s*<faults>\ncontrast \| row 1 \| primary\.heading is easy to read in light [^<]*<\/faults>/)

    const other = await copyOf()
    mocks.generate.mockResolvedValue(table("bg-harbour"))
    await styled(other)
    const round = await styled(other, true)
    expect(round).toMatchObject({ status: "held", kept: [{ text: "Our crew" }] })
    expect(body(round)).toMatch(/bg-muted[^]*className="bg-amber-100 text-amber-800"/)
    expect(await styled(other, true)).toEqual(round)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  }, 20_000)

  it("holds nothing when AI fails or is not set up, when its second answer is no table, and when the version is not its copy", async () => {
    const id = await copyOf()
    mocks.generate.mockRejectedValueOnce(new Error("The provider has a fault."))
    expect(await styled(id)).toMatchObject(noAnswer)
    mocks.settings.mockRejectedValueOnce(new ConvexError("CMS_MODULE_DISABLED"))
    expect(await styled(id)).toMatchObject({ status: "refused", reason: "AI is not enabled. You can enable it here." })
    mocks.generate.mockResolvedValue(says("Sorry."))
    expect(await styled(id)).toEqual({ status: "next", id })
    expect(await styled(id, true)).toMatchObject(noAnswer)
    // The answer was used up.
    expect(await styled(id, true)).toMatchObject(noAnswer)
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    vi.spyOn(siteStyles, "siteStyles").mockImplementationOnce(() => { throw new Error("The site version of a block is not its copy") })
    expect(await styled(id)).toMatchObject(noAnswer)
    expect([heldFiles(), mocks.generate.mock.calls.length]).toEqual([[`${id}.jsx`], 3])
  }, 20_000)
})

describe.each([
  { kind: "the dark version", run: (id: string, again: boolean, signal: AbortSignal) => runDarkRound({ dark: id, again }, signal), look: "text-slate-900",
    right: { 1: "dark:bg-slate-900", 3: "dark:text-white" }, wrong: { 1: "dark:bg-slate-900" } },
  { kind: "the version with the styles of the site", run: (id: string, again: boolean, signal: AbortSignal) => runSiteRound({ site: id, again }, signal), look: "bg-amber-100 text-amber-800",
    right: { 1: { "bg-amber-100": "bg-accent-brand", "text-amber-800": "text-foreground" } }, wrong: { 1: { "bg-amber-100": "bg-harbour" } } },
])("Cancel after the answer of AI, for $kind", ({ run, look, right, wrong }) => {
  const table = (value: object) => says(JSON.stringify(value))
  const copyOf = async () => {
    mocks.generate.mockResolvedValueOnce(says(answer().replace("text-slate-900", look)))
    const round = await first(paste.replace("text-slate-900", look))
    if (round.status !== "held") throw new Error(JSON.stringify(round))
    mocks.generate.mockClear()
    return round.nonce
  }
  const press = (id: string, again = false) => run(id, again, new AbortController().signal)
  /** A press that is cancelled when AI has answered and the record of the call is written, or while the check before Save runs. */
  const cancelled = async (id: string, again: boolean, moment: "record" | "check") => {
    const window = new AbortController()
    if (moment === "check") {
      const check = persist.previewBlockSpecPersistence
      vi.spyOn(persist, "previewBlockSpecPersistence").mockImplementationOnce((...all) => { window.abort(); return check(...all) })
    } else {
      const prepare = creatorRun.prepareBlockCreatorRun
      vi.spyOn(creatorRun, "prepareBlockCreatorRun").mockImplementationOnce(async profile => {
        const ask = await prepare(profile)
        return async step => { const given = await ask(step); window.abort(); return given }
      })
    }
    expect(await run(id, again, window.signal).catch((error: unknown) => error)).toBe(window.signal.reason)
  }

  it.each(["record", "check"] as const)("a right answer is held, and the next press gets it (%s)", async moment => {
    const id = await copyOf()
    mocks.generate.mockResolvedValue(table(right))
    await cancelled(id, false, moment)
    const round = await press(id)
    if (round.status !== "held") throw new Error(JSON.stringify(round))
    expect([mocks.generate.mock.calls.length, heldFiles().length]).toEqual([1, 2])
    // Create takes the version away. A next press makes a new one.
    dropAnswer(round.nonce)
    const next = await press(id)
    expect(next.status === "held" && heldAnswer(next.nonce)).toBeTruthy()
  }, 20_000)

  it("a press just after Cancel, before AI answered, asks again", async () => {
    const id = await copyOf()
    const window = new AbortController()
    let next: Promise<PasteRound> | undefined
    mocks.generate.mockImplementationOnce(({ abortSignal }: AdapterGenerationRequest) => new Promise((_resolve, reject) => {
      abortSignal.addEventListener("abort", () => reject(abortSignal.reason))
      window.abort()
      next = press(id)
    })).mockResolvedValue(table(right))
    expect(await run(id, false, window.signal).catch((error: unknown) => error)).toBe(window.signal.reason)
    expect(await next).toMatchObject({ status: "held" })
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  }, 20_000)

  it("an answer with faults waits for its one repair, and the repair is paid once too", async () => {
    const id = await copyOf()
    mocks.generate.mockResolvedValueOnce(table(wrong)).mockResolvedValue(table(right))
    await cancelled(id, false, "record")
    expect(await press(id)).toEqual({ status: "next", id })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    await cancelled(id, true, "check")
    for (const again of [true, false]) expect(await press(id, again)).toMatchObject({ status: "held" })
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  }, 20_000)

  it("a repair that is no table is told to the next press. One that never came is not used up", async () => {
    const id = await copyOf()
    mocks.generate.mockResolvedValueOnce(table(wrong)).mockRejectedValueOnce(new Error("The provider has a fault.")).mockResolvedValue(says("Sorry."))
    expect(await press(id)).toEqual({ status: "next", id })
    expect(await press(id, true)).toMatchObject(noAnswer)
    await cancelled(id, true, "record")
    expect(prompt(2)).toContain("<faults>")
    expect(await press(id)).toMatchObject(noAnswer)
    expect(mocks.generate).toHaveBeenCalledTimes(3)
  }, 20_000)
})

describe("the route of the screen", () => {
  const site = "http://localhost:3000"
  const press = () => ({ press: randomUUID(), pasted: [paste, "Crew", "as-pasted"] })
  const send = (body: unknown, { headers = {}, signal }: { headers?: Record<string, string | undefined>; signal?: AbortSignal } = {}) =>
    POST(new Request(`${site}/admin/blocks/create/ai-paste`, {
      method: "POST", signal, body: typeof body === "string" ? body : JSON.stringify(body),
      headers: Object.entries({ host: "localhost:3000", origin: site, "content-type": "application/json", ...headers })
        .filter((entry): entry is [string, string] => entry[1] !== undefined),
    }))

  it("answers a press of Preview with the round, and keeps it out of every cache", async () => {
    mocks.generate.mockResolvedValueOnce(says(answer()))
    const response = await send(press())
    expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"])
    expect(await response.json()).toMatchObject({ status: "held", nonce: heldFiles()[0]!.replace(".jsx", "") })
  }, 20_000)

  it.each<[string, number, () => Promise<Response>]>([
    ["another site", 403, () => send(press(), { headers: { origin: "https://example.com" } })],
    ["a page without an origin", 403, () => send(press(), { headers: { origin: "null" } })],
    ["no Origin", 403, () => send(press(), { headers: { origin: undefined } })],
    ["a form", 415, () => send(press(), { headers: { "content-type": "text/plain" } })],
    ["a body that is not JSON", 400, () => send("{")],
    ["a paste of two texts", 400, () => send({ ...press(), pasted: [paste, "Crew"] })],
    ["a paste without the id of its press", 400, () => send({ pasted: press().pasted })],
    ["a body above the limit", 413, () => send("a".repeat(SERVER_ACTION_BODY_LIMIT_BYTES + 1))],
    ["a site in production", 404, () => {
      vi.stubEnv("NODE_ENV", "production")
      return send(press()).finally(() => vi.unstubAllEnvs())
    }],
  ])("refuses %s before anything is read or paid", async (_who, status, request) => {
    const response = await request()
    expect([response.status, await response.text()]).toEqual([status, ""])
    expect([mocks.owner, mocks.settings, mocks.generate].map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0])
  })

  it("answers 401 when nobody is signed in, and nothing is read or paid", async () => {
    mocks.signedIn.mockResolvedValueOnce(false)
    const response = await send(press())
    expect([response.status, await response.text()]).toEqual([401, ""])
    expect([mocks.owner, mocks.settings, mocks.generate].map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0])
  })

  it.each([
    ["a signed-in person who is not the owner", mocks.owner, "Only the installation owner can author blocks."],
    ["a backend that does not answer", mocks.signedIn, "fetch failed"],
  ])("%s is not a sign-in that has ended", async (_who, check, error) => {
    check.mockRejectedValueOnce(new Error(error))
    expect((await send(press())).status).toBe(500)
  })

  it("pays once for one press that arrives twice", async () => {
    mocks.generate.mockResolvedValue(says(answer()))
    const body = press()
    const both = await Promise.all([send(body), send(body)].map(async response => (await response).json()))
    expect(both.map(({ status }) => status).sort()).toEqual(["held", "refused"])
    expect(both.find(({ status }) => status === "refused")).toMatchObject(noAnswer)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
  }, 20_000)

  it.each([["a dark version", "dark", '{ "1": "dark:bg-slate-900", "3": "dark:text-white" }', 2], ["a version with the styles of the site", "site", "", 1]])("%s stays held when the browser goes just after it", async (_what, kind, table, calls) => {
    mocks.generate.mockResolvedValueOnce(says(answer()))
    const copy = await (await send(press())).json() as PasteRound
    if (copy.status !== "held") throw new Error(JSON.stringify(copy))
    const late = new AbortController()
    if (table) mocks.generate.mockResolvedValueOnce(says(table))
    const body = JSON.stringify({ [kind]: copy.nonce })
    const request = send(body, { signal: late.signal })
    await vi.waitFor(() => expect(heldFiles()).toHaveLength(2), 10_000)
    late.abort()
    await request
    const kept = await (await send(body)).json()
    expect(kept).toMatchObject({ status: "held" })
    // Also when the browser of a next press goes before it is known who asks.
    const gone = new AbortController()
    mocks.owner.mockImplementationOnce(async () => { gone.abort(); return { authId: "owner" } })
    expect((await send(body, { signal: gone.signal })).status).toBe(499)
    expect(await (await send(body)).json()).toEqual(kept)
    expect([mocks.generate.mock.calls.length, heldFiles().length]).toEqual([calls, 2])
  }, 20_000)

  it("keeps the text of an unknown error on the server", async () => {
    mocks.settings.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.7:3210"))
    const settings = await send(press())
    expect(await settings.json()).toMatchObject(noAnswer)
    mocks.owner.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.7:3210"))
    const owner = await send(press())
    expect([owner.status, await owner.text()]).toEqual([500, ""])
    expect(console.error).toHaveBeenCalledTimes(2)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it("stops AI when the browser goes, and holds nothing", async () => {
    const browser = new AbortController()
    let stopped: unknown
    mocks.generate.mockImplementationOnce(({ abortSignal }: AdapterGenerationRequest) => new Promise((_resolve, reject) => {
      abortSignal.addEventListener("abort", () => { stopped = abortSignal.aborted; reject(abortSignal.reason) })
      browser.abort()
    }))
    const response = await send(press(), { signal: browser.signal })
    expect([stopped, response.status, await response.text()]).toEqual([true, 499, ""])
    expect(mocks.generate).toHaveBeenCalledTimes(1)

    // The browser goes just after the block was held.
    const late = new AbortController()
    mocks.generate.mockResolvedValueOnce(says(answer()))
    const hold = vi.mocked(holdAnswer).getMockImplementation()!
    vi.mocked(holdAnswer).mockImplementationOnce((...block) => {
      const held = hold(...block)
      expect(heldFiles()).toHaveLength(1)
      late.abort()
      return held
    })
    expect((await send(press(), { signal: late.signal })).status).toBe(499)
    expect(heldFiles()).toEqual([])
    expect(console.error).not.toHaveBeenCalled()
  }, 20_000)

  it("ends the process of a local tool when the browser goes", async () => {
    const choice = { engine: "claude", model: "sonnet", effort: "low" }
    mocks.selection.mockReturnValue({ version: 3, engine: "openrouter", tasks: { "vision-spec": choice, "renderer-jsx": choice } })
    const file = join(root, "pid")
    mocks.runTool.mockImplementationOnce((request: Parameters<typeof runSubscriptionCliProcess>[0]) => runSubscriptionCliProcess({
      ...request, command: process.execPath,
      args: ["-e", `require("fs").writeFileSync(${JSON.stringify(file)}, String(process.pid)); setInterval(() => {}, 1000)`],
    }, { spawn: spawn as unknown as SpawnSubscriptionCli }))
    const browser = new AbortController()
    const response = send(press(), { signal: browser.signal })
    const pid = await vi.waitFor(() => Number(readFileSync(file, "utf8")) || Promise.reject(new Error("not started")), 10_000)
    expect(process.kill(pid, 0)).toBe(true)
    browser.abort()
    expect((await response).status).toBe(499)
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"), 5_000)
    expect(heldFiles()).toEqual([])
    expect(mocks.generate).not.toHaveBeenCalled()
  }, 20_000)
})
