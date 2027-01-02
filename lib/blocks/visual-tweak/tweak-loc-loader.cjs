/* eslint-disable @typescript-eslint/no-require-imports -- Turbopack loaders execute CommonJS. */
const path = require("node:path")
const { stampTweakLocations } = require("./tweak-loc-stamp.cjs")

module.exports = function tweakLocLoader(source) {
  // Next.js keeps the output of a loader between starts, and does not see the files that the loader requires.
  for (const file of ["./tweak-loc-stamp.cjs", "./tweak-loc-core.cjs"]) this.addDependency(require.resolve(file))
  const root = this.rootContext || process.cwd()
  const file = path.relative(root, this.resourcePath).replaceAll("\\", "/")
  return stampTweakLocations(String(source), file, {
    locations: this.mode !== "production",
    root,
    onFile: (part) => this.addDependency(part),
  })
}
