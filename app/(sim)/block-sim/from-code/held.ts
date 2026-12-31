import "server-only"
import { createHash, randomUUID } from "node:crypto"
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { aiBlockWithoutPaste, heldSpec, heldSpecWithoutPaste, type AiAnswer, type AiBlock } from "@/lib/blocks/authoring/code/answer-block"
import type { PastedScript } from "@/lib/blocks/authoring/code/keep-script"
import type { PastedCss } from "@/lib/blocks/authoring/code/keep-css"
import type { NotCopied } from "@/lib/blocks/authoring/code/not-copied"
import { rootFile } from "@/lib/blocks/authoring/paths"
import type { ReferenceImage } from "@/lib/blocks/authoring/reference"
import { localStateDirectory } from "@/lib/local-state/directory"
import type { Paste } from "./paste-input"

const HOUR = 3600000
const nameForm = /^[a-f0-9]{64}\.jsx$/
/** The id of a held answer is the digest of its whole file, so it names only what was shown. */
const digest = (source: string) => createHash("sha256").update(source).digest("hex")

/** One file for each finished answer, so that two tabs, or two answers, never replace each other.
 * Undefined for an id that is not one of ours: it never becomes part of a path. */
function heldFile(id: string) {
  const root = process.cwd()
  if (nameForm.test(`${id}.jsx`)) return rootFile(root, relative(root, join(localStateDirectory(root), "from-code", `${id}.jsx`)))
}

type HeldCss = Pick<PastedCss, "source" | "fonts">
/** What AI answered. What only a paste has stays with the paste (`script`: what `keepScript` set aside; `css`: what `keepCss` set aside; `notCopied`: what the block could not take over; `copyOf`: the id of the copy that this dark version, or this version with the styles of the site, was made from); an image stands here as it arrived, in base64. */
type Source =
  | { source: "paste"; paste: string; name: string; look: Paste[2]; notCopied: NotCopied; script?: PastedScript; css?: HeldCss; copyOf?: string }
  | { source: "description" }
  | { source: "image"; image: Omit<ReferenceImage, "source"> & { bytes: string } }
/** The header of the file, encoded: the class build of the frame must see the classes of the checked body only. */
type Header = Source & {
  /** Two equal answers get two ids. */
  unique: string; created: number
  /** As AI gave it, before any change of ours. */
  answer: AiAnswer
} & Omit<AiBlock, "body">

export const holdAnswer = ([paste, name, look]: Paste, answer: AiAnswer, { notCopied, script, css, ...block }: AiBlock & { notCopied: NotCopied; script?: PastedScript; css?: HeldCss }) =>
  ({ ...hold({ source: "paste", paste, name, look, notCopied, script, css }, answer, block), notCopied, ...(script && { hasScript: true as const }) })

/** Holds another version of a held copy, as an entry of its own with its own hour. */
export const holdVersion = (copyOf: string, { paste, name, look, notCopied, script, css, answer, spec, styleSource }: NonNullable<ReturnType<typeof heldAnswer>>, body: string) =>
  ({ ...hold({ source: "paste", paste, name, look, notCopied, script, css, copyOf }, answer, { spec, styleSource, body }), notCopied, ...(script && { hasScript: true as const }) })

/** Makes and holds the block of an answer to a description, or to an `image`, which Save then keeps beside the block.
 * A refusal has its reasons in `details`, and nothing is held. */
export async function holdWithoutPaste(name: string, answer: AiAnswer, image?: ReferenceImage) {
  const block = await aiBlockWithoutPaste(name, answer, image)
  if (!block.ok) return block
  if (!image) return { ok: true as const, ...hold({ source: "description" }, answer, block) }
  const { source, mediaType, cssWidth, variant } = image
  return { ok: true as const, ...hold({ source: "image", image: { bytes: source.toString("base64"), mediaType, cssWidth, variant } }, answer, block) }
}

/** Holds a finished block for one hour. Nothing else is written: Save comes later. */
function hold(from: Source, answer: AiAnswer, { spec, styleSource, body }: AiBlock) {
  const created = Date.now()
  const header: Header = { unique: randomUUID(), created, ...from, answer, spec, styleSource }
  const source = `// ${Buffer.from(JSON.stringify(header)).toString("base64url")}\n${body}`
  const id = digest(source)
  const file = heldFile(id)!
  const folder = dirname(file)
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder).filter(name => nameForm.test(name))) {
    const entry = lstatSync(join(folder, name), { throwIfNoEntry: false })
    if (entry && created - entry.mtimeMs > HOUR) rmSync(join(folder, name), { force: true })
  }
  writeFileSync(file, source, { flag: "wx", mode: 0o600 })
  return { nonce: id, until: created + HOUR, type: spec.type }
}

/** The held block, judged again on each read. Undefined: unknown, too old or changed on disk. */
export async function heldBlock(id: string) {
  const held = readHeld(id)
  if (!held || held.source === "paste") return held && fromPaste(held)
  try {
    const spec = await heldSpecWithoutPaste(held)
    return spec && { ...held, spec }
  } catch {
    // Not a block that we checked.
  }
}

/** The held block of a paste, with its paste. */
export function heldAnswer(id: string) {
  const held = readHeld(id)
  if (held?.source === "paste") return fromPaste(held)
}

function fromPaste<Held extends AiBlock & { source: "paste"; paste: string }>(held: Held) {
  try {
    const spec = heldSpec(held.paste, held)
    return spec && { ...held, spec }
  } catch {
    // Not a block that we checked.
  }
}

/** What stands in the file, younger than an hour and as we wrote it. */
function readHeld(id: string) {
  const file = heldFile(id)
  if (!file) return
  let source: string
  try {
    source = readFileSync(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  if (digest(source) !== id) return
  try {
    const end = source.indexOf("\n")
    const held = JSON.parse(Buffer.from(source.slice(3, end), "base64url").toString()) as Header
    const age = Date.now() - held.created
    if (!(age >= 0 && age <= HOUR)) return
    return { ...held, body: source.slice(end + 1), sourcePath: file }
  } catch {
    // Not a file that we wrote.
  }
}

export function dropAnswer(id: string) {
  const file = heldFile(id)
  if (file) rmSync(file, { force: true })
}
