import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { PRIVATE_PATHS } from "../../config/private-paths"
import { PORTABLE_SECURITY_HEADER_VALUES } from "./headers"

/** What the site owner opens on the public pages: a form that posts to another address, the location, the camera, the microphone. */
const ALLOW_PATH = "site/allow.json"
const FEATURES = { location: "geolocation", camera: "camera", microphone: "microphone" } as const
const NAMES = ["forms", "location", "camera", "microphone"]

/** `pnpm site:prod` passes on a sentence that starts like this (`scripts/lib/site-push/process.ts`). */
function refuse(what: string): never {
  const error = new Error(`The file ${ALLOW_PATH} ${what}`)
  // Next.js prints the stack: the site owner reads the sentence only.
  error.stack = `Error: ${error.message}`
  throw error
}

const originOf = (value: unknown) => {
  try { return new URL(String(value)).origin } catch { return "" }
}
const isAddress = (origin: string) => /^https:\/\/[a-z0-9.-]+(?::\d+)?$/.test(origin)

function readList(name: string, list: unknown): string[] {
  if (!Array.isArray(list)) return refuse(`needs a list for "${name}", such as ["https://example.com"].`)
  const isForms = name === "forms"
  for (const value of list) {
    const origin = originOf(value)
    if ((value === "self" && !isForms) || (value === origin && isAddress(origin))) continue
    refuse(`has a wrong value in "${name}", ${JSON.stringify(value)}: write the exact https address without a path, such as "${isAddress(origin) ? origin : "https://example.com"}"${isForms ? "" : ', or "self" for your own site'}.`)
  }
  // Permissions Policy: a page gives a feature to a frame only when the page itself may use it.
  if (!isForms && list.length > 0 && !list.includes("self"))
    refuse(`must also list "self" in "${name}": a browser lets another address use it only when your own site may use it too.`)
  return list
}

function readAllowed(root: string): Record<string, string[]> | undefined {
  const file = join(root, ALLOW_PATH)
  if (!existsSync(file)) return undefined
  let value: unknown
  try { value = JSON.parse(readFileSync(file, "utf8")) } catch { /* The same sentence as for a value that is no object. */ }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return refuse('cannot be read: write it as JSON, such as { "forms": ["https://example.com"] }.')
  return Object.fromEntries(Object.entries(value).map(([name, list]) => {
    if (!NAMES.includes(name)) refuse(`has the unknown name "${name}": use "forms", "location", "camera" or "microphone".`)
    return [name, readList(name, list)]
  }))
}

/**
 * The rule that comes after the one for every address. Next.js takes the last
 * value of a header, so this one repeats only the two headers that change.
 * It leaves out each closed address as a whole part of the path:
 * `/administration` is a public page. `/Admin` stays closed: the rule itself
 * takes both cases of each letter, because a host may compare the case.
 */
export function allowedHeaderRules(root: string) {
  const allowed = readAllowed(root)
  if (!allowed) return []
  const closed = [...PRIVATE_PATHS, "/block-sim", "/api", "/auth", "/_next"]
    .map((path) => path.slice(1).replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`)).join("|")
  const { "Content-Security-Policy": content, "Permissions-Policy": permissions } = PORTABLE_SECURITY_HEADER_VALUES
  return [{
    source: `/((?!(?:${closed})(?:/|$)).*)`,
    headers: [
      { key: "Content-Security-Policy", value: content.replace("form-action 'self'", ["form-action 'self'", ...(allowed.forms ?? [])].join(" ")) },
      {
        key: "Permissions-Policy",
        value: Object.entries(FEATURES).reduce((text, [name, feature]) =>
          text.replace(`${feature}=()`, `${feature}=(${(allowed[name] ?? []).map((value) => value === "self" ? value : `"${value}"`).join(" ")})`), permissions as string),
      },
    ],
  }]
}
