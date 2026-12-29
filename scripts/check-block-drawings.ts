import { drawingProblems } from "../lib/site/drawing-check"

/** `pnpm dev` runs this at its start and after each change of a block. */
const lines = drawingProblems(process.cwd(), process.argv.length > 2 ? process.argv.slice(2) : undefined)
if (lines.length > 0)
  console.warn(`[formulacms] The drawing does not match the fields of its block. Correct or remove:\n${lines.map((line) => `  ${line}`).join("\n")}`)
