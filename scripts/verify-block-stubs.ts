import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import { resolve as resolvePath } from "node:path"

const stub = (file: string) => pathToFileURL(resolvePath(import.meta.dirname, file)).href

// Under tsx the Next modules load as plain objects, and renderToStaticMarkup
// throws "Element type is invalid". Next supplies `server-only` at build time;
// here it is an empty module. The checks look at the HTML, not at its look, so
// plain HTML wrappers are faithful enough.
const STUBS: Record<string, string> = {
  "next/image": stub("verify-block-stubs-image.mjs"),
  "next/link": stub("verify-block-stubs-link.mjs"),
  "server-only": "data:text/javascript,export{}",
}
// Next bundles the CSS that a part imports; Node cannot load it. The file must
// exist, and a CSS module gives no class names.
const EMPTY_CSS = "data:text/javascript,export default {}"

/** The stand-ins of every check that draws blocks in Node. Call it before any import that loads a renderer. */
export function registerBlockStubs() {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const url = STUBS[specifier]
      if (url) return { url, shortCircuit: true, format: "module" }
      const found = nextResolve(specifier, context)
      return /\.css(?:\?|$)/.test(found.url)
        ? { url: EMPTY_CSS, shortCircuit: true, format: "module" }
        : found
    },
  })
}
