import "server-only"
import { randomUUID } from "node:crypto"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { rootFile } from "@/lib/blocks/authoring/paths"
import { checkBlockName } from "@/lib/blocks/authoring/code/emit"
import { exceedsServerActionBody } from "@/lib/server-action-body-limit"
import { settleBlockSpecPreview } from "@/lib/blocks/authoring/scaffold"
import { previewFromCode } from "@/lib/blocks/authoring/code/server"
import { isReactPaste } from "@/lib/blocks/authoring/code/is-react-paste"

/** The HTML paste, the block name and the look. From code reads HTML only. */
export type Paste = [code: string, name: string, look: "as-pasted" | "site-styles"]

export function validate(input: unknown): asserts input is Paste {
  if (!Array.isArray(input) || input.length !== 3 ||
    typeof input[0] !== "string" || typeof input[1] !== "string" ||
    !["as-pasted", "site-styles"].includes(input[2]))
    throw new Error("Invalid block preview input.")
}

const file = () => rootFile(process.cwd(), "app/(sim)/block-sim/from-code/preview.jsx")

// Never imported. Tailwind sees only the admitted body, not classes in
// discarded input. Keep replacement synchronous and never follow a symlink.
export function replacePreview(input: Paste, body: string) {
  const nonce = randomUUID()
  const header = Buffer.from(JSON.stringify([nonce, Date.now(), input])).toString("base64url")
  rmSync(file(), { force: true })
  writeFileSync(file(), `// ${header}\n${body}`, { flag: "wx", mode: 0o600 })
  return nonce
}

// Sweep invalid scratch even when the caller has no matching URL.
export function current(nonce?: string) {
  const path = file()
  let source: string
  try {
    source = readFileSync(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  try {
    const newline = source.indexOf("\n")
    const header = source.slice(3, newline)
    const bytes = Buffer.from(header, "base64url")
    const [id, created, input] = JSON.parse(bytes.toString())
    validate(input)
    const age = Date.now() - created
    if (newline < 0 || !source.startsWith("// ") ||
      Buffer.from(JSON.stringify([id, created, input])).toString("base64url") !== header ||
      typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
      !Number.isSafeInteger(created) || age < 0 || age > 3600000 ||
      exceedsServerActionBody(input) || input[1] !== input[1].trim() ||
      "reason" in checkBlockName(input[1]) || isReactPaste(input[0]))
      throw new Error("Invalid or expired preview.")
    if (id === nonce) return { input, body: source.slice(newline + 1) }
  } catch {
    rmSync(file())
  }
}

export function clearPreview(nonce: string) {
  if (current(nonce)) rmSync(file(), { force: true })
}

export async function loadPreview(nonce: string) {
  const saved = current(nonce)
  if (!saved) return
  // Re-admit on read. Never execute file contents, even after a local edit.
  const [code, name, look] = saved.input
  const result = await previewFromCode(code, "html", name, look)
  if (result.creatable && result.rendererBody === saved.body && current(nonce))
    return { ...result, sourcePath: file(), spec: settleBlockSpecPreview(result.spec) }
}
