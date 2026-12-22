import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"
import { afterAll, beforeEach, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { requireInstallationOwner } from "@/lib/owner-server"
import { previewCodeAction } from "./actions"
import { current, loadPreview } from "./scratch"
import PreviewPage from "./[nonce]/page"

// Watch the one compilation step of the preview.
vi.mock("typescript", async importOriginal => {
  const actual = await importOriginal<{ default: typeof import("typescript") }>()
  const typescript = { ...actual.default, transpileModule: vi.fn(actual.default.transpileModule) }
  return { ...actual, default: typescript }
})
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: vi.fn() }))
vi.mock("./scratch", async importOriginal => {
  const scratch = await importOriginal<typeof import("./scratch")>()
  return { ...scratch, current: vi.fn(scratch.current), loadPreview: vi.fn(scratch.loadPreview) }
})
const teamHtml = '<section class="bg-slate-50 p-6"><h2>Our Team</h2><p>We repair bicycles.</p></section>'
const root = mkdtempSync(join(tmpdir(), "from-code-boundary-"))
mkdirSync(join(root, "from-code"))
const scratch = posix.join("app/(sim)/block-sim/from-code", "preview.jsx")
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return {
    ...paths,
    rootFile(base: string, name: string) {
      return name === scratch ? paths.rootFile(root, "from-code/preview.jsx") : paths.rootFile(base, name)
    },
  }
})
beforeEach(() => {
  vi.mocked(requireInstallationOwner).mockReset().mockResolvedValue({} as never)
  vi.mocked(ts.transpileModule).mockClear()
})
afterAll(() => rmSync(root, { recursive: true }))

const page = (nonce: string) => PreviewPage({
  params: Promise.resolve({ nonce }), searchParams: Promise.resolve({ theme: "light" }),
})

// Case 2: a body outside the From code grammar reaches the preview, as a
// future loader change could let it. It is neither compiled nor run.
it.each([false, true])("compiles only a body in the From code grammar (outside it: %s)", async outside => {
  const preview = await previewCodeAction(teamHtml, "Team", "as-pasted")
  if ("status" in preview) throw new Error(preview.key)
  expect(preview.creatable, preview.reason).toBe(true)
  const marker = join(root, "ran")
  const body = outside ? preview.rendererBody.replace(/^<section className="[^"]*">/,
    `$&{process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran")}`) : preview.rendererBody
  expect(body === preview.rendererBody).toBe(!outside)
  const actual = await vi.importActual<typeof import("./scratch")>("./scratch")
  vi.mocked(loadPreview).mockImplementationOnce(async nonce => {
    const saved = await actual.loadPreview(nonce)
    return saved && { ...saved, rendererBody: body }
  })
  vi.mocked(current).mockImplementationOnce(nonce => {
    const saved = actual.current(nonce)
    return saved && { ...saved, body }
  })
  if (outside) {
    await expect(page(preview.nonce!)).rejects.toThrow(/404/)
    expect(ts.transpileModule).not.toHaveBeenCalled()
    expect(existsSync(marker)).toBe(false)
  } else {
    expect(renderToStaticMarkup(await page(preview.nonce!))).toContain('data-block="team"')
    expect(ts.transpileModule).toHaveBeenCalledOnce()
  }
})

// Lists unit 1, correction (d): a generated list renders through the preview; a list
// row outside the grammar is refused before it is compiled.
const listPaste = '<section><h2>Team</h2><ul><li><h3>Ada</h3><p>Engineer</p></li>' +
  "<li><h3>Grace</h3><p>Admiral</p></li></ul></section>"
it.each([false, true])("compiles a generated list only in its exact form (altered row: %s)", async altered => {
  const preview = await previewCodeAction(listPaste, "Team list", "as-pasted")
  if ("status" in preview) throw new Error(preview.key)
  expect(preview.creatable, preview.reason).toBe(true)
  const marker = join(root, "ran-list")
  const rowEnd = 'ctx={ctx} as="p" /></li>))}'
  expect(preview.rendererBody).toContain(rowEnd)
  const body = altered ? preview.rendererBody.replace(rowEnd, 'ctx={ctx} as="p" /><span data-x={' +
    `process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran")} /></li>))}`) : preview.rendererBody
  expect(body === preview.rendererBody).toBe(!altered)
  const actual = await vi.importActual<typeof import("./scratch")>("./scratch")
  vi.mocked(loadPreview).mockImplementationOnce(async nonce => {
    const saved = await actual.loadPreview(nonce)
    return saved && { ...saved, rendererBody: body }
  })
  vi.mocked(current).mockImplementationOnce(nonce => {
    const saved = actual.current(nonce)
    return saved && { ...saved, body }
  })
  if (altered) {
    await expect(page(preview.nonce!)).rejects.toThrow(/404/)
    expect(ts.transpileModule).not.toHaveBeenCalled()
    expect(existsSync(marker)).toBe(false)
  } else {
    const markup = renderToStaticMarkup(await page(preview.nonce!))
    expect(markup.match(/<li[ >]/g)).toHaveLength(2)
    for (const word of ["Ada", "Engineer", "Grace", "Admiral"]) expect(markup).toContain(word)
    expect(ts.transpileModule).toHaveBeenCalledOnce()
  }
})
