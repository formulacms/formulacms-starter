import { vi } from "vitest"

// Next.js turns a font call into a class name while it builds
// (https://nextjs.org/docs/app/api-reference/components/font). Without a build
// the module has no fonts, so a test gets the name of the font as its class.
type Options = { variable?: string }
const load = (name: string) => (options: Options = {}) =>
  ({ className: `font-${name}`, variable: options.variable ? `variable-${name}` : "", style: { fontFamily: name } })

vi.mock("next/font/google", () =>
  new Proxy({}, {
    get: (_fonts, name) => (typeof name === "string" && /^[A-Z]/.test(name) ? load(name) : undefined),
    has: (_fonts, name) => typeof name === "string" && /^[A-Z]/.test(name),
  }))
vi.mock("next/font/local", () => ({ default: load("local") }))
