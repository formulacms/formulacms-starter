import { rmSync } from "node:fs"
import { resolve } from "node:path"
import { rootFile } from "../lib/blocks/authoring/paths"

// Run before either bundler scans CSS sources. Next also loads its production
// config for typegen, which must leave the developer's preview alone.
const root = resolve(import.meta.dirname, "..")
rmSync(rootFile(root, "app/(sim)/block-sim/from-code/preview.jsx"), { force: true })
