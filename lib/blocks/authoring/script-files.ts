import ts from "typescript"
import type { Wiring } from "../../site/with-script"

/** What Create writes for the pasted script of a block: `script.js`, and `wiring.json` with the attributes that it looks for. */
export type ScriptFiles = { source: string; wiring: Wiring }

const ending = "  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content\n}\n"

/** The renderer that starts the script beside it. Only its imports and its last line differ. `beside`: how the renderer names its folder. */
export function rendererWithScript(source: string, beside: { script: string; wiring: string }) {
  const lastImport = [...source.matchAll(/^import .*$/gm)].at(-1)
  if (!source.endsWith(ending) || !lastImport) throw new Error("The renderer has no place for its script.")
  const at = lastImport.index + lastImport[0].length
  return source.slice(0, at) + [
    ``,
    `import { withScript } from "@/lib/site/with-script"`,
    `import { BlockScript } from ${JSON.stringify(beside.script)}`,
    `import wiring from ${JSON.stringify(beside.wiring)}`,
  ].join("\n") + source.slice(at, -ending.length) +
    "  return withScript(ctx.previewKitBlock ? ctx.previewKitBlock(content) : content, ctx, BlockScript, wiring)\n}\n"
}

/** What a renderer draws, without the step that starts its script: `withScript` changes no text and no class of it. */
export function withoutScriptStep(expression: ts.Expression): ts.Expression {
  return ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === "withScript" &&
    expression.arguments.length === 4 ? expression.arguments[0]! : expression
}
