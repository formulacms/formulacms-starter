import { existsSync, mkdirSync, mkdtempSync, symlinkSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { generateFromCode, previewFromCode } from "@/lib/blocks/authoring/code/server"
import { previewBlockSpecPersistence } from "@/lib/blocks/authoring/persist"
import { requireInstallationOwner } from "@/lib/owner-server"
import { clearCodePreviewAction, previewCodeAction } from "./actions"
import { current, loadPreview, type Paste } from "./scratch"
import PreviewPage from "./[nonce]/page"

// The same short section, as HTML and as a React paste.
const teamHtml = '<section class="bg-slate-50 p-6"><h2 class="text-slate-900">Our Team</h2>' +
  '<p class="text-slate-600">We repair bicycles.</p></section>'
const team = teamHtml.replaceAll("class=", "className=")

// Create's owner check. Spies prove that a refusal converts, reads and cleans nothing.
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: vi.fn() }))
vi.mock("@/lib/blocks/authoring/code/server", async importOriginal => {
  const server = await importOriginal<typeof import("@/lib/blocks/authoring/code/server")>()
  return { ...server, previewFromCode: vi.fn(server.previewFromCode) }
})
vi.mock("./scratch", async importOriginal => {
  const scratch = await importOriginal<typeof import("./scratch")>()
  return { ...scratch, current: vi.fn(scratch.current), loadPreview: vi.fn(scratch.loadPreview) }
})
beforeEach(() => {
  vi.mocked(requireInstallationOwner).mockReset().mockResolvedValue({} as never)
})

// Redirect only the exact scratch destination. Keep real admission and site styles.
const root = mkdtempSync(join(tmpdir(), "from-code-"))
const scratch = posix.join("app/(sim)/block-sim/from-code", "preview.jsx")
const dir = join(root, "from-code")
mkdirSync(dir)
const file = join(dir, "preview.jsx")
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return {
    ...paths,
    rootFile(base: string, name: string) {
      return name === scratch ? paths.rootFile(root, "from-code/preview.jsx") : paths.rootFile(base, name)
    },
  }
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  rmSync(file, { force: true })
})
afterAll(() => rmSync(root, { recursive: true }))

const page = (nonce: string, theme = "light") => PreviewPage({
  params: Promise.resolve({ nonce }), searchParams: Promise.resolve({ theme })
})
// From code reads HTML only: these calls expect a conversion, not the React refusal.
const previewHtml = async (...input: Paste) => {
  const result = await previewCodeAction(...input)
  if ("status" in result) throw new Error(result.key)
  return result
}
const paste = () => previewHtml(teamHtml, "Team", "as-pasted")

it("shows a placeholder href for a pasted anchor in the From code preview", async () => {
  const preview = await previewHtml(
    '<section><a href="/old">Contact sales</a></section>', "Sales links", "as-pasted"
  )
  expect(preview.creatable, preview.reason).toBe(true)
  expect(renderToStaticMarkup(await page(preview.nonce!))).toContain('<a href="#"><span>Contact sales</span></a>')
})

it("renders Team samples through the kit with the canonical Create body and selected styles", async () => {
  const first = await paste()
  expect(first.creatable, first.reason).toBe(true)
  const dry = await previewBlockSpecPersistence(first.spec, { rendererBody: first.rendererBody })
  expect(readFileSync(file, "utf8").split("\n").slice(1).join("\n")).toBe(dry.rendererBody)
  const html = renderToStaticMarkup(await page(first.nonce!))
  // A short block in the tall frame: the background of the site fills all of it.
  expect(html).toMatch(/<div data-public-simulator="" class="min-h-screen bg-background"/)
  expect(html).toContain('data-block="team"')
  expect(html).toContain("Our Team")
  expect(html).toContain("@layer site-blocks")
  expect(html).toContain(first.styleSource)
  const site = await previewHtml(teamHtml, "Team", "site-styles")
  expect(site.styleSource).not.toBe(first.styleSource)
  expect(renderToStaticMarkup(await page(site.nonce!))).toContain(site.styleSource)
})

it("includes the new utilities on a second paste under the same name", async () => {
  const first = await paste()
  await page(first.nonce!)
  await clearCodePreviewAction(first.nonce!)
  const next = await previewHtml('<div class="bg-white">Second</div>', "Team", "as-pasted")
  const html = renderToStaticMarkup(await page(next.nonce!))
  expect(html).toContain(".bg-white")
  expect(html).toContain("html { scrollbar-gutter: auto; }")
})

it("replaces the paste, rejects stale URLs and clears only the matching preview", async () => {
  const first = await paste()
  const next = await previewHtml("<section>Second</section>", "Fresh example", "as-pasted")
  expect(next.nonce).toBeTruthy()
  await clearCodePreviewAction(first.nonce!)
  await expect(page(first.nonce!)).rejects.toThrow(/404/)
  const html = renderToStaticMarkup(await page(next.nonce!))
  expect(html).toContain("Second")
  expect(html).not.toContain("Our Team")
  await clearCodePreviewAction(next.nonce!)
  expect(existsSync(file)).toBe(false)
})

it("expires abandoned previews on access", async () => {
  const { nonce } = await paste()
  vi.useFakeTimers({toFake:["Date"]})
  vi.setSystemTime(Date.now() + 3600001)
  expect(await loadPreview(nonce!)).toBeUndefined()
  expect(existsSync(file)).toBe(false)
})

it("returns refusal reasons and rejects malformed arguments without writing", async () => {
  const result = await previewHtml("", "Empty section", "as-pasted")
  expect(result.creatable).toBe(false)
  expect(result.reason).toBeTruthy()
  expect(result.nonce).toBeNull()
  // The old request shape still named a language.
  const call = previewCodeAction as (...args: unknown[]) => Promise<unknown>
  for (const language of ["html", "tsx"])
    await expect(call(teamHtml, language, "Team", "as-pasted")).rejects.toThrow(/Invalid/)
  expect(existsSync(file)).toBe(false)
})

it("refuses both actions and returns not found in production", async () => {
  vi.stubEnv("NODE_ENV", "production")
  await expect(paste()).rejects.toThrow(/local development/)
  await expect(clearCodePreviewAction("old")).rejects.toThrow(/local development/)
  await expect(page("old")).rejects.toThrow(/404/)
  expect(existsSync(file)).toBe(false)
})

it("keeps a fixed path, drops expressions and rejects a damaged body", async () => {
  const result = await previewHtml('<section><p>Safe</p>{throwIfRun()}</section>', "../../Other example", "as-pasted")
  expect(result.creatable, result.reason).toBe(true)
  expect(result.rendererBody).not.toContain("throwIfRun")
  expect(renderToStaticMarkup(await page(result.nonce!))).toContain("Safe")
  writeFileSync(file,readFileSync(file,"utf8")+"{throwIfRun()}")
  await expect(page(result.nonce!)).rejects.toThrow(/404/)
})

it.each(['"Hello"', 'A &lt; B &amp; {C}'])("binds Create's settled heading for %s", async text => {
  const input = [`<section><h2>${text}</h2></section>`, "Heading example", "as-pasted"] as const
  const { nonce } = await previewHtml(...input)
  const created = await generateFromCode(input[0], "html", input[1], input[2])
  const preview = await loadPreview(nonce!)
  expect(preview?.spec.preview?.primary).toEqual(created.spec.preview!.primary)
  expect(renderToStaticMarkup(await page(nonce!))).toContain(
    text === '"Hello"' ? "&quot;Hello&quot;" : text
  )
})

it("trims names and sweeps damaged or stale headers without the original URL", async () => {
  await previewHtml(teamHtml, " ".repeat(1000) + "Team ", "as-pasted")
  const source = readFileSync(file, "utf8")
  const [, created, input] = JSON.parse(Buffer.from(source.split("\n")[0]!.slice(3), "base64url").toString())
  expect(input[1]).toBe("Team")
  writeFileSync(file, "bad" + source.slice(3))
  await expect(page("other")).rejects.toThrow(/404/)
  expect(existsSync(file)).toBe(false)
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(created - 1)
  writeFileSync(file, source)
  await clearCodePreviewAction("other")
  expect(existsSync(file)).toBe(false)
  vi.setSystemTime(created + 3600001)
  writeFileSync(file, source)
  await previewHtml("", "Empty section", "as-pasted")
  expect(existsSync(file)).toBe(false)
})

// From code reads HTML only (release 0.5.4): a direct call with a React paste is refused
// before conversion, with the screen's message key, no nonce and no scratch write.
it("refuses a pasted React component by direct call without converting or writing", async () => {
  vi.mocked(previewFromCode).mockClear()
  await expect(previewCodeAction(team, "Team", "as-pasted"))
    .resolves.toEqual({ status: "refused", reason: "react", key: "code.reactNotSupported" })
  expect(previewFromCode).not.toHaveBeenCalled()
  expect(existsSync(file)).toBe(false)
})

// A stored preview is admitted again on read: an old four-item header (it named a
// language) or a stored React paste is swept, not converted.
it.each([
  ["an old four-item preview", [teamHtml, "tsx", "Team", "as-pasted"]],
  ["a stored React paste", [team, "Team", "as-pasted"]],
])("sweeps %s on read", async (_kind, input) => {
  const { nonce } = await paste()
  const source = readFileSync(file, "utf8")
  const [, created] = JSON.parse(Buffer.from(source.split("\n")[0]!.slice(3), "base64url").toString())
  const header = Buffer.from(JSON.stringify([nonce, created, input])).toString("base64url")
  writeFileSync(file, `// ${header}\n${source.slice(source.indexOf("\n") + 1)}`)
  vi.mocked(previewFromCode).mockClear()
  await expect(page(nonce!)).rejects.toThrow(/404/)
  expect(previewFromCode).not.toHaveBeenCalled()
  expect(existsSync(file)).toBe(false)
})

it.each(["file", "parent"])("refuses linked %s on read, replace and clear", async kind => {
  const target = mkdtempSync(join(root, "foreign-"))
  const outside = join(target, "preview.jsx")
  writeFileSync(outside, "untouched")
  if (kind === "parent") rmSync(dir, { recursive: true })
  const link = kind === "parent" ? dir : file
  symlinkSync(kind === "parent" ? target : outside, link)
  try {
    await expect(page("other")).rejects.toThrow(/Linked authoring/)
    await expect(paste()).rejects.toThrow(/Linked authoring/)
    await expect(clearCodePreviewAction("other")).rejects.toThrow(/Linked authoring/)
    expect(readFileSync(outside, "utf8")).toBe("untouched")
  } finally {
    rmSync(link)
    mkdirSync(dir, { recursive: true })
  }
})

// Round B repair 2, finding 1: Preview converted and stored pastes for any caller in development.
const ownerOnly = "Only the installation owner can create blocks."
const refuseOwner = (error = new Error(ownerOnly)) => {
  vi.mocked(requireInstallationOwner).mockRejectedValue(error)
  for (const spy of [previewFromCode, current, loadPreview]) vi.mocked(spy).mockClear()
}
const expectNothingTouched = () => {
  expect(requireInstallationOwner).toHaveBeenCalledWith(ownerOnly)
  expect(previewFromCode).not.toHaveBeenCalled()
  expect(current).not.toHaveBeenCalled()
  expect(loadPreview).not.toHaveBeenCalled()
}

it("refuses Preview, clear and reload of a valid preview to a caller who is not the installation owner", async () => {
  const { nonce } = await paste()
  const saved = readFileSync(file, "utf8")
  refuseOwner()
  await expect(paste()).rejects.toThrow(ownerOnly)
  await expect(clearCodePreviewAction(nonce!)).rejects.toThrow(ownerOnly)
  await expect(page(nonce!)).rejects.toThrow(/404/)
  expectNothingTouched()
  expect(readFileSync(file, "utf8")).toBe(saved)
})

it("refuses a non-owner before damaged scratch or an invalid theme is read or cleaned", async () => {
  writeFileSync(file, "bad header\n<div />")
  refuseOwner()
  await expect(paste()).rejects.toThrow(ownerOnly)
  await expect(clearCodePreviewAction("other")).rejects.toThrow(ownerOnly)
  await expect(clearCodePreviewAction("")).rejects.toThrow(ownerOnly)
  await expect(page("other")).rejects.toThrow(/404/)
  await expect(page("other", "bogus")).rejects.toThrow(/404/)
  expectNothingTouched()
  expect(readFileSync(file, "utf8")).toBe("bad header\n<div />")
})

it("keeps an unrelated owner-check error on the preview page", async () => {
  refuseOwner(new Error("Convex is unreachable."))
  await expect(page("other")).rejects.toThrow("Convex is unreachable.")
  expect(loadPreview).not.toHaveBeenCalled()
})
